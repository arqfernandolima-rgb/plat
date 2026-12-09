// Onboarding a community into Forma (ACC). The wizard on /communities/new runs these steps one server action at a
// time, so each stays well inside the function time limit and the run can resume after a hiccup:
//   save -> create the project (from the community template when the hub allows it, the signed-in user as project
//   admin) -> wait until Docs is ready -> folders and custom attributes (provisionCommunity) -> copy each model's
//   template drawing and sheets from the plan library project, with attributes -> picture -> done.
// Every step reads the community back from Supabase and is safe to run again: an existing project, folder or file is
// reused, never renamed or deleted.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS payloads are read loosely on purpose */
import "server-only";
import definitions from "@/data/acc_attribute_definitions.json";
import { getLibrary, type Template } from "@/lib/library";
import { bare, type CheckResult, type Client, enc, listDefs, run } from "./checks";
import { downloadVersion, listFolder, readAttributes, uploadBytes, writeAttributes } from "./files";
import { templateAttrs } from "./library";
import { childFolders, createFolder, provisionCommunity } from "./provision";

const TIME_BOX_MS = 230_000;
const TEMPLATE_MATCH = (process.env.COMMUNITY_TEMPLATE_MATCH || "Community Template").toLowerCase();
const PROJECT_TYPE = "Single-Family Residential";
const MODELS_FOLDER = "03 - Plan Models";

export const STATES: Record<string, { name: string; tz: string }> = {
  TX: { name: "Texas", tz: "America/Chicago" }, AL: { name: "Alabama", tz: "America/Chicago" },
  FL: { name: "Florida", tz: "America/New_York" }, GA: { name: "Georgia", tz: "America/New_York" },
  NC: { name: "North Carolina", tz: "America/New_York" }, SC: { name: "South Carolina", tz: "America/New_York" },
  TN: { name: "Tennessee", tz: "America/Chicago" }, AZ: { name: "Arizona", tz: "America/Phoenix" },
  CO: { name: "Colorado", tz: "America/Denver" }, CA: { name: "California", tz: "America/Los_Angeles" },
};

export type CommunityRow = {
  id: string; slug: string; name: string; code: string | null; city: string | null; state: string | null;
  address_line: string | null; postal_code: string | null; latitude: number | null; longitude: number | null;
  timezone: string | null; lots_planned: number | null; acc_hub_id: string | null; acc_project_id: string | null;
  forma_url: string | null; picture_url: string | null;
  onboarding: { stage?: string; models?: string[]; project_name?: string; from_template?: boolean } | null;
  divisions: { code: string; name: string };
};

// ---------------------------------------------------------------- Supabase (secret key)
function db() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Onboarding needs SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY on the server.");
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { url, headers: { ...auth, "Content-Type": "application/json" } };
}

/** Calls a Plat database function that takes one jsonb argument `p` (they all check for the secret key). */
export async function serviceRpc<T = any>(fn: string, p: Record<string, unknown>): Promise<T> {
  const d = db();
  const res = await fetch(`${d.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: d.headers, body: JSON.stringify({ p }), cache: "no-store" });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${j?.message ?? JSON.stringify(j).slice(0, 200)}`);
  return j;
}

export const onboardRpc = (p: Record<string, unknown>) => serviceRpc<{ id: string; slug: string }>("community_onboard", p);

export async function loadCommunity(id: string): Promise<CommunityRow> {
  const d = db();
  const cols = "id,slug,name,code,city,state,address_line,postal_code,latitude,longitude,timezone,lots_planned,acc_hub_id,"
    + "acc_project_id,forma_url,picture_url,onboarding,divisions(code,name)";
  const res = await fetch(`${d.url}/rest/v1/communities?select=${cols}&id=eq.${enc(id)}`, { headers: d.headers, cache: "no-store" });
  if (!res.ok) throw new Error(`Supabase ${res.status} reading the community`);
  const [row] = (await res.json()) as CommunityRow[];
  if (!row) throw new Error("No such community.");
  return row;
}

/** The plan library project's drawing and sheets for each plan (published by /admin step 7). */
async function libraryFiles(templateIds: string[]) {
  const d = db();
  const res = await fetch(`${d.url}/rest/v1/acc_files?select=template_id,role,file_name,project_id,item_urn,version_urn,version_number`
    + `&template_id=in.(${templateIds.join(",")})&role=in.(plan_dwg,sheets_pdf)`, { headers: d.headers, cache: "no-store" });
  if (!res.ok) throw new Error(`Supabase ${res.status} reading the plan library files`);
  return (await res.json()) as { template_id: string; role: "plan_dwg" | "sheets_pdf"; file_name: string; project_id: string;
    item_urn: string; version_urn: string; version_number: number }[];
}

// ---------------------------------------------------------------- Forma options for the wizard
/** ACC hubs the signed-in user can see, and per hub the project templates (the community template first). */
export function formaOptions(token: string) {
  return run("onboard-options", token, {}, async (c) => {
    const hubs = (await c.all("/project/v1/hubs")).filter((h) => String(h.id).startsWith("b."))
      .map((h) => ({ id: h.id as string, name: String(h.attributes?.name ?? h.id) }));
    const out: { id: string; name: string; templates: { id: string; name: string }[]; error?: string }[] = [];
    for (const h of hubs) {
      // A big hub has hundreds of templates; only Plat's own are worth offering (name contains the match or "Plat").
      const found = new Map<string, string>();
      let error: string | undefined;
      for (const term of [TEMPLATE_MATCH, "plat"]) {
        const r = await c.api("GET", `/construction/admin/v1/accounts/${bare(h.id)}/projects?filter[classification]=template`
          + `&filter[name]=${enc(term)}&filterTextMatch=contains&fields=name,classification,status&limit=50`);
        if (!r.ok) { error = `Templates: ${r.status}`; continue; }
        // The name filter matches loosely (any word), so check the whole phrase here.
        for (const p of r.json.results ?? []) {
          if (p.status !== "archived" && String(p.name).toLowerCase().includes(term)) found.set(p.id, p.name);
        }
      }
      const templates = [...found].map(([id, name]) => ({ id, name }))
        .sort((a, b) => Number(b.name.toLowerCase().includes(TEMPLATE_MATCH)) - Number(a.name.toLowerCase().includes(TEMPLATE_MATCH)) || a.name.localeCompare(b.name));
      out.push({ ...h, templates, ...(error ? { error } : {}) });
    }
    return { hubs: out };
  });
}

// ---------------------------------------------------------------- step: create the project
async function findProject(c: Client, account: string, name: string) {
  const r = await c.api("GET", `/construction/admin/v1/accounts/${account}/projects?filter[name]=${enc(name)}`
    + "&filterTextMatch=equals&fields=name,status&limit=20");
  return r.ok ? (r.json.results ?? []).find((p: any) => p.name === name) as { id: string; status: string } | undefined : undefined;
}

export function createProject(token: string, id: string, hub: string, template: string | null) {
  return run("onboard-project", token, { id, hub, template }, async (c) => {
    const co = await loadCommunity(id);
    if (co.acc_project_id) return { project: co.acc_project_id, reused: true, note: "The community already has its Forma project." };
    const account = bare(hub);
    const name = co.onboarding?.project_name || `Plat - ${co.name} - ${co.state ?? ""}`.trim();
    const st = co.state ? STATES[co.state] : undefined;
    const body: Record<string, unknown> = {
      name, type: PROJECT_TYPE, classification: "production", jobNumber: co.code ?? undefined,
      addressLine1: co.address_line ?? undefined, city: co.city ?? undefined, stateOrProvince: st?.name ?? co.state ?? undefined,
      postalCode: co.postal_code ?? undefined, country: "US", timezone: co.timezone ?? st?.tz ?? undefined,
      latitude: co.latitude != null ? String(co.latitude) : undefined, longitude: co.longitude != null ? String(co.longitude) : undefined,
      description: `${co.name}, ${co.divisions.name} division. Onboarded by Plat.`,
    };
    let project = await findProject(c, account, name); // a retry after a timeout finds the one it already made
    let fromTemplate: boolean | null = null;
    let templateNote: string | undefined;
    if (!project) {
      let r = template ? await c.api("POST", `/construction/admin/v1/accounts/${account}/projects`, { ...body, template: { projectId: template } }) : null;
      if (r?.ok) fromTemplate = true;
      if (r && !r.ok) templateNote = `From the template: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}. Created it blank instead.`;
      if (!r?.ok) {
        r = await c.api("POST", `/construction/admin/v1/accounts/${account}/projects`, body);
        fromTemplate = false;
      }
      if (!r.ok) throw new Error(`Creating the project returned ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
      project = { id: r.json.id, status: r.json.status };
    }
    // A new project starts with no members: make the signed-in user its admin (that also brings in the template's members).
    const me = await c.api("GET", "https://api.userprofile.autodesk.com/userinfo");
    const email = me.ok ? me.json?.email : undefined;
    let admin = "skipped: no email from the sign-in";
    if (email) {
      const a = await c.api("POST", `/construction/admin/v1/projects/${project.id}/users`, {
        email, products: [{ key: "projectAdministration", access: "administrator" }, { key: "docs", access: "administrator" }],
      });
      admin = a.ok ? "added" : a.status === 409 ? "already a member" : `failed: ${a.status} ${JSON.stringify(a.json).slice(0, 160)}`;
    }
    await onboardRpc({ action: "project", id, hub, project: `b.${project.id}`, from_template: fromTemplate,
      forma_url: `https://acc.autodesk.com/docs/files/projects/${project.id}`,
      note: `${name}${fromTemplate ? " from the community template" : ""}; admin ${admin}` });
    return { project: `b.${project.id}`, name, status: project.status, fromTemplate, admin, ...(templateNote ? { templateNote } : {}) };
  });
}

// ---------------------------------------------------------------- step: wait for Docs
export function projectReady(token: string, id: string) {
  return run("onboard-ready", token, { id }, async (c) => {
    const co = await loadCommunity(id);
    if (!co.acc_project_id || !co.acc_hub_id) throw new Error("Create the project first.");
    const p = await c.api("GET", `/construction/admin/v1/projects/${bare(co.acc_project_id)}?fields=status,products`);
    const status = p.ok ? p.json.status : `unknown (${p.status})`;
    const docs = p.ok ? (p.json.products ?? []).find((x: any) => x.key === "docs")?.status : undefined;
    const tops = await c.api("GET", `/project/v1/hubs/${enc(co.acc_hub_id)}/projects/${enc(co.acc_project_id)}/topFolders`);
    const files = tops.ok && (tops.json.data ?? []).some((f: any) => f.attributes?.displayName === "Project Files");
    return { ready: status === "active" && Boolean(files), status, docs: docs ?? "unknown", projectFiles: Boolean(files) };
  });
}

// ---------------------------------------------------------------- step: folders and attributes
export async function setupFolders(token: string, id: string): Promise<CheckResult> {
  const co = await loadCommunity(id);
  if (!co.acc_project_id || !co.acc_hub_id) return { ok: false, summary: {}, calls: [], error: "Create the project first." };
  const r = await provisionCommunity(token, co.acc_hub_id, co.acc_project_id, false);
  if (r.ok) await onboardRpc({ action: "stage", id, stage: "folders", note: JSON.stringify(r.summary.folders ?? {}) });
  return r;
}

// ---------------------------------------------------------------- step: copy the models from the plan library
export function copyModels(token: string, id: string, origin: string) {
  return run("onboard-models", token, { id }, async (c) => {
    const t0 = Date.now();
    const co = await loadCommunity(id);
    if (!co.acc_project_id || !co.acc_hub_id) throw new Error("Create the project first.");
    const project = co.acc_project_id;
    const codes = co.onboarding?.models ?? [];
    const { templates } = await getLibrary();
    const picked = codes.map((code) => templates.find((t) => t.plan_code === code)).filter(Boolean) as Template[];
    if (!picked.length) throw new Error("No models picked.");
    const lib = await libraryFiles(picked.map((t) => t.id));
    const missing = picked.filter((t) => !lib.some((f) => f.template_id === t.id && f.role === "plan_dwg"));
    if (missing.length) {
      throw new Error(`${missing.map((t) => t.plan_name).join(", ")} ${missing.length === 1 ? "is" : "are"} not in the plan library `
        + "project yet. Publish the library first (Forma setup, step 7).");
    }

    const tops = await c.all(`/project/v1/hubs/${enc(co.acc_hub_id)}/projects/${enc(project)}/topFolders`);
    const root = tops.find((f) => f.attributes.displayName === "Project Files");
    if (!root) throw new Error("No Project Files folder yet.");
    const modelsId = (await childFolders(c, project, root.id)).get(MODELS_FOLDER);
    if (!modelsId) throw new Error(`No "${MODELS_FOLDER}" folder: run the folders step first.`);
    const defs = new Map((await listDefs(c, project, modelsId)).map((d: any) => [d.name as string, Number(d.id)]));
    const appliesTo = (definitions as { appliesTo: Record<string, string[]> }).appliesTo;
    const applies = new Set(Object.entries(appliesTo).filter(([, kinds]) => kinds.includes("community_model")).map(([n]) => n));
    const existing = await childFolders(c, project, modelsId);

    const prefix = (co.code ?? co.slug.slice(0, 4)).toUpperCase();
    const rows: { path: string; state: "uploaded" | "exists" | "failed" | "pending"; note?: string }[] = [];
    const models: Record<string, unknown>[] = [];
    const refused = new Set<string>();
    for (const t of picked) {
      const folderName = `${t.plan_code} ${t.plan_name}`;
      let folder = existing.get(folderName);
      if (!folder) {
        const r = await createFolder(c, project, modelsId, folderName);
        folder = r.ok ? r.json?.data?.id : (await childFolders(c, project, modelsId)).get(folderName);
        if (!folder) throw new Error(`Could not create ${MODELS_FOLDER} / ${folderName}: ${r.status}`);
      }
      const dwg = lib.find((f) => f.template_id === t.id && f.role === "plan_dwg")!;
      const values = templateAttrs(t, `${origin}/plans/${t.plan_code}`, refused);
      const attrs: Record<string, string> = {
        ...Object.fromEntries(Object.entries(values).filter(([n]) => applies.has(n))),
        "Source Template": `${t.plan_code} ${t.plan_name}`, "Source Version": `v${dwg.version_number}`,
      };
      const body = Object.entries(attrs).filter(([n]) => defs.has(n)).map(([n, value]) => ({ id: defs.get(n)!, value }));
      let have = await listFolder(c, project, folder);
      for (const src of lib.filter((f) => f.template_id === t.id)) {
        const name = `${prefix}_${t.plan_code}_${t.plan_name.replace(/\s+/g, "")}${src.role === "sheets_pdf" ? "_sheets.pdf" : /\.dwg$/i.test(src.file_name) ? ".dwg" : ".dxf"}`;
        const row: (typeof rows)[number] = { path: `${MODELS_FOLDER} / ${folderName} / ${name}`, state: "pending" };
        rows.push(row);
        if (have.items.has(name)) { row.state = "exists"; continue; }
        if (Date.now() - t0 > TIME_BOX_MS) { row.note = "time ran out; run again"; continue; }
        try {
          const bytes = await downloadVersion(c, src.project_id, src.version_urn);
          const version = await uploadBytes(c, project, folder, name, bytes, { deadline: t0 + TIME_BOX_MS + 30_000 });
          if (body.length) await writeAttributes(c, project, version, body);
          row.state = "uploaded";
        } catch (e) {
          row.state = "failed";
          row.note = (e as Error).message.slice(0, 200);
        }
      }
      have = await listFolder(c, project, folder);
      const files = [...have.items.entries()].map(([name, it]) => ({
        folder_urn: folder, item_urn: it.item, version_urn: it.version, version_number: it.versionNumber, file_name: name,
        role: /\.(dxf|dwg)$/i.test(name) ? "plan_dwg" : name.endsWith(".pdf") ? "sheets_pdf" : "other", web_url: it.web, size: it.size,
      }));
      const check = await readAttributes(c, project, files.filter((f) => f.role === "plan_dwg").map((f) => f.version_urn));
      const mismatched = files.filter((f) => f.role === "plan_dwg")
        .flatMap((f) => Object.entries(attrs).filter(([n, v]) => defs.has(n) && check.get(f.version_urn)?.[n] !== v).map(([n]) => n));
      if (mismatched.length) rows.push({ path: `${folderName}: attributes`, state: "failed", note: `not read back: ${mismatched.join(", ")}` });
      models.push({ plan_code: t.plan_code, version_urn: dwg.version_urn, version_number: dwg.version_number, files });
    }
    const done = rows.every((r) => r.state === "uploaded" || r.state === "exists");
    if (done) await onboardRpc({ action: "models", id, hub: co.acc_hub_id, project, models });
    return { done, models: picked.length, uploaded: rows.filter((r) => r.state === "uploaded").length,
      alreadyThere: rows.filter((r) => r.state === "exists").length, failed: rows.filter((r) => r.state === "failed").length,
      ...(refused.size ? { valuesNotInDropdowns: [...refused] } : {}), rows };
  });
}
