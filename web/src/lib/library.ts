// App data: plans (v_library), communities (v_communities) and the activity feed (v_activity) from Supabase when
// the server has credentials, otherwise the bundled snapshots exported from the same views (db/snapshot.sh).
// Both return the same document shapes.
import { cacheLife, cacheTag } from "next/cache";
import activitySnapshot from "@/data/activity.json";
import assetManifest from "@/data/assets.json";
import communitySnapshot from "@/data/communities.json";
import snapshot from "@/data/library.json";

export const DATA_TAG = "plat-data";

export type Material = { code: string; description: string; category: string };
export type Facade = { label: string; style: string; description: string | null; materials: Material[] };
export type Room = { id: string; name: string; type: string; level: number; w_ft: number | null; d_ft: number | null; area_sf: number };
export type Usage = {
  community: string; slug: string; city: string | null; state: string | null; metro: string | null;
  source: "plat" | "public_listing" | "sample"; collection: string | null; url: string | null; acc: boolean; lots: number;
};
export type Check = { code: string; area: string; label: string; missing: number; detail: string | null };
export type Health = {
  score: number; band: "complete" | "gaps" | "incomplete";
  areas: { area: string; points: number; earned: number }[]; missing: Check[]; checked_at: string;
};
export type Finding = {
  rule: string; severity: "info" | "warn" | "fail"; message: string; created_at: string;
  details: { other_code?: string; other_name?: string; other_division?: string; score?: number;
             parts?: Record<string, number>; missing?: string[] };
};
export type Decision = { decision: "complete" | "keep_both" | "merge" | "retire"; note: string | null; by: string | null; at: string; other: string | null };
export type Task = { label: string; owner: string | null; due: string | null; status: "open" | "done" };
export type Similar = { code: string; name: string; division: string; score: number; parts: Record<string, number> };
export type CostLine = {
  item: string; description: string; unit: string; category: string; facade: string; option: string;
  qty: number; low: number; high: number;
};
export type Cost = {
  basis: string; unit_costs: string;
  facades: { label: string; low: number; high: number }[];
  options: { code: string; low: number; high: number }[];
  lines: CostLine[];
};
export type Template = {
  id: string;
  plan_code: string;
  plan_name: string;
  revision: number;
  status: "draft" | "in_review" | "released" | "retired";
  updated_at?: string;
  division: { code: string; name: string; state: string | null };
  collection: string | null;
  archetype: string | null;
  archetype_name: string | null;
  product_type: string;
  stories: number;
  beds: number;
  beds_max: number | null;
  baths_full: number;
  baths_half: number;
  garage_bays: number | null;
  garage_load: string | null;
  heated_sf: number;
  footprint_ft: { w: number | null; d: number | null };
  min_lot_width_ft: number | null;
  foundation: string | null;
  owner_suite: string | null;
  next_gen: boolean;
  flex_room: boolean;
  plate_height_ft: number | null;
  roof_pitch: string | null;
  swings: string[];
  public_reference: { url?: string; community?: string; source?: string } | null;
  search_text: string | null;
  legacy?: boolean;
  assets?: Assets | null;           // plans added through Plat: preview images and uploaded files (db/012)
  intake?: { by: string; file: string; at: string; sheets?: string | null } | null;
  revision_of?: string | null;
  rooms: Room[];
  facades: Facade[];
  options: { code: string; label: string; layer: string; sf_delta: number }[];
  usage?: Usage[];
  health?: Health | null;
  findings?: Finding[];
  decisions?: Decision[];
  tasks?: Task[];
  similar?: Similar[];
  cost?: Cost | null;
};
export type Picture = { src: string; w: number; h: number };
export type PlanPicture = Picture & { level: number; label: string };
export type Assets = {
  elevations: Record<string, Picture>;
  plan?: Picture; // single-level packages published before multi-level support
  plans?: PlanPicture[];
  files: { label: string; kind: string; href: string; bytes: number }[];
  front?: { kind: string; ft: number }[]; // ground floor, left to right as drawn (swing L)
};
export type CommunityModel = {
  plan_code: string; plan_name: string; model_name: string; collection: string | null; status: string; url: string | null;
  source_version: number; template_revision: number; adopted: string; heated_sf: number; beds: number; stories: number;
  template_status: string; lots: number; forma_url?: string | null; folder_url?: string | null;
  library_version?: number | null; from_file?: boolean;
  min_lot_width?: number | null; facades?: string[]; options?: { code: string; label: string }[];
  /** the facade the community shows for this model, when it picked one */
  featured_facade?: string | null;
};
export type Lot = {
  phase: string; block: string; lot: string; address: string | null; status: string; sold_at: string | null;
  plan_code: string | null; plan_name: string | null; facade: string | null; swing: string | null; options: string[] | null;
  generated_at: string | null;
  model_url?: string | null; folder_url?: string | null; files?: { name: string; role: string; url: string | null }[];
  plot_png?: string | null; location_id?: string | null; asset_id?: string | null; build_status?: string | null;
  issues_open?: number; rfis_open?: number; behind?: boolean | null;
};
/** A lot not sold yet, with its size, for the sell-a-lot form. */
export type OpenLot = {
  phase: string; block: string; lot: string; address: string | null; lot_width: number | null; lot_depth: number | null;
  location_id: string | null;
};
export type Site = {
  blocks?: Record<string, { phase: string; street: string; lot_width: number; lot_depth: number; lots?: number;
    first_number?: number; step?: number }>;
  setbacks_ft?: { front: number; side: number; rear: number };
};
/** How much an open field item needs attention: red = overdue or critical, yellow = due within a week, high priority or
 * a problem in a plan template (every lot built from that plan carries it), green = on track. */
export type Attention = "red" | "yellow" | "green";
export const DUE_SOON_DAYS = 7;
const LEVEL_ORDER: Record<Attention, number> = { red: 0, yellow: 1, green: 2 };

/** Community health, from Plat and Forma Build: the community page and the Forma Insights card. */
export type CommunityHealth = {
  slug: string; name: string; code: string | null; city: string | null; state: string | null; forma_url: string | null;
  lots_planned: number | null; sold: number; by_status: Record<string, number>;
  issues_open: number; issues_overdue: number; rfis_open: number; rfis_overdue: number; template_issues: number;
  important: { kind: "issue" | "rfi"; number: string | null; title: string; status: string; priority: string | null;
    due: string | null; url: string | null; lot: string | null; plan_code: string | null; overdue: boolean | null;
    /** days until due (negative = overdue), counted in the community's day; set by getCommunityHealth */
    days?: number | null; level?: Attention }[];
  models_behind: number; lot_plans_behind: number; synced_at: string | null; build_connected: boolean;
};
export type Community = {
  id: string; slug: string; name: string; code: string | null; city: string | null; state: string | null; metro: string | null;
  source: "plat" | "public_listing" | "sample"; status: string; listing_url: string | null;
  division: { code: string; name: string }; acc_project_id: string | null; provisioned_at: string | null; created_at: string;
  address_line?: string | null; postal_code?: string | null; latitude?: number | null; longitude?: number | null;
  timezone?: string | null; lots_planned?: number | null; picture_url?: string | null; forma_url?: string | null;
  onboarded_at?: string | null; onboarding_stage?: string | null;
  site?: Site; build?: { connected: boolean; synced_at: string | null; connected_at: string | null };
  open_lots?: OpenLot[];
  models: CommunityModel[]; lots: Lot[];
};
export type Activity = {
  at: string; kind: string; title: string; detail: string | null; actor: string | null; href: string | null;
  plan_code: string | null; plan_name: string | null; community_slug: string | null; community: string | null;
};

function supabase(): { url: string; headers: Record<string, string> } | null {
  const url = process.env.SUPABASE_URL;
  // The publishable key is enough: RLS lets it read the catalog, communities and health data, nothing else.
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  // New-style keys (sb_publishable_..., sb_secret_...) go in the apikey header only; legacy JWT keys also as Bearer.
  const headers: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { url, headers };
}

async function rows<T>(path: string): Promise<T[]> {
  const db = supabase()!;
  const res = await fetch(`${db.url}/rest/v1/${path}`, { headers: db.headers });
  if (!res.ok) throw new Error(`Query ${path.split("?")[0]} failed: Supabase returned ${res.status}`);
  return (await res.json()) as T[];
}

export type Rendering = {
  id: string; plan_code: string; plan_name: string; division: string; facade: string; style: string;
  variant: "drawing" | "photo"; status: "queued" | "generated" | "approved" | "rejected"; image_url: string | null;
  check_result: { verdict: "pass" | "fail" | "unchecked"; notes: string; stories?: [number, number];
                  garage_doors?: [number, number]; front_windows?: [number, number]; error?: string } | null;
  attempts: number; scene: string | null; decided_by: string | null; approved_at: string | null; note: string | null;
  created_at: string;
};

/** Every template rendering, newest first. Not cached, so a new one shows up right away on the renderings page. */
export async function getRenderings(): Promise<Rendering[]> {
  if (!supabase()) return [];
  return rows<Rendering>("v_renderings?select=id,plan_code,plan_name,division,facade,style,variant,status,image_url," +
    "check_result,attempts,scene,decided_by,approved_at,note,created_at&order=created_at.desc&limit=200");
}

/** Approved renderings by plan code and facade label. */
export async function getApprovedRenderings(): Promise<Record<string, Record<string, string>>> {
  "use cache";
  cacheLife("minutes");
  cacheTag(DATA_TAG);
  if (!supabase()) return {};
  const out: Record<string, Record<string, string>> = {};
  for (const r of await rows<{ plan_code: string; facade: string; image_url: string | null }>(
    "v_renderings?select=plan_code,facade,image_url&status=eq.approved")) {
    if (r.image_url) (out[r.plan_code] ??= {})[r.facade] = r.image_url;
  }
  return out;
}

export type FormaFile = { role: "plan_dwg" | "sheets_pdf" | "takeoff" | "other"; name: string; url: string | null; version: number;
  by?: string | null; at?: string | null };
/** The latest version of the plan's drawing saved in Forma, as Plat read it (db/015 forma_version_record). */
export type FormaVersion = { number: number; by: string | null; at: string; file: string; read: boolean; read_error: string | null;
  changes: { field: string; from: string | number | null; to: string | number; unit?: string }[]; models_behind: number };
/** A price or quantity change read from a takeoff workbook saved in Forma (db/016 takeoff_workbook_record). */
export type CostUpdate = { number: number; by: string | null; at: string; file: string; division: string; plan: string;
  source: boolean; plans: number;
  prices: { item: string; description: string; unit: string; from: [number, number]; to: [number, number] }[];
  quantities: { item: string; description: string; unit: string; facade: string; option: string; from: number; to: number }[] };
export type Forma = {
  folder: { url: string | null; path: string } | null;
  files: FormaFile[];
  renderings: Record<string, { url: string | null; version: number }>;
  latest?: FormaVersion | null;
  cost_update?: CostUpdate | null;
};

/** Where each plan lives in the plan library project in Forma (ACC Docs), by plan code; empty until published. */
export async function getForma(): Promise<Record<string, Forma>> {
  "use cache";
  cacheLife("minutes");
  cacheTag(DATA_TAG);
  if (!supabase()) return {};
  try {
    const out: Record<string, Forma> = {};
    for (const r of await rows<Forma & { plan_code: string }>("v_forma?select=plan_code,folder,files,renderings,latest,cost_update")) {
      if (r.folder || r.files.length) {
        out[r.plan_code] = { folder: r.folder, files: r.files, renderings: r.renderings, latest: r.latest, cost_update: r.cost_update };
      }
    }
    return out;
  } catch {
    return {}; // a database without db/008_forma.sql yet
  }
}

export async function getLibrary(): Promise<{ templates: Template[]; source: "database" | "snapshot" }> {
  "use cache";
  cacheLife("minutes");
  cacheTag(DATA_TAG);
  if (!supabase()) return { templates: snapshot as unknown as Template[], source: "snapshot" };
  const docs = await rows<{ doc: Template }>("v_library?select=doc&status=neq.retired&order=plan_name");
  return { templates: docs.map((r) => r.doc), source: "database" };
}

export async function getTemplate(code: string) {
  const { templates } = await getLibrary();
  return templates.find((t) => t.plan_code === code);
}

/** One plan straight from the database, past the cache: a plan added a moment ago may not be in getLibrary() yet. */
export async function getTemplateFresh(code: string): Promise<Template | undefined> {
  if (!supabase()) return getTemplate(code);
  const [r] = await rows<{ doc: Template }>(`v_library?select=doc&plan_code=eq.${encodeURIComponent(code)}&status=neq.retired`);
  return r?.doc;
}

export async function getCommunities(): Promise<Community[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag(DATA_TAG);
  if (!supabase()) return communitySnapshot as unknown as Community[];
  const docs = await rows<{ doc: Community }>("v_communities?select=doc&order=name");
  return docs.map((r) => r.doc);
}

export async function getCommunity(slug: string) {
  return (await getCommunities()).find((c) => c.slug === slug);
}

export type TakeoffInfo = {
  plan_code: string;
  takeoff: { project?: string; package_id?: string; package_name?: string; url?: string; synced_at?: string; rows?: number;
    items?: number; types?: number; set_up_at?: string; skipped?: { item: string; facade: string | null; why: string }[] };
  /** scope "front": measured on the facade's elevation sheet, compared with Plat's front part; qty adds the generated
   * sides and rear. scope "all": measured whole, compared with the generated line. */
  measured: { item: string; description: string; unit: string; facade: string; option: string; scope: "all" | "front" | null;
    measured: number | null; compare: number | null; qty: number; generated: number | null }[];
};

/** The plan's package in Forma Takeoff and what was measured there, if it has one. */
export async function getTakeoff(code: string): Promise<TakeoffInfo | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(DATA_TAG);
  if (!supabase()) return null;
  try {
    const [r] = await rows<TakeoffInfo>(`v_takeoff?select=plan_code,takeoff,measured&plan_code=eq.${encodeURIComponent(code)}`);
    return r ?? null;
  } catch {
    return null; // a database without db/014_forma_takeoff.sql yet
  }
}

/** Community health (sold lots, field issues and RFIs, out-of-date models) for the page and the Forma Insights card. */
export async function getCommunityHealth(slug: string): Promise<CommunityHealth | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(DATA_TAG);
  if (!supabase()) return null;
  try {
    const [r] = await rows<{ doc: CommunityHealth }>(`v_community_health?select=doc&slug=eq.${encodeURIComponent(slug)}`);
    if (!r?.doc) return null;
    // levels are dated here, inside the cache, so a cached card and its levels agree (the day as seen in Central time,
    // like the card's "as of" line)
    const today = Date.parse(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }));
    return { ...r.doc, important: r.doc.important.map((x) => {
      const days = x.due ? Math.round((Date.parse(x.due.slice(0, 10)) - today) / 86_400_000) : null;
      const level: Attention = (days != null && days < 0) || x.priority === "critical" ? "red"
        : (days != null && days <= DUE_SOON_DAYS) || x.priority === "high" || x.plan_code ? "yellow" : "green";
      return { ...x, days, overdue: days != null && days < 0, level };
    }).sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || (a.days ?? 9999) - (b.days ?? 9999)) };
  } catch {
    return null; // a database without db/013_build.sql yet
  }
}

export async function getActivity(limit = 60): Promise<Activity[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag(DATA_TAG);
  if (!supabase()) return (activitySnapshot as unknown as Activity[]).slice(0, limit);
  return rows<Activity>(`v_activity?select=at,kind,title,detail,actor,href,plan_code,plan_name,community_slug,community&order=at.desc&limit=${limit}`);
}

/** Onboarding started in the wizard but not finished. */
export const inProgress = (c: Community) => Boolean(c.onboarding_stage && !c.onboarded_at);
/** Has its own Forma project and is run through Plat. */
export const inForma = (c: Community) => Boolean(c.acc_project_id && !inProgress(c));
export const formaUrl = (c: Community) =>
  c.forma_url ?? (c.acc_project_id ? `https://acc.autodesk.com/docs/files/projects/${c.acc_project_id.replace(/^b\./, "")}` : null);

/** A plan's images and files: the bundled ones of the seeded library, else those stored when the plan was added. */
export function assetsFor(p: string | Pick<Template, "plan_code" | "assets">): Assets {
  const code = typeof p === "string" ? p : p.plan_code;
  return (assetManifest as Record<string, Assets>)[code] ?? (typeof p === "string" ? null : p.assets) ?? { elevations: {}, files: [] };
}
/** Bundled images are site paths, stored ones full URLs. */
export const absolute = (src: string, origin: string) => (/^https?:/.test(src) ? src : `${origin}${src}`);

// ---------------------------------------------------------------- review
/** Findings that ask for a decision: duplicates and completeness gaps, not yet answered by a later decision. */
export function openIssues(t: Template): Finding[] {
  // "Complete" answers the completeness findings raised before it; duplicates are answered by keep, merge or retire,
  // which close their findings in the database.
  const completed = Math.max(0, ...(t.decisions ?? []).filter((d) => d.decision === "complete").map((d) => Date.parse(d.at)));
  return (t.findings ?? []).filter((f) => f.severity !== "info"
    && !((f.rule === "GAPS" || f.rule === "INCOMPLETE") && Date.parse(f.created_at) <= completed));
}
export const needsReview = (t: Template) => openIssues(t).length > 0;

/** In a merge, the plan to keep is the one more communities use, then the more complete one, then the released one. */
export function keeps(a: Template, b: Template) {
  const rank = (t: Template) => [t.usage?.length ?? 0, t.health?.score ?? 0, t.status === "released" ? 1 : 0, t.legacy ? 0 : 1];
  const ra = rank(a), rb = rank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i];
  return a.plan_code < b.plan_code;
}

// ---------------------------------------------------------------- cost
export function costRange(t: Template): { low: number; high: number } | null {
  const f = t.cost?.facades ?? [];
  if (!f.length) return null;
  return { low: Math.min(...f.map((x) => x.low)), high: Math.max(...f.map((x) => x.high)) };
}
export const money = (n: number) => `$${Math.round(n / 1000).toLocaleString("en-US")}k`;
export const moneyRange = (r: { low: number; high: number }) => `${money(r.low)}–${money(r.high)}`;

// ---------------------------------------------------------------- search
export type Query = { q: string; beds?: number; stories?: number; sf?: number; lot?: number; state?: string; price?: number; health?: string };

export function parseQuery(sp: Record<string, string | string[] | undefined>): Query {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) ?? "";
  const num = (k: string) => (Number(one(k)) > 0 ? Number(one(k)) : undefined);
  return {
    q: one("q").trim(), beds: num("beds"), stories: num("stories"), sf: num("sf"), lot: num("lot"),
    state: one("state") || undefined, price: num("price"), health: one("health") || undefined,
  };
}

/** The states a plan is used in (two-letter codes, sorted). Plans carry states only, no community or city. */
export const usedIn = (t: Template) => [...new Set((t.usage ?? []).map((u) => u.state).filter(Boolean) as string[])].sort();

/** Structured filters plus keyword match; every word has to appear somewhere in the plan's text. */
export function search(templates: Template[], query: Query): Template[] {
  const words = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  return templates.filter((t) => {
    if (query.beds && (t.beds_max ?? t.beds) < query.beds) return false;
    if (query.stories && Number(t.stories) !== query.stories) return false;
    if (query.sf && t.heated_sf > query.sf) return false;
    if (query.lot && (t.min_lot_width_ft ?? 0) > query.lot) return false;
    if (query.state && !(t.usage ?? []).some((u) => u.state === query.state)) return false;
    if (query.price) {
      const r = costRange(t);
      if (!r || r.low > query.price) return false;
    }
    if (query.health === "review" && !needsReview(t)) return false;
    if (query.health && query.health !== "review" && t.health?.band !== query.health) return false;
    if (!words.length) return true;
    const hay = [t.plan_name, t.plan_code, t.collection, t.division.name, t.division.code, t.search_text,
      ...usedIn(t),
      ...t.facades.flatMap((f) => [f.label, f.style, ...f.materials.flatMap((m) => [m.code, m.description])])]
      .join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// ---------------------------------------------------------------- formatting
export const baths = (t: Template) => String(t.baths_full + t.baths_half * 0.5);
export const beds = (t: Template) => (t.beds_max && t.beds_max > t.beds ? `${t.beds}–${t.beds_max}` : String(t.beds));
export const garage = (t: Template) => (t.garage_bays ? `${t.garage_bays}-car` : "None");
export const sf = (n: number) => n.toLocaleString("en-US");
export const feet = (n: number | null) => (n == null ? "–" : `${Number(n)}'`);
export const stories = (t: Template) => (Number(t.stories) === 1 ? "1 story" : `${Number(t.stories)} stories`);
export const statusLabel: Record<Template["status"], string> = {
  draft: "Draft", in_review: "In review", released: "Released", retired: "Retired",
};
export const lotStatusLabel: Record<string, string> = {
  available: "Available", sold: "Sold", plans_generated: "Plans generated", permitted: "Permitted",
  started: "Under construction", closed: "Closed",
};
export const LOT_STATUSES = ["sold", "plans_generated", "permitted", "started", "closed"];
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
/** "Dec 5". A plain date ("2026-12-05", a due date) is that calendar day; a timestamp is the day in New York time. */
export const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", {
  month: "short", day: "numeric", timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "UTC" : "America/New_York" });
