// Phase 0 platform checks (spikes S1-S3), run from the web app with the signed-in user's token.
// Same logic as spikes/s1-auth.ts, s2-attributes.ts and s3-upload.ts; each run returns a summary plus a call log
// (method, path, status, time; never the token) and writes one log line the team can read in Vercel's logs.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS JSON:API payloads are read loosely on purpose */
import "server-only";
import definitions from "@/data/acc_attribute_definitions.json";
import { getTemplate } from "@/lib/library";
import { APS } from "./session";

export type Call = { method: string; path: string; status: number; ms: number; error?: unknown };
export type CheckResult = { ok: boolean; summary: Record<string, unknown>; calls: Call[]; error?: string };

export const bare = (id: string) => id.replace(/^b\./, "");
export const enc = encodeURIComponent;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Client {
  calls: Call[] = [];
  constructor(private token: string) {}

  async api(method: string, path: string, body?: unknown, contentType = "application/json") {
    const t0 = Date.now();
    const res = await fetch(path.startsWith("http") ? path : APS + path, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body !== undefined ? { "Content-Type": contentType } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const text = await res.text();
    let json: any = text;
    try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
    this.calls.push({ method, path: path.replace(APS, "").slice(0, 160), status: res.status, ms: Date.now() - t0,
      error: res.ok ? undefined : json });
    return { ok: res.ok, status: res.status, json };
  }

  async must(method: string, path: string, body?: unknown, contentType?: string) {
    const r = await this.api(method, path, body, contentType);
    if (!r.ok) throw new Error(`${method} ${path.slice(0, 80)} returned ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
    return r.json;
  }

  async all(path: string): Promise<any[]> {
    const out: any[] = [];
    let next: string | undefined = path;
    while (next) {
      const j: any = await this.must("GET", next);
      out.push(...(j.data ?? []));
      next = j.links?.next?.href;
    }
    return out;
  }
}

export async function run(name: string, token: string, input: Record<string, unknown>, body: (c: Client) => Promise<Record<string, unknown>>): Promise<CheckResult> {
  const c = new Client(token);
  let result: CheckResult;
  try {
    result = { ok: true, summary: await body(c), calls: c.calls };
  } catch (e) {
    result = { ok: false, summary: {}, calls: c.calls, error: (e as Error).message };
  }
  const { projects, ...logged } = result.summary as Record<string, unknown> & { projects?: { name: string; id: string }[] };
  const shown = projects ? { ...logged, projects: projects.slice(0, 20).map((p) => `${p.name} (${p.id})`) } : logged;
  console.log(`[plat-check] ${JSON.stringify({ check: name, input, ok: result.ok, error: result.error, summary: shown, calls: result.calls })}`);
  return result;
}

// ---------------------------------------------------------------- S1: hubs and projects
export function s1(token: string, match: string) {
  return run("S1", token, { match }, async (c) => {
    const all = await c.all("/project/v1/hubs");
    const hubs = all.filter((h) => h.id.startsWith("b.")); // ACC / BIM 360 hubs; "a." hubs are Fusion teams
    const needle = match.trim().toLowerCase();
    // Match at the start of a word, so "plat" finds "Plat - Community" but not "Template".
    const atWord = (name: string) => name === needle || name.startsWith(needle) || name.split(/[^a-z0-9]+/).some((w) => w.startsWith(needle))
      || name.includes(` ${needle}`);
    const projects: { hub: string; hubName: string; id: string; name: string }[] = [];
    let total = 0;
    for (const h of hubs) {
      const ps = await c.all(`/project/v1/hubs/${enc(h.id)}/projects`);
      total += ps.length;
      for (const p of ps) {
        const name = String(p.attributes.name).trim();
        if (!needle || atWord(name.toLowerCase())) projects.push({ hub: h.id, hubName: h.attributes.name, id: p.id, name });
      }
    }
    projects.sort((a, b) => a.name.localeCompare(b.name));
    return {
      hubs: hubs.map((h) => ({ id: h.id, name: h.attributes.name, region: h.attributes.region })),
      otherHubsSkipped: all.filter((h) => !h.id.startsWith("b.")).map((h) => h.attributes.name),
      projectsInAccHubs: total, matching: projects.length, projects: projects.slice(0, 200),
    };
  });
}

export function folders(token: string, hub: string, project: string) {
  return run("folders", token, { hub, project }, async (c) => {
    const top = await c.all(`/project/v1/hubs/${enc(hub)}/projects/${enc(project)}/topFolders`);
    const list: { id: string; name: string }[] = [];
    for (const f of top) {
      list.push({ id: f.id, name: f.attributes.displayName });
      if (f.attributes.displayName !== "Project Files") continue;
      const kids = await c.must("GET", `/data/v1/projects/${enc(project)}/folders/${enc(f.id)}/contents?filter[type]=folders`);
      for (const k of kids.data ?? []) list.push({ id: k.id, name: `Project Files / ${k.attributes.displayName}` });
    }
    return { folders: list };
  });
}

// ---------------------------------------------------------------- S2: attribute definitions
export const defsPath = (project: string, folder: string) =>
  `/bim360/docs/v1/projects/${bare(project)}/folders/${enc(folder)}/custom-attribute-definitions`;

export async function listDefs(c: Client, project: string, folder: string): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; ; offset += 200) {
    const j = await c.must("GET", `${defsPath(project, folder)}?limit=200&offset=${offset}`);
    out.push(...(j.results ?? []));
    if ((j.results ?? []).length < 200) return out;
  }
}

export function s2(token: string, project: string, folder: string) {
  const wanted = (definitions as { definitions: { name: string; type: string; arrayValues?: string[] }[] }).definitions;
  return run("S2", token, { project, folder }, async (c) => {
    const before = await listDefs(c, project, folder);
    const created: Record<string, unknown>[] = [];
    for (const d of wanted) {
      if (before.some((b) => b.name === d.name)) continue;
      const r = await c.api("POST", defsPath(project, folder), d);
      created.push({ name: d.name, status: r.status, id: r.json?.id });
    }
    const after = await listDefs(c, project, folder);
    const byName = Object.fromEntries(after.map((a) => [a.name, a]));
    const missing = wanted.filter((d) => !byName[d.name]).map((d) => d.name);
    const dropdownsRoundTrip = wanted.filter((d) => d.type === "array")
      .every((d) => JSON.stringify(byName[d.name]?.arrayValues ?? []) === JSON.stringify(d.arrayValues));
    const dup = await c.api("POST", defsPath(project, folder), wanted[0]);
    const status = byName["Status"];
    const values = [...(status?.arrayValues ?? []), "Archived"];
    const edits = status ? [
      await c.api("PATCH", `${defsPath(project, folder)}/${status.id}`, { arrayValues: values }),
      await c.api("PUT", `${defsPath(project, folder)}/${status.id}`, { name: "Status", type: "array", arrayValues: values }),
    ] : [];
    const projectLevel = await c.api("GET", `/bim360/docs/v1/projects/${bare(project)}/custom-attribute-definitions`);
    return {
      existingBefore: before.length, created: created.length, createErrors: created.filter((x) => (x.status as number) >= 300),
      totalAfter: after.length, missing, dropdownsRoundTrip,
      duplicateName: { status: dup.status, response: dup.json },
      editDropdown: edits.map((e) => ({ status: e.status, response: e.json })),
      projectLevelRead: { status: projectLevel.status },
      ids: Object.fromEntries(after.map((a) => [a.name, a.id])),
    };
  });
}

// ---------------------------------------------------------------- S3: upload and write attributes
export function s3(token: string, project: string, folder: string, origin: string) {
  const JSONAPI = "application/vnd.api+json";
  const ext = (type: string) => ({ type, version: "1.0" });
  return run("S3", token, { project, folder }, async (c) => {
    const t = await getTemplate("1318");
    if (!t) throw new Error("Beckman (1318) is not in the library.");
    const name = "1318_Beckman_L.dxf";
    const fileRes = await fetch(`${origin}/library/1318/${name}`, { cache: "no-store" });
    if (!fileRes.ok) throw new Error(`Couldn't read ${name} from the site (${fileRes.status}).`);
    const bytes = Buffer.from(await fileRes.arrayBuffer());
    const values: Record<string, string> = {
      "Plan Code": t.plan_code, "Plan Name": t.plan_name, Division: t.division.code, Collection: t.collection ?? "",
      Archetype: t.archetype ?? "", Status: "Released", "Product Type": "Single-family", Stories: String(Number(t.stories)),
      Beds: String(t.beds), Baths: String(t.baths_full + 0.5 * t.baths_half), Garage: `${t.garage_bays}-car`,
      "Heated SF": String(t.heated_sf), "Min Lot Width": String(Number(t.min_lot_width_ft)),
    };

    const upload = async () => {
      const storage = await c.must("POST", `/data/v1/projects/${enc(project)}/storage`, {
        jsonapi: { version: "1.0" },
        data: { type: "objects", attributes: { name }, relationships: { target: { data: { type: "folders", id: folder } } } },
      }, JSONAPI);
      const urn: string = storage.data.id;
      const [bucket, key] = urn.split("os.object:")[1].split(/\/(.+)/);
      const signed = await c.must("GET", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload?minutesExpiration=30`);
      const put = await fetch(signed.urls[0], { method: "PUT", body: bytes });
      c.calls.push({ method: "PUT", path: "(signed S3 url)", status: put.status, ms: 0 });
      if (!put.ok) throw new Error(`S3 upload failed (${put.status}).`);
      await c.must("POST", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload`, { uploadKey: signed.uploadKey });
      return urn;
    };
    const findItem = async () => {
      const j = await c.must("GET", `/data/v1/projects/${enc(project)}/folders/${enc(folder)}/contents?filter[type]=items`);
      return (j.data ?? []).find((i: any) => i.attributes.displayName === name)?.id as string | undefined;
    };
    const newVersion = async (storageUrn: string) => {
      const existing = await findItem();
      if (existing) {
        const v = await c.must("POST", `/data/v1/projects/${enc(project)}/versions`, {
          jsonapi: { version: "1.0" },
          data: { type: "versions", attributes: { name, extension: ext("versions:autodesk.bim360:File") },
            relationships: { item: { data: { type: "items", id: existing } }, storage: { data: { type: "objects", id: storageUrn } } } },
        }, JSONAPI);
        return { item: existing, version: v.data.id as string, newItem: false };
      }
      const r = await c.must("POST", `/data/v1/projects/${enc(project)}/items`, {
        jsonapi: { version: "1.0" },
        data: { type: "items", attributes: { displayName: name, extension: ext("items:autodesk.bim360:File") },
          relationships: { tip: { data: { type: "versions", id: "1" } }, parent: { data: { type: "folders", id: folder } } } },
        included: [{ type: "versions", id: "1", attributes: { name, extension: ext("versions:autodesk.bim360:File") },
          relationships: { storage: { data: { type: "objects", id: storageUrn } } } }],
      }, JSONAPI);
      return { item: r.data.id as string, version: r.included[0].id as string, newItem: true };
    };
    const defs = await c.must("GET", `${defsPath(project, folder)}?limit=200`);
    const ids: Record<string, number> = Object.fromEntries((defs.results ?? []).map((d: any) => [d.name, d.id]));
    const writeAttrs = async (version: string) => {
      const body = Object.entries(values).filter(([n]) => ids[n]).map(([n, value]) => ({ id: ids[n], value }));
      const path = `/bim360/docs/v1/projects/${bare(project)}/versions/${enc(version)}/custom-attributes:batch-update`;
      const t0 = Date.now();
      for (let attempt = 1; attempt <= 6; attempt++) { // a fresh version may not be visible to Docs yet
        const r = await c.api("POST", path, body);
        if (r.ok) return { attempts: attempt, msAfterVersion: Date.now() - t0, written: body.length };
        if (![404, 409, 423, 429].includes(r.status) && r.status < 500) return { attempts: attempt, failed: r.status, response: r.json };
        await sleep(Math.min(1000 * 2 ** (attempt - 1), 10_000));
      }
      return { attempts: 6, failed: "gave up" };
    };
    const readAttrs = async (version: string) => {
      const j = await c.must("POST", `/bim360/docs/v1/projects/${bare(project)}/versions:batch-get`, { urns: [version] });
      const got = Object.fromEntries((j.results?.[0]?.customAttributes ?? []).map((a: any) => [a.name, a.value]));
      return Object.entries(values).filter(([n, v]) => ids[n] && got[n] !== v).map(([n, v]) => ({ name: n, sent: v, got: got[n] }));
    };

    const v1 = await newVersion(await upload());
    const write = await writeAttrs(v1.version);
    const v1Mismatches = await readAttrs(v1.version);
    const item = await c.must("GET", `/data/v1/projects/${enc(project)}/items/${enc(v1.item)}`);
    const parent = item.data.relationships?.parent?.data?.id;
    const v2 = await newVersion(await upload());
    await sleep(3000);
    const v2Mismatches = await readAttrs(v2.version);
    return {
      definitionsOnFolder: Object.keys(ids).length, item: v1.item, newItem: v1.newItem,
      landedInRequestedFolder: parent === folder, parentFolder: parent,
      v1: { version: v1.version, write, mismatches: v1Mismatches },
      v2: { version: v2.version, carriedForward: v2Mismatches.length === 0, mismatches: v2Mismatches },
    };
  });
}
