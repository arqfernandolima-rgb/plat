// New versions saved in Forma come back into Plat. A Forma webhook (dm.version.added on each project's Project Files
// folder) or a "check Forma" run hands a version here; for a drawing Plat knows (library template, community model,
// lot plan) it reads the drawing (DWG through cloud AutoCAD), takes the facts the intake reads (heated area, rooms,
// program, footprint, title block revision) and records them with forma_version_record(): the plan page, the feed and
// everything built from the earlier version (community models, lot plans) follow from the version numbers.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS payloads are read loosely on purpose */
import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readDrawing } from "@/lib/plan-intake";
import { type WorkbookLine, readTakeoffWorkbook } from "@/lib/takeoff";
import { type Client, bare, enc, listDefs, run } from "./checks";
import { rpc, serviceRows } from "./db";
import { drawingText, versionDownload } from "./dwg";
import { downloadVersion, listFolder, writeAttributes } from "./files";
import { publishLibrary } from "./library";

export type TrackedFile = {
  id: string; hub_id: string; project_id: string; folder_urn: string; item_urn: string; version_urn: string; version_number: number;
  file_name: string; role: string; template_id: string | null; community_model_id: string | null; lot_id: string | null;
  plat_write_at: string | null;
};
const FILE_COLS = "id,hub_id,project_id,folder_urn,item_urn,version_urn,version_number,file_name,role,template_id,community_model_id,lot_id,plat_write_at";

export type VersionSeen = { item: string; version: string; number: number; source: "webhook" | "check" };
export type Outcome = { file: string; version: number; state: "recorded" | "skipped" | "failed"; note?: string; changes?: unknown[];
  /** plans whose takeoff workbooks Plat should publish again (a price changed in one of them) */
  republish?: { hub: string; project: string; plans: string[] } };

const PLAT_WRITE_MS = 15 * 60_000;

/** One new version of a file: record it, and for a drawing read it and take its facts. */
export async function processVersion(c: Client, v: VersionSeen): Promise<Outcome> {
  const [f] = await serviceRows<TrackedFile>(`acc_files?select=${FILE_COLS}&item_urn=eq.${enc(v.item)}`);
  if (!f) return { file: v.item, version: v.number, state: "skipped", note: "not a file Plat tracks" };
  if (f.version_number >= v.number) return { file: f.file_name, version: v.number, state: "skipped", note: "already recorded" };
  if (f.plat_write_at && Date.now() - Date.parse(f.plat_write_at) < PLAT_WRITE_MS) {
    return { file: f.file_name, version: v.number, state: "skipped", note: "Plat is writing this file" };
  }
  const base = { item_urn: f.item_urn, version_urn: v.version, version_number: v.number, source: v.source };
  if (f.role === "takeoff" && f.template_id) return takeoffVersion(c, f, v);
  if (f.role !== "plan_dwg") {
    // sheets, takeoff workbooks, renderings: only the version moves
    const r = await rpc<any>("forma_version_record", { ...base, file_name: f.file_name });
    return { file: f.file_name, version: v.number, state: "recorded", note: `${r.kind}, not a drawing` };
  }
  let read;
  try {
    read = await drawingText(c, f.project_id, v.version);
  } catch (e) {
    const r = await rpc<any>("forma_version_record", { ...base, file_name: f.file_name, read_error: (e as Error).message.slice(0, 300) });
    return { file: f.file_name, version: v.number, state: "failed", note: `${r.kind}: ${(e as Error).message.slice(0, 200)}` };
  }
  let facts: Record<string, unknown> | undefined;
  let readError: string | undefined;
  try {
    const d = readDrawing(read.text, { sheets: true }, "drawn").facts;
    facts = {
      heated_sf: d.heated_sf, beds: d.beds, baths_full: d.baths_full, baths_half: d.baths_half, garage_bays: d.garage_bays,
      stories: d.stories, footprint_w_ft: d.footprint_w_ft, footprint_d_ft: d.footprint_d_ft, revision: d.revision || null,
      rooms: d.rooms.map((r) => ({ id: r.id, name: r.name, type: r.type, level: r.level, w_ft: r.w_ft, d_ft: r.d_ft, area_sf: r.area_sf })),
    };
    if (!d.heated_sf) { readError = "no rooms on A-AREA with PLANLIB data"; facts = undefined; }
  } catch (e) {
    readError = `the drawing reader stopped: ${(e as Error).message.slice(0, 200)}`;
  }
  const r = await rpc<any>("forma_version_record", {
    ...base, file_name: read.name, size: read.size, by: read.by, at: read.at, ...(facts ? { facts } : {}),
    ...(readError ? { read_error: readError } : {}),
  });
  // the version's Forma attributes follow what the drawing now says, so a search in Forma finds the same numbers
  let attrs: string | undefined;
  if (facts && (r.kind === "template" || r.kind === "model") && (r.changes ?? []).length) {
    attrs = await syncAttributes(c, f, v.version, facts).catch((e) => `attributes not updated: ${(e as Error).message.slice(0, 120)}`);
  }
  return { file: read.name, version: v.number, state: readError ? "failed" : "recorded",
    note: [r.kind, read.via === "automation" ? `read through cloud AutoCAD in ${read.seconds} s` : "read as DXF", readError, attrs]
      .filter(Boolean).join(", "), changes: r.changes };
}

/** A takeoff workbook someone saved in Forma: read its Takeoff sheet; changed unit costs reprice the division, changed
 * quantities this plan (db/016 takeoff_workbook_record). */
async function takeoffVersion(c: Client, f: TrackedFile, v: VersionSeen): Promise<Outcome> {
  const src = await versionDownload(c, f.project_id, v.version);
  let lines: WorkbookLine[];
  try {
    lines = readTakeoffWorkbook(await downloadVersion(c, f.project_id, v.version));
  } catch (e) {
    await rpc<any>("forma_version_record", { item_urn: f.item_urn, version_urn: v.version, version_number: v.number, source: v.source,
      file_name: src.name, by: src.by, at: src.at });
    return { file: src.name, version: v.number, state: "failed", note: `takeoff workbook not read: ${(e as Error).message.slice(0, 160)}` };
  }
  const r = await rpc<any>("takeoff_workbook_record", { item_urn: f.item_urn, version_urn: v.version, version_number: v.number,
    file_name: src.name, size: src.size, by: src.by, at: src.at, lines });
  const plans: string[] = r.affected ?? [];
  const changes = [...(r.prices ?? []), ...(r.quantities ?? [])];
  return { file: src.name, version: v.number, state: "recorded", changes,
    note: r.kind === "takeoff" ? (r.changes ? `takeoff: ${r.changes} change(s), ${plans.length} plan(s) repriced` : "takeoff: no changes") : r.kind,
    ...(plans.length ? { republish: { hub: f.hub_id, project: f.project_id, plans } } : {}) };
}

/** Publishes the workbooks (and anything else changed) of the plans a takeoff edit repriced, so Forma matches the site. */
export async function republishTakeoffs(token: string, origin: string, r: NonNullable<Outcome["republish"]>) {
  const out = await publishLibrary(token, r.hub, r.project, origin, false, r.plans);
  const s = out.summary as { files?: { newVersions?: number; failed?: number } } | undefined;
  return { ok: out.ok, newVersions: s?.files?.newVersions ?? 0, failed: s?.files?.failed ?? 0, error: out.error };
}

/** Heated SF, Beds, Baths, Garage and Revision on the version, from the facts just read (definitions on its folder). */
async function syncAttributes(c: Client, f: TrackedFile, version: string, facts: Record<string, any>): Promise<string> {
  const values: Record<string, string> = {
    "Heated SF": String(facts.heated_sf), Beds: String(facts.beds),
    Baths: String(Number(facts.baths_full ?? 0) + 0.5 * Number(facts.baths_half ?? 0)),
    ...(facts.garage_bays ? { Garage: `${facts.garage_bays}-car` } : {}),
    ...(facts.revision ? { Revision: `Rev ${facts.revision}` } : {}),
  };
  const defs = new Map((await listDefs(c, f.project_id, f.folder_urn)).map((d: any) => [d.name as string, Number(d.id)]));
  const body = Object.entries(values).filter(([n]) => defs.has(n)).map(([n, value]) => ({ id: defs.get(n)!, value }));
  if (!body.length) return "no attributes to update";
  await writeAttributes(c, f.project_id, version, body);
  return `Forma attributes updated (${body.map((b) => [...defs].find(([, id]) => id === b.id)?.[0]).join(", ")})`;
}

/** Looks for versions newer than Plat has, folder by folder, for every drawing Plat tracks (or one plan's). */
export function checkForma(token: string, opts: { plan?: string; budgetMs?: number; origin?: string } = {}) {
  return run("forma-check", token, opts, async (c) => {
    const t0 = Date.now();
    const budget = opts.budgetMs ?? 200_000;
    let files = await serviceRows<TrackedFile & { templates: { plan_code: string } | null }>(
      `acc_files?select=${FILE_COLS},templates!acc_files_template_id_fkey(plan_code)&role=in.(plan_dwg,takeoff)&order=project_id,folder_urn`);
    if (opts.plan) files = files.filter((f) => f.templates?.plan_code === opts.plan);
    const folders = new Map<string, TrackedFile[]>();
    for (const f of files) folders.set(`${f.project_id} ${f.folder_urn}`, [...(folders.get(`${f.project_id} ${f.folder_urn}`) ?? []), f]);
    const newer: VersionSeen[] = [];
    for (const [key, list] of folders) {
      if (Date.now() - t0 > budget / 2) break;
      const [project, folder] = key.split(" ");
      const listing = await listFolder(c, project, folder);
      for (const it of listing.items.values()) {
        const f = list.find((x) => x.item_urn === it.item);
        if (f && it.versionNumber > f.version_number) newer.push({ item: it.item, version: it.version, number: it.versionNumber, source: "check" });
      }
    }
    const outcomes: Outcome[] = [];
    for (const v of newer) {
      if (Date.now() - t0 > budget) { outcomes.push({ file: v.item, version: v.number, state: "skipped", note: "time ran out; check again" }); continue; }
      outcomes.push(await processVersion(c, v).catch((e) => ({ file: v.item, version: v.number, state: "failed" as const, note: (e as Error).message })));
    }
    // a repriced division: its workbooks get new versions in Forma
    const republished = [];
    for (const o of outcomes) {
      if (o.republish && opts.origin) republished.push(await republishTakeoffs(token, opts.origin, o.republish).catch((e) => ({ ok: false, error: (e as Error).message })));
    }
    return { files: files.length, folders: folders.size, newVersions: newer.length, outcomes, ...(republished.length ? { republished } : {}),
      seconds: Math.round((Date.now() - t0) / 1000) };
  });
}

// ---------------------------------------------------------------- webhooks

/** The secret Forma signs webhook calls with (x-adsk-signature: sha1hash=<HMAC-SHA1 of the body>). */
export const hookSecret = () => createHash("sha256").update(`plat-webhook:${process.env.APS_CLIENT_SECRET ?? ""}`).digest("hex").slice(0, 40);

export function signatureOk(body: string, header: string | null): boolean {
  if (!header || !process.env.APS_CLIENT_SECRET) return false;
  const want = createHmac("sha1", hookSecret()).update(body).digest("hex");
  const got = header.replace(/^sha1hash=/, "");
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const HOOKS = "/webhooks/v1/systems/data/events/dm.version.added/hooks";

/** Signs up for dm.version.added on the Project Files folder of the plan library and of each community in Forma. */
export function registerHooks(token: string, callbackUrl: string) {
  return run("forma-hooks", token, { callbackUrl }, async (c) => {
    // the app's webhook secret: create it, or set it again if one exists
    const made = await c.api("POST", "/webhooks/v1/tokens", { token: hookSecret() });
    const secret = made.ok ? "created" : (await c.api("PUT", "/webhooks/v1/tokens/@me", { token: hookSecret() })).ok ? "updated" : `not set (${made.status})`;
    const projects = await serviceRows<{ hub_id: string; project_id: string }>("acc_files?select=hub_id,project_id&role=eq.plan_dwg");
    const unique = [...new Map(projects.map((p) => [p.project_id, p])).values()];
    const existing: any[] = [];
    for (let page: string | undefined = HOOKS; page;) {
      const j = await c.must("GET", page);
      existing.push(...(j.data ?? []));
      page = j.links?.next ? String(j.links.next).replace("https://developer.api.autodesk.com", "") : undefined;
    }
    const rows: { project: string; folder: string; state: string }[] = [];
    for (const p of unique) {
      const tops = await c.must("GET", `/project/v1/hubs/${enc(p.hub_id)}/projects/${enc(p.project_id)}/topFolders`);
      const root = (tops.data ?? []).find((f: any) => /project files/i.test(f.attributes?.name ?? f.attributes?.displayName ?? ""));
      if (!root) { rows.push({ project: p.project_id, folder: "-", state: "no Project Files folder" }); continue; }
      const mine = existing.find((h) => h.scope?.folder === root.id && h.callbackUrl === callbackUrl);
      if (mine && mine.status === "active") { rows.push({ project: p.project_id, folder: root.id, state: "already on" }); continue; }
      if (mine) {
        await c.api("PATCH", `${HOOKS}/${mine.hookId}`, { status: "active" });
        rows.push({ project: p.project_id, folder: root.id, state: "turned back on" });
        continue;
      }
      const r = await c.api("POST", HOOKS, { callbackUrl, scope: { folder: root.id }, autoReactivateHook: true, hookAttribute: { app: "plat" } });
      rows.push({ project: p.project_id, folder: root.id, state: r.ok ? "on" : `failed (${r.status}) ${JSON.stringify(r.json).slice(0, 120)}` });
    }
    const issues = await registerIssueHooks(c, callbackUrl);
    return { secret, hooks: rows, issues, callbackUrl };
  });
}

/** Issue events in each community's Forma project: an issue created, edited, deleted or restored in Forma Build makes
 * Plat read the community's field items again (lib/aps/build.ts syncField), so Home's "Needs you today" follows. Forma
 * has no RFI webhooks: RFIs come along whenever an issue event or a refresh reads the project. */
export const ISSUE_EVENTS = ["issue.created-1.0", "issue.updated-1.0", "issue.deleted-1.0", "issue.restored-1.0"];
const issueHooks = (event: string) => `/webhooks/v1/systems/autodesk.construction.issues/events/${event}/hooks`;

async function registerIssueHooks(c: Client, callbackUrl: string) {
  const communities = await serviceRows<{ slug: string; acc_project_id: string }>("communities?select=slug,acc_project_id&acc_project_id=not.is.null");
  const rows: { community: string; event: string; state: string }[] = [];
  for (const event of ISSUE_EVENTS) {
    const existing: any[] = [];
    for (let page: string | undefined = issueHooks(event); page;) {
      const r = await c.api("GET", page);
      if (!r.ok) break;
      existing.push(...((r.json as any)?.data ?? []));
      const next = (r.json as any)?.links?.next;
      page = next ? String(next).replace("https://developer.api.autodesk.com", "") : undefined;
    }
    for (const com of communities) {
      const project = bare(com.acc_project_id);
      const mine = existing.find((h) => h.scope?.project === project && h.callbackUrl === callbackUrl);
      if (mine && mine.status === "active") { rows.push({ community: com.slug, event, state: "already on" }); continue; }
      if (mine) {
        await c.api("PATCH", `${issueHooks(event)}/${mine.hookId}`, { status: "active" });
        rows.push({ community: com.slug, event, state: "turned back on" });
        continue;
      }
      const r = await c.api("POST", issueHooks(event), { callbackUrl, scope: { project }, autoReactivateHook: true, hookAttribute: { app: "plat" } });
      rows.push({ community: com.slug, event, state: r.ok ? "on" : `failed (${r.status}) ${JSON.stringify(r.json).slice(0, 120)}` });
    }
  }
  return rows;
}
