// Forma Build for a community (showcase): one location per lot (Phase > Block > Lot), one home asset per sold lot in a
// Homes category with a stage status set and Plat's attributes, and the read-back of home stages, issues and RFIs.
// An issue whose type is "Plan template" is about the plan, not the lot: Plat raises it as a finding on that plan.
// Plat writes the location and the asset when a lot is sold; after that the field owns the stage in Forma Build.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS payloads are read loosely on purpose */
import "server-only";
import { type Client, bare, enc, run } from "./checks";
import { rpc } from "./db";
import { type CommunityRecord, communityDoc, communityRecord, lotKey } from "./lots";

export type BuildStep = { step: string; done: string };

const LOC = (p: string) => `/construction/locations/v2/projects/${bare(p)}/trees/default/nodes`;
const AS1 = (p: string) => `/construction/assets/v1/projects/${bare(p)}`;
const AS2 = (p: string) => `/construction/assets/v2/projects/${bare(p)}`;
const ISS = (p: string) => `/construction/issues/v1/projects/${bare(p)}`;
const RFI = (p: string) => `/construction/rfis/v2/projects/${bare(p)}`;

/** Plat lot status -> the home asset's status in Forma Build, and back. */
export const STAGES: { status: string; label: string; color: string }[] = [
  { status: "sold", label: "Sold", color: "gray" },
  { status: "plans_generated", label: "Plans generated", color: "blue" },
  { status: "permitted", label: "Permitted", color: "yellow" },
  { status: "started", label: "Under construction", color: "orange" },
  { status: "closed", label: "Closed", color: "green" },
];
const HOME_ATTRS = ["Plan", "Facade", "Swing", "Options", "Address", "Plat link"];
const OPEN_ISSUE = new Set(["draft", "open", "pending", "in_progress", "in_review", "not_approved", "in_dispute", "answered"]);

const list = async (c: Client, path: string): Promise<any[]> => {
  const out: any[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 50; i++) {
    const sep = path.includes("?") ? "&" : "?";
    const j: any = await c.must("GET", `${path}${sep}limit=200${cursor ? `&cursorState=${enc(cursor)}` : ""}`);
    out.push(...(j.results ?? j.data ?? []));
    cursor = j.pagination?.cursorState;
    if (!cursor) break;
  }
  return out;
};

const pagedOffset = async (c: Client, path: string): Promise<any[]> => {
  const out: any[] = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const sep = path.includes("?") ? "&" : "?";
    const j: any = await c.must("GET", `${path}${sep}limit=100&offset=${offset}`);
    const rows = j.results ?? j.data ?? [];
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
};

// ---------------------------------------------------------------- locations
async function ensureLocations(c: Client, project: string, keys: { phase: string; block: string; lot: string }[], ids: Record<string, string>) {
  const nodes = await pagedOffset(c, LOC(project));
  const root = nodes.find((n) => !n.parentId || n.type === "Root");
  if (!root) throw new Error("The community project has no location tree.");
  const child = (parent: string, name: string) => nodes.find((n) => n.parentId === parent && n.name === name)?.id as string | undefined;
  let created = 0;
  const ensure = async (key: string, parent: string, name: string) => {
    if (ids[key] && nodes.some((n) => n.id === ids[key])) return ids[key];
    const found = child(parent, name);
    if (found) return (ids[key] = found);
    const node = await c.must("POST", LOC(project), { parentId: parent, type: "Area", name });
    nodes.push(node);
    created++;
    return (ids[key] = node.id);
  };
  for (const k of keys) {
    const phase = await ensure(`P${k.phase}`, root.id, `Phase ${k.phase}`);
    const block = await ensure(`P${k.phase}-${k.block}`, phase, `Block ${k.block}`);
    await ensure(lotKey(k), block, `Lot ${k.lot}`);
  }
  return { root: root.id as string, created };
}

// ---------------------------------------------------------------- assets setup
async function ensureAssetsSetup(c: Client, project: string, com: CommunityRecord, models: { plan_code: string; plan_name: string }[]) {
  const b = { ...(com.build ?? {}) } as Record<string, any>;
  const cats = await list(c, `${AS1(project)}/categories?includeUid=true`);
  const root = cats.find((x) => x.isRoot) ?? cats.find((x) => !x.parentId);
  if (!root) throw new Error("Forma Build Assets has no root category in this project.");
  const findCat = (parent: string, name: string) => cats.find((x) => String(x.parentId) === String(parent) && x.name === name);
  const homes = findCat(root.id, "Homes") ?? await c.must("POST", `${AS1(project)}/categories`, { name: "Homes", parentId: root.id, description: "One asset per home, by lot (Plat)" });
  b.category = String(homes.id);
  b.model_categories = { ...(b.model_categories ?? {}) };
  for (const m of models) {
    const name = `${m.plan_code} ${m.plan_name}`;
    const sub = findCat(homes.id, name) ?? await c.must("POST", `${AS1(project)}/categories`, { name, parentId: homes.id });
    b.model_categories[m.plan_code] = String(sub.id);
  }

  // stage status set, assigned to Homes (subcategories inherit it)
  const sets = await list(c, `${AS1(project)}/status-step-sets`);
  let set = sets.find((s) => s.name === "Home stages");
  if (!set) set = await c.must("POST", `${AS1(project)}/status-step-sets`, { name: "Home stages", description: "Plat lot stages" });
  b.status_set = String(set.id);
  const statusPath = `${AS1(project)}/status-step-sets/${enc(b.status_set)}/statuses`;
  const have = set.values ?? set.statuses ?? (await list(c, statusPath));
  b.statuses = { ...(b.statuses ?? {}) };
  for (const s of STAGES) {
    const hit = have.find((x: any) => x.label === s.label);
    const st = hit ?? await c.must("POST", statusPath, { label: s.label, color: s.color, description: `Plat: ${s.status}` });
    b.statuses[s.status] = String(st.id);
  }
  await c.api("PUT", `${AS1(project)}/categories/${enc(b.category)}/status-step-set/${enc(b.status_set)}`);

  // Plat's attributes on Homes
  const attrs = await list(c, `${AS1(project)}/custom-attributes`);
  b.attributes = { ...(b.attributes ?? {}) };
  for (const name of HOME_ATTRS) {
    const a = attrs.find((x) => x.displayName === name)
      ?? await c.must("POST", `${AS1(project)}/custom-attributes`, { displayName: name, dataType: "text", requiredOnIngress: false, maxLengthOnIngress: 255 });
    b.attributes[name] = { id: String(a.id), name: a.name };
    await c.api("PUT", `${AS1(project)}/categories/${enc(b.category)}/custom-attributes/${enc(String(a.id))}`);
  }
  b.connected_at = b.connected_at ?? new Date().toISOString();
  return b;
}

// ---------------------------------------------------------------- home assets
function homeAsset(com: CommunityRecord, b: Record<string, any>, lot: any, locationId: string, origin: string) {
  const attr = (n: string) => b.attributes?.[n]?.name;
  const values: Record<string, string> = {
    Plan: `${lot.plan_code} ${lot.plan_name}`, Facade: lot.facade ?? "", Swing: lot.swing ?? "",
    Options: (lot.options ?? []).join(", ") || "None", Address: lot.address ?? "", "Plat link": `${origin}/communities/${com.slug}`,
  };
  return {
    categoryId: b.model_categories?.[lot.plan_code] ?? b.category,
    statusId: b.statuses?.[lot.status] ?? b.statuses?.sold,
    clientAssetId: `${com.code ?? com.slug} ${lot.block}-${lot.lot}`,
    description: `${lot.address ?? ""}: ${lot.plan_name}, facade ${lot.facade}, swing ${lot.swing}`,
    locationId,
    customAttributes: Object.fromEntries(Object.entries(values).filter(([n]) => attr(n)).map(([n, v]) => [attr(n), v])),
  };
}

async function upsertHomes(c: Client, project: string, com: CommunityRecord, b: Record<string, any>, lots: any[], locs: Record<string, string>, origin: string) {
  const existing = await list(c, `${AS2(project)}/assets?filter[categoryId]=${enc(b.category)}&includeCustomAttributes=true&includeDescendants=true`)
    .catch(() => list(c, `${AS2(project)}/assets`));
  const byClient = new Map(existing.map((a) => [a.clientAssetId, a]));
  const out: Record<string, { asset_id: string; location_id: string; build_status: string }> = {};
  const toCreate: { key: string; body: any; label: string }[] = [];
  for (const lot of lots) {
    const key = lotKey(lot);
    const body = homeAsset(com, b, lot, locs[key], origin);
    const have = byClient.get(body.clientAssetId);
    const label = STAGES.find((s) => s.status === lot.status)?.label ?? "Sold";
    if (have) out[key] = { asset_id: String(have.id), location_id: locs[key], build_status: label };
    else toCreate.push({ key, body, label });
  }
  for (let i = 0; i < toCreate.length; i += 50) {
    const chunk = toCreate.slice(i, i + 50);
    const r = await c.must("POST", `${AS2(project)}/assets:batch-create`, chunk.map((x) => x.body));
    const made: any[] = r.results ?? r ?? [];
    for (const x of chunk) {
      const a = made.find((m: any) => m.clientAssetId === x.body.clientAssetId);
      if (a) out[x.key] = { asset_id: String(a.id), location_id: locs[x.key], build_status: x.label };
    }
    if (r.failures?.length) throw new Error(`Forma Build refused ${r.failures.length} assets: ${JSON.stringify(r.failures[0]).slice(0, 200)}`);
  }
  return out;
}

const origin = () => process.env.PLAT_ORIGIN || "https://plat-wheat.vercel.app";

/** One-time setup (safe to run again): lot locations for every lot in the site plan, the Homes category with its
 * statuses and attributes, and a home asset for every sold lot. */
export function connectBuild(token: string, slug: string) {
  return run("build-connect", token, { slug }, async (c) => {
    const com = await communityRecord(slug);
    if (!com.acc_project_id) throw new Error(`${com.name} is not in Forma yet.`);
    const doc = await communityDoc(slug);
    const steps: BuildStep[] = [];
    const ids: Record<string, string> = { ...(com.build?.locations ?? {}) };
    const all = [...doc.lots, ...(doc.open_lots ?? [])];
    const loc = await ensureLocations(c, com.acc_project_id, all, ids);
    steps.push({ step: "Lot locations", done: `${Object.keys(ids).filter((k) => /^P.+-.+-/.test(k)).length} lots, ${loc.created} new nodes` });
    const b = await ensureAssetsSetup(c, com.acc_project_id, com, doc.models);
    b.locations = ids;
    b.root = loc.root;
    steps.push({ step: "Homes category", done: `${Object.keys(b.model_categories).length} model categories, ${Object.keys(b.statuses).length} stages, ${Object.keys(b.attributes).length} attributes` });
    const homes = await upsertHomes(c, com.acc_project_id, com, b, doc.lots.filter((l) => l.plan_code), ids, origin());
    steps.push({ step: "Home assets", done: `${Object.keys(homes).length} homes` });
    await rpc("build_record", {
      community: slug, build: b,
      lots: [...Object.entries(homes).map(([key, h]) => ({ key, ...h })),
             ...(doc.open_lots ?? []).map((l) => ({ key: lotKey(l), location_id: ids[lotKey(l)] }))],
    });
    return { steps };
  });
}

/** A lot just sold: its location (if missing) and its home asset at the lot's stage. */
export function placeHome(token: string, slug: string, key: string) {
  return run("build-home", token, { slug, key }, async (c) => {
    let com = await communityRecord(slug);
    const project = com.acc_project_id;
    if (!project) throw new Error(`${com.name} is not in Forma yet.`);
    const doc = await communityDoc(slug);
    const lot = doc.lots.find((l) => lotKey(l) === key);
    if (!lot) throw new Error(`Lot ${key} is not sold.`);
    const ids: Record<string, string> = { ...(com.build?.locations ?? {}) };
    await ensureLocations(c, project, [lot], ids);
    let b = com.build ?? {};
    if (!b.category || !b.model_categories?.[lot.plan_code!]) {
      b = await ensureAssetsSetup(c, project, com, doc.models);
      com = { ...com, build: b };
    }
    b.locations = ids;
    const homes = await upsertHomes(c, project, com, b, [lot], ids, origin());
    await rpc("build_record", { community: slug, build: b, lots: Object.entries(homes).map(([k, h]) => ({ key: k, ...h })) });
    const h = homes[key];
    return { message: h ? `Location Phase ${lot.phase} > Block ${lot.block} > Lot ${lot.lot} and home asset ${com.code ?? ""} ${lot.block}-${lot.lot}.` : "Location set; the asset is pending." };
  });
}

/** Reads what Forma Build says about the community's homes, issues and RFIs into Plat. */
export function syncField(token: string, slug: string) {
  return run("build-sync", token, { slug }, async (c) => {
    const com = await communityRecord(slug);
    if (!com.acc_project_id) throw new Error(`${com.name} is not in Forma yet.`);
    const p = com.acc_project_id;
    const doc = await communityDoc(slug);
    const b = com.build ?? {};
    const lotByLocation = new Map(doc.lots.filter((l) => l.location_id).map((l) => [l.location_id!, l]));
    const statusToLot = new Map(Object.entries(b.statuses ?? {}).map(([st, id]) => [String(id), st]));

    // home stages
    const lots: { key: string; build_status: string; status?: string }[] = [];
    if (b.category) {
      const assets = await list(c, `${AS2(p)}/assets?filter[categoryId]=${enc(b.category)}&includeDescendants=true`).catch(() => []);
      for (const a of assets) {
        const lot = doc.lots.find((l) => String(l.asset_id) === String(a.id));
        if (!lot) continue;
        const st = statusToLot.get(String(a.statusId));
        lots.push({ key: lotKey(lot), build_status: STAGES.find((s) => s.status === st)?.label ?? String(a.statusId), status: st });
      }
    }

    // issues (types: "Plan template" points at the plan)
    const types = await c.must("GET", `${ISS(p)}/issue-types?include=subtypes`).then((j: any) => j.results ?? []).catch(() => []);
    const subtype = new Map<string, string>();
    for (const t of types) for (const s of t.subtypes ?? []) subtype.set(s.id, `${t.title} / ${s.title}`);
    const issues = await pagedOffset(c, `${ISS(p)}/issues`).catch(() => []);
    const items: Record<string, unknown>[] = [];
    for (const i of issues) {
      const lot = i.locationId ? lotByLocation.get(i.locationId) : undefined;
      const type = subtype.get(i.issueSubtypeId) ?? "";
      items.push({
        id: i.id, kind: "issue", number: i.displayId != null ? String(i.displayId) : null, title: i.title, status: i.status,
        is_open: OPEN_ISSUE.has(i.status), priority: /critical|high/i.test(JSON.stringify(i.customAttributes ?? [])) ? "high" : null,
        type, due: i.dueDate ?? null, created_at: i.createdAt, updated_at: i.updatedAt, location_id: i.locationId ?? null,
        web_url: `https://acc.autodesk.com/build/issues/projects/${bare(p)}/issues?issueId=${i.id}`,
        plan_code: /plan template/i.test(type) && lot?.plan_code ? lot.plan_code : null,
      });
    }

    // RFIs
    const rfis = await pagedOffset(c, `${RFI(p)}/rfis`).catch(() => []);
    for (const r of rfis) {
      const location = r.location?.id ?? r.locationId ?? r.locations?.[0]?.id ?? null;
      items.push({
        id: r.id, kind: "rfi", number: r.customIdentifier ?? r.displayId ?? null, title: r.title ?? r.question ?? "RFI",
        status: r.status, is_open: !/closed|void/i.test(String(r.status)), priority: r.priority ? String(r.priority).toLowerCase() : null,
        type: r.type ?? null, due: r.dueDate ? String(r.dueDate).slice(0, 10) : null, created_at: r.createdAt, updated_at: r.updatedAt,
        location_id: location, web_url: `https://acc.autodesk.com/build/rfis/projects/${bare(p)}/rfis?preview=${r.id}`,
      });
    }
    const r = await rpc<{ items: number; new_findings: number }>("field_record", { community: slug, items, lots });
    return { homes: lots.length, issues: issues.length, rfis: rfis.length, findings: r.new_findings };
  });
}
