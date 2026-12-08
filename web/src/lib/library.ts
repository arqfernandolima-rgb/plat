// Library data: templates from Supabase (v_library) when the server has credentials, otherwise the bundled
// snapshot exported from the same view (db/snapshot.sh). Both return the same document shape.
import { cacheLife } from "next/cache";
import assetManifest from "@/data/assets.json";
import snapshot from "@/data/library.json";

export type Material = { code: string; description: string; category: string };
export type Facade = { label: string; style: string; description: string | null; materials: Material[] };
export type Room = { id: string; name: string; type: string; level: number; w_ft: number | null; d_ft: number | null; area_sf: number };
export type Template = {
  id: string;
  plan_code: string;
  plan_name: string;
  revision: number;
  status: "draft" | "in_review" | "released" | "retired";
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
  public_reference: { url?: string; community?: string } | null;
  search_text: string | null;
  rooms: Room[];
  facades: Facade[];
  options: { code: string; label: string; layer: string; sf_delta: number }[];
};
export type Picture = { src: string; w: number; h: number };
export type PlanPicture = Picture & { level: number; label: string };
export type Assets = {
  elevations: Record<string, Picture>;
  plan?: Picture; // single-level packages published before multi-level support
  plans?: PlanPicture[];
  files: { label: string; kind: string; href: string; bytes: number }[];
};

export async function getLibrary(): Promise<{ templates: Template[]; source: "database" | "snapshot" }> {
  "use cache";
  cacheLife("minutes");
  const url = process.env.SUPABASE_URL;
  // The publishable key is enough: RLS lets it read the library catalog and nothing else (db/005_rls.sql).
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return { templates: snapshot as Template[], source: "snapshot" };
  // New-style keys (sb_publishable_..., sb_secret_...) go in the apikey header only; legacy JWT keys also as Bearer.
  const headers: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const res = await fetch(`${url}/rest/v1/v_library?select=doc&status=neq.retired&order=plan_name`, { headers });
  if (!res.ok) throw new Error(`Library query failed: Supabase returned ${res.status}`);
  const rows = (await res.json()) as { doc: Template }[];
  return { templates: rows.map((r) => r.doc), source: "database" };
}

export async function getTemplate(code: string) {
  const { templates } = await getLibrary();
  return templates.find((t) => t.plan_code === code);
}

export function assetsFor(code: string): Assets {
  return (assetManifest as Record<string, Assets>)[code] ?? { elevations: {}, files: [] };
}

// ---------------------------------------------------------------- search
export type Query = { q: string; beds?: number; stories?: number; sf?: number; lot?: number };

export function parseQuery(sp: Record<string, string | string[] | undefined>): Query {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) ?? "";
  const num = (k: string) => (Number(one(k)) > 0 ? Number(one(k)) : undefined);
  return { q: one("q").trim(), beds: num("beds"), stories: num("stories"), sf: num("sf"), lot: num("lot") };
}

/** Structured filters plus keyword match; every word has to appear somewhere in the plan's text. */
export function search(templates: Template[], query: Query): Template[] {
  const words = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  return templates.filter((t) => {
    if (query.beds && (t.beds_max ?? t.beds) < query.beds) return false;
    if (query.stories && Number(t.stories) !== query.stories) return false;
    if (query.sf && t.heated_sf > query.sf) return false;
    if (query.lot && (t.min_lot_width_ft ?? 0) > query.lot) return false;
    if (!words.length) return true;
    const hay = [t.plan_name, t.plan_code, t.collection, t.division.name, t.division.code, t.search_text,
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
