// The plan library in Autodesk Forma (ACC Docs): mirrors the template library into one ACC project. Folders from
// acc/library_structure.json under Project Files, then one folder per division and per plan with the template
// drawing, sheets and plot style, a Renderings folder with the approved renderings, the custom attributes from
// attribute_map on every file, and the library standards. Creates what is missing and never renames or deletes.
// A file whose content changed (the drawing was redrawn, another rendering was approved) gets a new version, so
// Forma keeps the history and v_stale_community_models flags what was built from the old one. Everything found or
// uploaded is recorded in Supabase (forma_record) so the app links to each file and folder. Time-boxed: a large
// library finishes over several runs. Dry run lists what it would do and writes nothing.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS JSON:API payloads are read loosely on purpose */
import "server-only";
import definitions from "@/data/acc_attribute_definitions.json";
import structure from "@/data/acc_library_structure.json";
import { assetsFor, getLibrary, type Template } from "@/lib/library";
import { bare, type Client, defsPath, enc, listDefs, run } from "./checks";
import { createFolder, retrying, transient } from "./provision";

export type LibraryRow = {
  path: string;
  state: "uploaded" | "versioned" | "exists" | "fixed" | "pending" | "failed";
  note?: string;
};
type Role = "plan_dwg" | "sheets_pdf" | "rendering" | "other";
type Want = {
  path: string[]; name: string; role: Role; attrs: Record<string, string>; plan?: string;
  src?: string; bytes?: number; content?: Buffer; renderingId?: string; renderingItem?: string | null;
};
type Item = { item: string; version: string; versionNumber: number; size: number | null; web: string | null };
type Listing = { folders: Map<string, { id: string; web: string | null }>; items: Map<string, Item> };
type Node = { name: string; role?: string; attributes?: string[]; purpose?: string };

const JSONAPI = "application/vnd.api+json";
const TIME_BOX_MS = 230_000; // stop starting uploads here; the admin page allows 300 s
const LANES = 3;
const MATCH = (process.env.LIBRARY_PROJECT_MATCH || "Plan Library").toLowerCase();
const ext = (type: string) => ({ type, version: "1.0" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const defs = definitions as {
  definitions: { name: string; type: string; arrayValues?: string[] }[]; appliesTo: Record<string, string[]>;
};
const vocab = new Map(defs.definitions.filter((d) => d.arrayValues).map((d) => [d.name, d.arrayValues!]));
const top = structure.folders as Node[];
const folderOf = (role: string) => top.find((f) => f.role === role)!.name;

const STATUS: Record<string, string> = { draft: "Draft", in_review: "In Review", released: "Released", retired: "Retired" };
const PRODUCT: Record<string, string> = {
  single_family: "Single-family", townhome: "Townhome", paired_villa: "Paired villa", condo: "Condo",
};

/** Drops empty values and dropdown values ACC would refuse (a dropdown definition can't be edited later). */
function clean(values: Record<string, string>, refused: Set<string>) {
  return Object.fromEntries(Object.entries(values).filter(([n, v]) => {
    if (!v) return false;
    const allowed = vocab.get(n);
    if (allowed && !allowed.includes(v)) { refused.add(`${n} "${v}"`); return false; }
    return true;
  }));
}

function templateAttrs(t: Template, link: string, refused: Set<string>) {
  return clean({
    "Plan Code": t.plan_code, "Plan Name": t.plan_name, Division: t.division.code, Collection: t.collection ?? "",
    Archetype: t.archetype ?? "", Status: STATUS[t.status] ?? "", "Product Type": PRODUCT[t.product_type] ?? "",
    Stories: String(Number(t.stories)), Beds: String(t.beds), Baths: String(t.baths_full + 0.5 * t.baths_half),
    Garage: t.garage_bays ? `${t.garage_bays}-car` : "", "Heated SF": String(t.heated_sf),
    "Min Lot Width": t.min_lot_width_ft == null ? "" : String(Number(t.min_lot_width_ft)),
    Facades: t.facades.map((f) => f.label).join(", "), Revision: `Rev ${t.revision}`, "Plat Link": link,
  }, refused);
}

/** The plan's folder: archive copies wait in the legacy folder, everything else sits under its division. */
const planFolder = (t: Template) => t.legacy
  ? [folderOf("legacy"), `${t.plan_code} ${t.plan_name}`]
  : [folderOf("templates"), t.division.name, `${t.plan_code} ${t.plan_name}`];

const csv = (rows: string[][]) => rows.map((r) => r.map((v) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(",")).join("\n") + "\n";

/** Everything the library project should hold, from the live library (Supabase) and this site's static files. */
async function wanted(origin: string, refused: Set<string>): Promise<Want[]> {
  const { templates } = await getLibrary();
  const { approved, linked } = await approvedRenderings();
  const out: Want[] = [];
  let ctb: Want | undefined;
  const materials = new Map<string, { description: string; category: string }>();
  for (const t of templates) {
    const path = planFolder(t);
    const link = `${origin}/plans/${t.plan_code}`;
    const attrs = templateAttrs(t, link, refused);
    for (const f of assetsFor(t.plan_code).files) {
      const role: Role = f.kind === "dxf" ? "plan_dwg" : f.kind === "pdf" ? "sheets_pdf" : "other";
      const name = f.href.split("/").pop()!;
      out.push({ path, name, role, plan: t.plan_code, src: f.href, bytes: f.bytes, attrs: role === "other" ? {} : attrs });
      if (f.kind === "ctb" && !ctb) ctb = { path: [folderOf("standards")], name, role: "other", src: f.href, bytes: f.bytes, attrs: {} };
    }
    for (const r of approved.filter((x) => x.plan_code === t.plan_code && x.image_url)) {
      const fac = t.facades.find((f) => f.label === r.facade);
      const suffix = r.image_url!.split("?")[0].split(".").pop()!.toLowerCase();
      out.push({
        path: [...path, "Renderings"], name: `${t.plan_code}_${t.plan_name.replace(/\s+/g, "")}_${r.facade}_rendering.${suffix}`,
        role: "rendering", plan: t.plan_code, src: r.image_url!, renderingId: r.id, renderingItem: linked.get(r.id) ?? null,
        attrs: clean({
          "Plan Code": t.plan_code, "Plan Name": t.plan_name, Division: t.division.code, Facade: r.facade,
          Style: fac?.style ?? r.style ?? "", "Plat Link": link,
        }, refused),
      });
    }
    for (const f of t.facades) for (const m of f.materials) materials.set(m.code, { description: m.description, category: m.category });
  }
  if (ctb) out.push(ctb);
  const table = [["Code", "Description", "Category"],
    ...[...materials.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, m]) => [code, m.description, m.category])];
  const content = Buffer.from(csv(table));
  out.push({ path: [folderOf("standards")], name: "Materials.csv", role: "other", content, bytes: content.length, attrs: {} });
  return out;
}

// ---------------------------------------------------------------- Supabase (secret key)
function db() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { url, headers: { ...auth, "Content-Type": "application/json" } };
}

type Approved = { id: string; plan_code: string; facade: string; style: string | null; image_url: string | null };

/** The approved template renderings, and for each the Forma item its image was last published to. */
async function approvedRenderings(): Promise<{ approved: Approved[]; linked: Map<string, string> }> {
  const d = db();
  if (!d) return { approved: [], linked: new Map() };
  const get = async <T>(path: string): Promise<T[]> => {
    const res = await fetch(`${d.url}/rest/v1/${path}`, { headers: d.headers, cache: "no-store" });
    if (!res.ok) throw new Error(`Supabase ${res.status} reading ${path.split("?")[0]}`);
    return res.json();
  };
  const approved = await get<Approved>("v_renderings?select=id,plan_code,facade,style,image_url&status=eq.approved");
  const files = await get<{ id: string; acc_files: { item_urn: string } | null }>(
    "renderings?select=id,acc_files(item_urn)&status=eq.approved&image_file_id=not.is.null");
  return { approved, linked: new Map(files.filter((r) => r.acc_files).map((r) => [r.id, r.acc_files!.item_urn])) };
}

async function record(payload: Record<string, unknown>) {
  const d = db();
  if (!d) return { recorded: false, why: "SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY is not set" };
  const res = await fetch(`${d.url}/rest/v1/rpc/forma_record`, {
    method: "POST", headers: d.headers, body: JSON.stringify({ p: payload }), cache: "no-store",
  });
  return res.ok ? { recorded: true, ...(await res.json()) } : { recorded: false, why: `Supabase ${res.status}: ${(await res.text()).slice(0, 200)}` };
}

// ---------------------------------------------------------------- ACC helpers
const webUrl = (project: string, folder: string, item?: string) =>
  `https://acc.autodesk.com/docs/files/projects/${bare(project)}?folderUrn=${enc(folder)}` +
  `${item ? `&entityId=${enc(item)}` : ""}&viewModel=detail&moduleId=folders`;

/** Child folders and items of a folder, with each item's tip version (number, size) and Forma web links. */
async function listFolder(c: Client, project: string, folder: string): Promise<Listing> {
  const folders = new Map<string, { id: string; web: string | null }>();
  const items = new Map<string, Item>();
  let next: string | undefined = `/data/v1/projects/${enc(project)}/folders/${enc(folder)}/contents?page[limit]=200`;
  while (next) {
    const j: any = await c.must("GET", next);
    const versions = new Map<string, any>((j.included ?? []).filter((x: any) => x.type === "versions").map((v: any) => [v.id, v]));
    for (const d of j.data ?? []) {
      const name = String(d.attributes.displayName ?? d.attributes.name).trim();
      const web = d.links?.webView?.href ?? null;
      if (d.type === "folders") folders.set(name, { id: d.id, web: web ?? webUrl(project, d.id) });
      else if (d.type === "items") {
        const tip = d.relationships?.tip?.data?.id;
        const v = versions.get(tip);
        items.set(name, { item: d.id, version: tip, versionNumber: Number(v?.attributes?.versionNumber ?? 1),
          size: v?.attributes?.storageSize ?? null, web: web ?? webUrl(project, folder, d.id) });
      }
    }
    next = j.links?.next?.href;
  }
  return { folders, items };
}

export function publishLibrary(token: string, hub: string, project: string, origin: string, dryRun: boolean) {
  return run(dryRun ? "library-plan" : "library-publish", token, { hub, project, dryRun }, async (c) => {
    const t0 = Date.now();
    const p = await c.must("GET", `/project/v1/hubs/${enc(hub)}/projects/${enc(project)}`);
    const projectName = String(p.data?.attributes?.name ?? "");
    if (!projectName.toLowerCase().includes(MATCH)) {
      throw new Error(`"${projectName}" isn't the plan library project. Pick the project whose name contains "${MATCH}" in step 1, `
        + "so the library never lands in a community project.");
    }
    const tops = await c.all(`/project/v1/hubs/${enc(hub)}/projects/${enc(project)}/topFolders`);
    const root = tops.find((f) => f.attributes.displayName === structure.root);
    if (!root) throw new Error(`No "${structure.root}" folder in this project.`);

    const refused = new Set<string>();
    const files = await wanted(origin, refused);

    // Folders: every path the files need plus the top folders, created when missing (never renamed or deleted).
    const listings = new Map<string, Listing>();
    const list = async (id: string) => {
      if (!listings.has(id)) listings.set(id, await listFolder(c, project, id));
      return listings.get(id)!;
    };
    const ids = new Map<string, string | null>([["", root.id]]);
    const webs = new Map<string, string | null>();
    let created = 0, toCreate = 0;
    const ensure = async (path: string[]) => {
      let parentKey = "";
      for (let i = 0; i < path.length; i++) {
        const key = path.slice(0, i + 1).join(" / ");
        if (!ids.has(key)) {
          const parent = ids.get(parentKey) ?? null;
          let id: string | null = null;
          if (parent) {
            const found = (await list(parent)).folders.get(path[i]);
            id = found?.id ?? null;
            webs.set(key, found?.web ?? null);
            if (!id && dryRun) toCreate++;
            if (!id && !dryRun) {
              const r = await createFolder(c, project, parent, path[i]);
              if (r.ok && r.json?.data?.id) {
                id = r.json.data.id as string;
                created++;
                webs.set(key, r.json.data.links?.webView?.href ?? webUrl(project, id));
                (await list(parent)).folders.set(path[i], { id, web: webs.get(key)! });
                listings.set(id, { folders: new Map(), items: new Map() }); // brand new: empty
              } else { // created meanwhile (409) or a hiccup: read the parent again
                listings.delete(parent);
                const again = (await list(parent)).folders.get(path[i]);
                id = again?.id ?? null;
                webs.set(key, again?.web ?? null);
              }
            }
          } else if (dryRun) toCreate++;
          ids.set(key, id);
        }
        parentKey = key;
      }
    };
    for (const n of top) await ensure([n.name]);
    for (const f of files) await ensure(f.path);

    // Attribute definitions on the managed top folders (they apply to every subfolder).
    const defIds: Record<string, number> = {};
    const attributes: Record<string, unknown>[] = [];
    for (const n of top.filter((f) => f.attributes?.length)) {
      const id = ids.get(n.name);
      const want = defs.definitions.filter((d) => defs.appliesTo[d.name]?.some((s) => n.attributes!.includes(s)));
      if (!id) { attributes.push({ folder: n.name, wanted: want.length, toCreate: want.length }); continue; }
      const listed = await retrying(() => listDefs(c, project, id).then((l) => ({ l, ok: true }), () => ({ l: [] as any[], ok: false })),
        (v) => v.ok);
      const have = new Map(listed.l.map((d: any) => [d.name, d.id]));
      const todo = want.filter((d) => !have.has(d.name));
      const failed: { name: string; status: number }[] = [];
      if (!dryRun) {
        for (const d of todo) {
          const r = await retrying(() => c.api("POST", defsPath(project, id), d), (x) => x.ok || !transient(x.status));
          if (r.ok && r.json?.id) have.set(d.name, r.json.id);
          else if (!r.ok) failed.push({ name: d.name, status: r.status });
        }
        if (todo.length) for (const d of await listDefs(c, project, id)) have.set(d.name, d.id);
      }
      for (const [name, aid] of have) defIds[name] = Number(aid);
      attributes.push({ folder: n.name, wanted: want.length, alreadyThere: want.length - todo.length,
        [dryRun ? "toCreate" : "created"]: todo.length - failed.length, failed });
    }

    // Files: compare with what each folder holds.
    const body = (w: Want) => Object.entries(w.attrs).filter(([n]) => defIds[n] !== undefined).map(([n, value]) => ({ id: defIds[n], value }));
    const writeAttrs = async (version: string, w: Want) => {
      const path = `/bim360/docs/v1/projects/${bare(project)}/versions/${enc(version)}/custom-attributes:batch-update`;
      const r = await retrying(() => c.api("POST", path, body(w)), (x) => x.ok || !transient(x.status), 6); // fresh versions lag
      if (!r.ok) throw new Error(`attributes: ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    };
    const readAttrs = async (versions: string[]) => {
      const got = new Map<string, Record<string, string>>();
      for (let i = 0; i < versions.length; i += 50) {
        const j = await c.must("POST", `/bim360/docs/v1/projects/${bare(project)}/versions:batch-get`, { urns: versions.slice(i, i + 50) });
        for (const v of j.results ?? []) got.set(v.urn, Object.fromEntries((v.customAttributes ?? []).map((a: any) => [a.name, String(a.value ?? "")])));
      }
      return got;
    };
    const wrong = (w: Want, have?: Record<string, string>) =>
      Object.entries(w.attrs).filter(([n, v]) => defIds[n] !== undefined && have?.[n] !== v).map(([n]) => n);

    const rows: LibraryRow[] = [];
    const existing: { w: Want; it: Item; row: LibraryRow }[] = [];
    const queue: { w: Want; folder: string; it?: Item; row: LibraryRow }[] = [];
    for (const w of files) {
      const row: LibraryRow = { path: [...w.path, w.name].join(" / "), state: "pending" };
      rows.push(row);
      const folder = ids.get(w.path.join(" / "));
      if (!folder) { row.note = dryRun ? "folder will be created, then the file uploaded" : "folder missing"; continue; }
      const it = (await list(folder)).items.get(w.name);
      // Changed content gets a new version: another approved rendering, or a drawing whose size no longer matches.
      const changed = it && (w.role === "rendering" ? w.renderingItem !== it.item : w.bytes != null && it.size != null && it.size !== w.bytes);
      if (!it || changed) queue.push({ w, folder, it, row });
      else existing.push({ w, it, row });
    }
    const have = await readAttrs(existing.filter((e) => body(e.w).length).map((e) => e.it.version));
    for (const e of existing) {
      const bad = body(e.w).length ? wrong(e.w, have.get(e.it.version)) : [];
      e.row.state = "exists";
      if (bad.length && dryRun) e.row.note = `attributes to fix: ${bad.join(", ")}`;
      if (bad.length && !dryRun) {
        try { await writeAttrs(e.it.version, e.w); e.row.state = "fixed"; e.row.note = bad.join(", "); }
        catch (err) { e.row.state = "failed"; e.row.note = (err as Error).message; }
      }
    }
    if (dryRun) queue.forEach((q) => { q.row.note = q.it ? "changed: will get a new version" : "will be uploaded"; });

    // Data Management answered 429 "Quota limit exceeded" after about 130 new items in under three minutes (three lanes):
    // wait and retry while the time box allows, else leave the file for the next run.
    const patient = async (method: string, path: string, payload: unknown, contentType?: string) => {
      for (let i = 1; ; i++) {
        const r = await c.api(method, path, payload, contentType);
        if (r.ok) return r.json;
        const wait = 10_000 * i;
        if (r.status !== 429 || i > 3 || Date.now() - t0 + wait > TIME_BOX_MS + 30_000) {
          throw new Error(`${method} ${path.slice(0, 80)} returned ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`);
        }
        await sleep(wait);
      }
    };
    const upload = async (q: { w: Want; folder: string; it?: Item }) => {
      let bytes = q.w.content;
      if (!bytes) {
        const res = await fetch(q.w.src!.startsWith("http") ? q.w.src! : `${origin}${q.w.src}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`couldn't read ${q.w.src} (${res.status})`);
        bytes = Buffer.from(await res.arrayBuffer());
      }
      const storage = await patient("POST", `/data/v1/projects/${enc(project)}/storage`, {
        jsonapi: { version: "1.0" },
        data: { type: "objects", attributes: { name: q.w.name }, relationships: { target: { data: { type: "folders", id: q.folder } } } },
      }, JSONAPI);
      const urn: string = storage.data.id;
      const [bucket, key] = urn.split("os.object:")[1].split(/\/(.+)/);
      const signed = await c.must("GET", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload?minutesExpiration=30`);
      const put = await fetch(signed.urls[0], { method: "PUT", body: new Uint8Array(bytes) });
      c.calls.push({ method: "PUT", path: "(signed S3 url)", status: put.status, ms: 0 });
      if (!put.ok) throw new Error(`S3 upload failed (${put.status}).`);
      await c.must("POST", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload`, { uploadKey: signed.uploadKey });
      if (q.it) {
        const v = await patient("POST", `/data/v1/projects/${enc(project)}/versions`, {
          jsonapi: { version: "1.0" },
          data: { type: "versions", attributes: { name: q.w.name, extension: ext("versions:autodesk.bim360:File") },
            relationships: { item: { data: { type: "items", id: q.it.item } }, storage: { data: { type: "objects", id: urn } } } },
        }, JSONAPI);
        return v.data.id as string;
      }
      const r = await patient("POST", `/data/v1/projects/${enc(project)}/items`, {
        jsonapi: { version: "1.0" },
        data: { type: "items", attributes: { displayName: q.w.name, extension: ext("items:autodesk.bim360:File") },
          relationships: { tip: { data: { type: "versions", id: "1" } }, parent: { data: { type: "folders", id: q.folder } } } },
        included: [{ type: "versions", id: "1", attributes: { name: q.w.name, extension: ext("versions:autodesk.bim360:File") },
          relationships: { storage: { data: { type: "objects", id: urn } } } }],
      }, JSONAPI);
      return r.included[0].id as string;
    };

    const fresh: { w: Want; version: string; row: LibraryRow }[] = [];
    const touched = new Set<string>();
    const lane = async () => {
      for (let q = queue.shift(); q; q = queue.shift()) {
        if (Date.now() - t0 > TIME_BOX_MS) { q.row.note = "time ran out; run again"; continue; }
        try {
          const version = await upload(q);
          if (body(q.w).length) await writeAttrs(version, q.w);
          q.row.state = q.it ? "versioned" : "uploaded";
          fresh.push({ w: q.w, version, row: q.row });
          touched.add(q.folder);
        } catch (err) {
          q.row.state = "failed";
          q.row.note = (err as Error).message.slice(0, 200);
        }
      }
    };
    if (!dryRun) await Promise.all(Array.from({ length: LANES }, lane));

    // Read back the attributes just written.
    await sleep(fresh.length ? 1500 : 0);
    const check = await readAttrs(fresh.filter((x) => body(x.w).length).map((x) => x.version));
    let mismatched = 0;
    for (const x of fresh) {
      const bad = body(x.w).length ? wrong(x.w, check.get(x.version)) : [];
      if (bad.length) { mismatched++; x.row.note = `attributes not read back: ${bad.join(", ")}`; }
    }

    // Record what is in Forma now: folders, files (version numbers, links), definitions.
    let recorded: Record<string, unknown> = { recorded: false, why: "dry run" };
    const count = (s: LibraryRow["state"]) => rows.filter((r) => r.state === s).length;
    const summary = {
      project: projectName, seconds: 0,
      folders: { created, ...(dryRun ? { toCreate } : {}) },
      files: { inLibrary: files.length, uploaded: count("uploaded"), newVersions: count("versioned"),
        alreadyThere: count("exists") + count("fixed"), attributesFixed: count("fixed"), failed: count("failed"),
        [dryRun ? "toUpload" : "notDoneYet"]: count("pending"), attributeMismatches: mismatched },
      attributes, attributeDefinitionsFound: Object.keys(defIds).length,
      ...(refused.size ? { valuesNotInDropdowns: [...refused] } : {}),
    };
    if (!dryRun) {
      for (const f of touched) listings.delete(f);
      const outFolders: Record<string, unknown>[] = [];
      const outFiles: Record<string, unknown>[] = [];
      const planOf = new Map(files.filter((w) => w.plan).map((w) => [w.path.join(" / "), w.plan!])); // plan and Renderings folders
      for (const [key, id] of ids) {
        if (!key || !id) continue;
        outFolders.push({ urn: id, path: key, web_url: webs.get(key) ?? webUrl(project, id), plan_code: planOf.get(key) ?? null });
      }
      for (const w of files) {
        const folder = ids.get(w.path.join(" / "));
        const it = folder ? (await list(folder)).items.get(w.name) : undefined;
        if (!folder || !it) continue;
        outFiles.push({ folder_urn: folder, item_urn: it.item, version_urn: it.version, version_number: it.versionNumber,
          file_name: w.name, role: w.role, web_url: it.web, size: it.size, plan_code: w.plan ?? null, rendering_id: w.renderingId ?? null });
      }
      summary.seconds = Math.round((Date.now() - t0) / 1000);
      recorded = await record({
        hub, project, folders: outFolders, files: outFiles,
        definitions: Object.entries(defIds).map(([name, id]) => ({ name, id })),
        job_input: { project: projectName, origin }, job_output: summary,
        job_status: count("failed") || count("pending") ? "failed" : "succeeded",
        job_error: count("failed") || count("pending") ? `${count("failed")} failed, ${count("pending")} not done yet: run again` : null,
      });
    }
    summary.seconds = Math.round((Date.now() - t0) / 1000);
    return { dryRun, ...summary, database: recorded, rows };
  });
}
