// Intake of a new plan drawing: read the DXF against Plat's drawing standard (title block, rooms on A-AREA with
// PLANLIB XDATA, one elevation layout per facade, keynoted materials, option layers), score it like the library
// audit, compare its floor plan with every plan in the library, and draw previews of its floor plans and elevations.
import "server-only";
import { type Dxf, type Ent, type Pt, bounds, hatchPaths, lwpoly, mleaderTexts, num, parseDxf, str, xdata } from "@/lib/dxf";
import type { Template } from "@/lib/library";
import { type Check, type Similar, check } from "@/lib/plan-score";

const CAD_LAYERS = ["A-WALL", "A-WALL-PATT", "A-DOOR", "A-GLAZ", "A-FIXT", "A-FLOR-PATT", "A-FLOR-STRS", "A-AREA", "A-ROOM-TAG",
  "A-ANNO-TEXT", "A-ANNO-DIMS", "A-ANNO-TTLB", "A-ROOF-OTLN", "A-ELEV-OTLN", "A-ELEV-OPNG", "A-ELEV-GRND", "A-ROOF",
  "C-PROP", "G-VPRT"];
const STANDARD = new Set([...CAD_LAYERS, "0", "Defpoints", "C-PROP-SETB", "C-ROAD", "C-ROAD-CNTR", "C-WALK", "C-ANNO", "A-FOOT", "A-FOOT-PATT"]);
const standardLayer = (n: string) => STANDARD.has(n) || n.startsWith("OPT-") || /^FAC-[A-Z0-9]+-(ELEV|MATL|ANNO)$/.test(n);
const TB_TAGS = ["DIVISION", "COLLECTION", "PLAN_NAME", "PLAN_CODE", "FACADE", "SWING", "REVISION", "DATE", "SCALE", "SHEET_TITLE", "SHEET"];
const HEATED = new Set(["secondary", "owner", "living", "service", "wet"]);
const MATERIAL = /^[A-Z]{3}-\d{2}$/;
const PLAN_WEIGHTS = { footprint: 0.25, area: 0.25, program: 0.2, rooms: 0.3 } as const;

export type Room = { id: string; name: string; type: string; level: number; w_ft: number; d_ft: number; area_sf: number };
export type Facade = { label: string; style: string; layout: string; materials: { code: string; description: string }[]; keynoted: boolean };
export type Facts = {
  title: Record<string, string>;
  plan_code: string; plan_name: string; division: string; collection: string; revision: number; swing: string;
  stories: number; beds: number; baths_full: number; baths_half: number; garage_bays: number | null;
  heated_sf: number; footprint_w_ft: number; footprint_d_ft: number; min_lot_width_ft: number;
  roof_pitch: string | null; plate_height_ft: number | null; front: { kind: string; ft: number }[];
  rooms: Room[]; facades: Facade[]; options: { code: string; label: string; layer: string; sf_delta: number }[];
  layouts: string[]; layers: string[]; nonstandard: string[]; insunits: number;
};
export type Drawing = { facts: Facts; checks: Check[]; previews: { kind: "elevation" | "plan"; key: string; title: string; svg: string }[] };

/** "OWNER'S BEDROOM" -> "Owner's Bedroom" (no capital after an apostrophe), "BRENHAM II" -> "Brenham II", "WIC" stays. */
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase())
  .replace(/\b(Ii|Iii|Iv|Wic)\b/g, (m) => m.toUpperCase());
/** A room without a tag is named from its zone id: "bed3" -> "Bed 3", "cl2" -> "Closet", "ownbath" -> "Owner's Bath". */
const ZONES: Record<string, string> = { cl: "Closet", wic: "WIC", ownbed: "Owner's Bedroom", ownbath: "Owner's Bath",
  suitebed: "Suite Bedroom", suitebath: "Suite Bath", powder: "Powder Room" };
const zoneName = (id: string) => {
  const [, base = id, n = ""] = id.match(/^([a-z]+?)(\d*)$/i) ?? [];
  const known = ZONES[base.toLowerCase()];
  return known ? (base.toLowerCase() === "cl" || !n ? known : `${known} ${n}`) : titleCase(`${base}${n ? ` ${n}` : ""}`);
};
const PROPER = /\b(florida|dutch|spanish|tuscan|mediterranean|colonial|french|craftsman|texas|carolina|georgian|tudor|victorian)\b/g;
/** "DUTCH GABLE" -> "Dutch gable", "FLORIDA DUTCH GABLE" -> "Florida Dutch gable": sentence case, proper names kept. */
const sentence = (s: string) => {
  const low = s.toLowerCase().replace(PROPER, (m) => m[0].toUpperCase() + m.slice(1));
  return low.charAt(0).toUpperCase() + low.slice(1);
};
const area = (pts: Pt[]) => Math.abs(pts.reduce((s, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
const inside = ([x, y]: Pt, pts: Pt[]) => {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

/** Reads a DXF and returns the plan it describes, its checks against the standard and previews. `areas`: "stated" takes
 * each zone's area from its PLANLIB data (intake checks it against the outline); "drawn" measures the outline, for a
 * version edited in AutoCAD, where the data doesn't follow a stretched room. */
export function readDrawing(text: string, files: { sheets: boolean }, areas: "stated" | "drawn" = "stated"): Drawing {
  const dxf = parseDxf(text);
  const facts = readFacts(dxf, areas);
  return { facts, checks: drawingChecks(dxf, facts, files), previews: previews(dxf, facts) };
}

function readFacts(dxf: Dxf, areas: "stated" | "drawn" = "stated"): Facts {
  const model = dxf.entities.filter((e) => e.owner === dxf.modelSpace);
  const onLayer = (l: string) => model.filter((e) => e.layer === l);
  const layouts = dxf.layouts.map((l) => l.name).filter((n) => n && n !== "Model");

  // title block: the first one with a plan code, else the first one
  const blocks = dxf.entities.filter((e) => e.type === "INSERT" && str(e, 2) === "TB_ARCH_D" && e.owner !== dxf.modelSpace);
  const tb = blocks.find((b) => b.attribs?.PLAN_CODE?.text.trim()) ?? blocks[0];
  const title = Object.fromEntries(Object.entries(tb?.attribs ?? {}).map(([k, v]) => [k, v.text.trim()]));

  // rooms: A-AREA polylines with PLANLIB [zone id, zone type, area sf, level]
  const rooms: Room[] = [];
  const tags = model.filter((e) => e.type === "INSERT" && str(e, 2) === "ROOM_TAG");
  for (const e of onLayer("A-AREA").filter((x) => x.type === "LWPOLYLINE")) {
    const x = xdata(e, "PLANLIB");
    if (x.length < 3) continue;
    const { pts } = lwpoly(e);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const tag = tags.find((t) => inside([num(t, 10), num(t, 20)], pts));
    rooms.push({
      id: x[0], type: x[1], area_sf: areas === "drawn" ? Math.round((area(pts) / 144) * 100) / 100 : Number(x[2]), level: Number(x[3] ?? 1) || 1,
      name: tag?.attribs?.NAME?.text ? titleCase(tag.attribs.NAME.text) : zoneName(x[0]),
      w_ft: Math.round(((Math.max(...xs) - Math.min(...xs)) / 12) * 100) / 100,
      d_ft: Math.round(((Math.max(...ys) - Math.min(...ys)) / 12) * 100) / 100,
    });
  }
  // a room drawn as several outlines (an L-shape, a closet nook) is one room: merge them by zone id
  const merged = new Map<string, Room & { box: [number, number, number, number] }>();
  for (const r of rooms) {
    const pieces = onLayer("A-AREA").filter((e) => xdata(e, "PLANLIB")[0] === r.id).flatMap((e) => lwpoly(e).pts);
    const box: [number, number, number, number] = [Math.min(...pieces.map((p) => p[0])), Math.min(...pieces.map((p) => p[1])),
      Math.max(...pieces.map((p) => p[0])), Math.max(...pieces.map((p) => p[1]))];
    const had = merged.get(r.id);
    if (had) had.area_sf = Math.round((had.area_sf + r.area_sf) * 100) / 100;
    else merged.set(r.id, { ...r, box, w_ft: Math.round(((box[2] - box[0]) / 12) * 100) / 100, d_ft: Math.round(((box[3] - box[1]) / 12) * 100) / 100 });
  }
  rooms.splice(0, rooms.length, ...[...merged.values()].map((r) => ({
    id: r.id, name: r.name, type: r.type, level: r.level, w_ft: r.w_ft, d_ft: r.d_ft, area_sf: r.area_sf })));
  const level1 = onLayer("A-AREA").filter((e) => {
    const x = xdata(e, "PLANLIB");
    return x.length >= 3 && Number(x[3] ?? 1) === 1 && !["porch", "patio"].includes(x[0]) && x[1] !== "outdoor";
  }).flatMap((e) => lwpoly(e).pts);
  const fw = level1.length ? (Math.max(...level1.map((p) => p[0])) - Math.min(...level1.map((p) => p[0]))) / 12 : 0;
  const fd = level1.length ? (Math.max(...level1.map((p) => p[1])) - Math.min(...level1.map((p) => p[1]))) / 12 : 0;
  const garage = rooms.filter((r) => r.id.startsWith("garage"));

  // facades: elevation layouts "A2.n Elevation - Facade X", plus any FAC-X-ELEV layer with geometry
  const fromLayouts = layouts.map((n) => n.match(/Facade\s+([A-Z0-9]+)$/)?.[1]).filter(Boolean) as string[];
  const fromLayers = [...new Set(model.map((e) => e.layer.match(/^FAC-([A-Z0-9]+)-ELEV$/)?.[1]).filter(Boolean) as string[])];
  const labels = [...new Set([...fromLayouts, ...fromLayers])];
  const facades: Facade[] = labels.map((lb) => {
    const anno = onLayer(`FAC-${lb}-ANNO`);
    const texts = anno.filter((e) => e.type === "TEXT" || e.type === "MTEXT").map((e) => str(e, 1).trim());
    const at = texts.findIndex((t) => /^FRONT ELEVATION\b/i.test(t));
    const style = at >= 0 ? texts.slice(at + 1).find((t) => !/^SCALE|^MATERIALS$|^SEE SPEC$/i.test(t) && !MATERIAL.test(t)) : undefined;
    const keyed = anno.filter((e) => e.type === "MULTILEADER").map(mleaderTexts);
    const found = new Map<string, string>();
    for (const vals of keyed) for (let k = 0; k < vals.length; k++) if (MATERIAL.test(vals[k])) found.set(vals[k], titleCase(vals[k + 1] ?? ""));
    // the legend under the elevation (code, description) also names them when the keynotes are loose text
    const legend = texts.indexOf("MATERIALS");
    if (legend >= 0) for (let k = legend + 1; k < texts.length - 1; k++) {
      if (MATERIAL.test(texts[k]) && !found.has(texts[k])) found.set(texts[k], titleCase(texts[k + 1]));
    }
    return {
      label: lb, style: style ? sentence(style) : "", layout: layouts.find((n) => n.endsWith(`Facade ${lb}`)) ?? "",
      materials: [...found.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, description]) => ({ code, description })),
      keynoted: keyed.length > 0,
    };
  });
  const annoTexts = model.filter((e) => /^FAC-.*-ANNO$/.test(e.layer) && e.type === "TEXT").map((e) => str(e, 1).trim());
  const pitch = annoTexts.find((t) => /^\d+(\.\d+)?:12$/.test(t)) ?? null;
  const plate = annoTexts.map((t) => t.match(/^PLATE\s+(\d+)'/)?.[1]).find(Boolean);

  // options: OPT-* layers with geometry, labeled by their note, sized by their closed outlines
  const optLayers = [...new Set(model.map((e) => e.layer).filter((l) => l.startsWith("OPT-")))];
  const options = optLayers.map((layer) => {
    const note = onLayer(layer).find((e) => e.type === "TEXT" || e.type === "MTEXT");
    const sf = onLayer(layer).filter((e) => e.type === "LWPOLYLINE" && lwpoly(e).closed).reduce((s, e) => s + area(lwpoly(e).pts) / 144, 0);
    return { code: layer, layer, label: note ? titleCase(str(note, 1).replace(/^OPT:\s*/i, "")).replace(/'$/, "'") : titleCase(layer.slice(4).replace(/-/g, " ")), sf_delta: Math.round(sf) };
  });

  // the ground floor's openings left to right on the first elevation (what the rendering prompt keeps in order)
  const front: { kind: string; ft: number }[] = [];
  const first = labels[0] ? model.filter((e) => e.layer === `FAC-${labels[0]}-ELEV`).map(bounds).filter(Boolean) as number[][] : [];
  if (first.length) {
    const fx0 = Math.min(...first.map((b) => b[0])) - 30, fx1 = Math.max(...first.map((b) => b[2])) + 30;
    const openings = onLayer("A-ELEV-OPNG").map(bounds).filter((b): b is [number, number, number, number] => !!b && b[0] >= fx0 && b[2] <= fx1)
      .map(([x0, y0, x1, y1]) => ({ x0, w: (x1 - x0) / 12, bottom: y0 / 12, h: (y1 - y0) / 12 }))
      .filter((o) => o.h >= 1.5 && o.bottom < 8).sort((a, b) => a.x0 - b.x0);
    for (const o of openings) {
      const kind = o.w >= 7 ? "garage door" : o.bottom < 1.5 && o.h >= 6 ? "entry door" : "window";
      front.push({ kind, ft: Math.round(o.w * 10) / 10 });
    }
  }

  const layers = [...new Set(model.map((e) => e.layer))].sort();
  return {
    front,
    title,
    plan_code: title.PLAN_CODE ?? "", plan_name: title.PLAN_NAME ? titleCase(title.PLAN_NAME) : "",
    division: title.DIVISION?.match(/\(([A-Z]{2,5})\)/)?.[1] ?? title.DIVISION ?? "",
    collection: title.COLLECTION && title.COLLECTION !== "-" ? titleCase(title.COLLECTION) : "",
    revision: Number(String(title.REVISION ?? "").replace(/\D+/g, "")) || 1, swing: title.SWING || "L",
    stories: Math.max(1, ...rooms.map((r) => r.level)),
    beds: rooms.filter((r) => /^(ownbed|suitebed|bed\d+)$/.test(r.id)).length,
    baths_full: rooms.filter((r) => /^(ownbath|suitebath|bath\d+)$/.test(r.id)).length,
    baths_half: rooms.filter((r) => /^powder\d*$/.test(r.id)).length,
    garage_bays: garage.length ? garage.reduce((s, r) => s + Math.max(1, Math.round(r.w_ft / 10)), 0) : null,
    heated_sf: Math.round(rooms.filter((r) => HEATED.has(r.type)).reduce((s, r) => s + r.area_sf, 0)),
    footprint_w_ft: Math.round(fw * 100) / 100, footprint_d_ft: Math.round(fd * 100) / 100,
    min_lot_width_ft: fw ? Math.ceil((fw + 8) / 5) * 5 : 0,   // 4-foot side setbacks, rounded up to 5 feet
    roof_pitch: pitch, plate_height_ft: plate ? Number(plate) : null,
    rooms, facades, options, layouts, layers,
    nonstandard: layers.filter((l) => !standardLayer(l)), insunits: Number(dxf.header.$INSUNITS ?? 0),
  };
}

/** The drawing and standard checks of the library audit, against this DXF. */
function drawingChecks(dxf: Dxf, f: Facts, files: { sheets: boolean }): Check[] {
  const model = dxf.entities.filter((e) => e.owner === dxf.modelSpace);
  const out: Check[] = [];
  out.push(check("DRW-DXF", "drawings", "Drawing file (DWG/DXF)", 5, 1, null));
  const plans = f.layouts.filter((n) => n.startsWith("A1."));
  out.push(check("DRW-PLANS", "drawings", "Floor plan for every level", 10, plans.length / f.stories, `${plans.length} of ${f.stories} floor plan sheets`));
  const have = f.facades.filter((x) => x.layout && model.some((e) => e.layer === `FAC-${x.label}-ELEV`)).map((x) => x.label);
  const missing = f.facades.map((x) => x.label).filter((l) => !have.includes(l));
  out.push(check("DRW-ELEVS", "drawings", "Front elevation for every facade", 10, f.facades.length ? have.length / f.facades.length : 0,
    f.facades.length ? `No elevation for facade ${missing.join(", ")}` : "No elevations"));
  out.push(check("DRW-SHEETS", "drawings", "Sheet set PDF", 5, files.sheets ? 1 : 0, "No sheet set PDF"));
  const units = f.insunits === 1 ? "" : `drawing units are not inches (INSUNITS ${f.insunits}); `;
  out.push(check("STD-LAYERS", "standard", "Layers follow the standard", 6, f.nonstandard.length || units ? 0 : 1,
    `${units}${f.nonstandard.length ? `Nonstandard layers: ${f.nonstandard.slice(0, 6).join(", ")}` : ""}`.trim()));
  const tbs = dxf.entities.filter((e) => e.type === "INSERT" && str(e, 2) === "TB_ARCH_D" && e.owner !== dxf.modelSpace);
  const filled = tbs.filter((t) => TB_TAGS.every((tag) => t.attribs?.[tag]?.text.trim()));
  const blank = [...new Set(tbs.flatMap((t) => TB_TAGS.filter((tag) => !t.attribs?.[tag]?.text.trim())))].sort();
  out.push(check("STD-TITLE", "standard", "Title block attributes filled", 5, tbs.length ? filled.length / tbs.length : 0,
    tbs.length ? `Blank title block fields: ${blank.join(", ")}` : "No title block (TB_ARCH_D)"));
  // room tags on at least three quarters of the rooms over 40 sf, and every zone's stated area matching its outline
  const tags = model.filter((e) => e.type === "INSERT" && str(e, 2) === "ROOM_TAG").length;
  const big = f.rooms.filter((r) => r.area_sf >= 40).length;
  const zones = model.filter((e) => e.layer === "A-AREA" && e.type === "LWPOLYLINE" && xdata(e, "PLANLIB").length >= 3);
  const off = zones.filter((e) => {
    const stated = Number(xdata(e, "PLANLIB")[2]), drawn = area(lwpoly(e).pts) / 144;
    return Math.abs(stated - drawn) > Math.max(1, 0.01 * drawn);
  }).length;
  const detail = [tags < 0.75 * big ? `${tags} room tags for ${big} rooms` : "", !zones.length ? "no room areas (A-AREA with PLANLIB data)" : "",
    off ? `${off} room areas don't match their outline` : ""].filter(Boolean).join("; ");
  out.push(check("STD-ROOMS", "standard", "Room tags and areas match heated area", 6,
    0.5 * Math.min(1, tags / Math.max(1, 0.75 * big)) + (zones.length && !off ? 0.5 : 0), detail));
  const keyed = f.facades.filter((x) => have.includes(x.label) && x.keynoted).map((x) => x.label);
  out.push(check("STD-KEYNOTES", "standard", "Materials keynoted", 5, have.length ? keyed.length / have.length : 0,
    have.length ? `Material notes are loose text on facade ${have.filter((l) => !keyed.includes(l)).join(", ")}` : "No elevations to check"));
  const sheets = dxf.layouts.filter((l) => l.name !== "Model");
  const ctb = sheets.filter((l) => l.plotStyle.toLowerCase() === "plat-mono.ctb").length;
  out.push(check("STD-CTB", "standard", "Plot style table (PLAT-MONO.ctb)", 3, sheets.length ? ctb / sheets.length : 0,
    "Layouts don't plot with PLAT-MONO.ctb"));
  out.push(check("REND-FACADES", "renderings", "Approved rendering for every facade", 15, 0, `0 of ${f.facades.length} facades rendered`));
  out.push(check("COST-TAKEOFF", "cost", "Quantity takeoff and price range", 10, 0, "No quantity takeoff"));
  return out;
}

// ---------------------------------------------------------------- the floor plan compared with the library
const ratio = (a: number, b: number) => (a === b ? 1 : Math.max(a, b) > 0 ? Math.min(a, b) / Math.max(a, b) : 0);

export function compare(f: Facts, library: Template[]): Similar[] {
  const mine = new Map<string, number>();
  for (const r of f.rooms) mine.set(r.id, (mine.get(r.id) ?? 0) + r.area_sf);
  const myMaterials = new Set(f.facades.flatMap((x) => x.materials.map((m) => m.code)));
  return library.filter((t) => t.status !== "retired" && (t.rooms?.length ?? 0) > 0).map((t) => {
    const parts = {
      footprint: ratio(f.footprint_w_ft, Number(t.footprint_ft?.w ?? 0)) * ratio(f.footprint_d_ft, Number(t.footprint_ft?.d ?? 0)),
      area: Math.max(0, 1 - Math.abs(f.heated_sf - t.heated_sf) / (0.25 * Math.max(f.heated_sf, t.heated_sf))),
      program: [f.beds === t.beds, f.baths_full === t.baths_full, f.baths_half === t.baths_half,
        f.stories === Number(t.stories), (f.garage_bays ?? 0) === (t.garage_bays ?? 0)].filter(Boolean).length / 5,
      rooms: 0, plan: 0, materials: 0,
    };
    const theirs = new Map<string, number>();
    for (const r of t.rooms ?? []) theirs.set(r.id, (theirs.get(r.id) ?? 0) + Number(r.area_sf));
    const ids = new Set([...mine.keys(), ...theirs.keys()]);
    let lo = 0, hi = 0;
    for (const id of ids) { lo += Math.min(mine.get(id) ?? 0, theirs.get(id) ?? 0); hi += Math.max(mine.get(id) ?? 0, theirs.get(id) ?? 0); }
    parts.rooms = hi ? lo / hi : 0;
    parts.plan = Object.entries(PLAN_WEIGHTS).reduce((s, [k, w]) => s + w * parts[k as keyof typeof PLAN_WEIGHTS], 0);
    const theirMaterials = new Set(t.facades.flatMap((x) => x.materials.map((m) => m.code)));
    const union = new Set([...myMaterials, ...theirMaterials]);
    parts.materials = union.size ? [...myMaterials].filter((m) => theirMaterials.has(m)).length / union.size : 0;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const rounded = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, r3(v)])) as Similar["parts"];
    // the exterior is compared by materials only until the facades are rendered
    return { code: t.plan_code, name: t.plan_name, division: t.division.code, score: r3(0.7 * parts.plan + 0.3 * parts.materials), parts: rounded };
  }).sort((a, b) => b.parts.plan - a.parts.plan).slice(0, 5);
}

// ---------------------------------------------------------------- previews (SVG, y up, drawing units)
type Box = [number, number, number, number];
const grow = (b: Box, m: number): Box => [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
const union = (bs: (Box | null)[]): Box | null => {
  const v = bs.filter(Boolean) as Box[];
  return v.length ? [Math.min(...v.map((b) => b[0])), Math.min(...v.map((b) => b[1])), Math.max(...v.map((b) => b[2])), Math.max(...v.map((b) => b[3]))] : null;
};
const within = (b: Box | null, r: Box) => !!b && b[0] >= r[0] && b[1] >= r[1] && b[2] <= r[2] && b[3] <= r[3];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n2 = (v: number) => Math.round(v * 10) / 10;

// Geometry worth drawing in a preview: everything in the region but room outlines, annotation and dimensions, so a
// drawing on old layer names still shows its walls and elevations.
const GEOMETRY = new Set(["LINE", "LWPOLYLINE", "ARC", "CIRCLE", "ELLIPSE", "HATCH"]);
const drawn = (e: Ent) => GEOMETRY.has(e.type) && e.layer !== "A-AREA" && !/ANNO|DIM|TEXT|ROOM NAME|TTLB|VPRT|DEFPOINTS/i.test(e.layer);

function previews(dxf: Dxf, f: Facts): Drawing["previews"] {
  const model = dxf.entities.filter((e) => e.owner === dxf.modelSpace);
  const out: Drawing["previews"] = [];
  for (const lv of [...new Set(f.rooms.map((r) => r.level))].sort()) {
    const zones = model.filter((e) => e.layer === "A-AREA" && Number(xdata(e, "PLANLIB")[3] ?? 1) === lv);
    const box = union(zones.map(bounds));
    if (!box) continue;
    const region = grow(box, 60);
    const ents = model.filter((e) => drawn(e) && within(bounds(e), region));
    const labels = model.filter((e) => e.type === "INSERT" && str(e, 2) === "ROOM_TAG" && within(bounds(e), region))
      .map((e) => ({ at: [num(e, 10), num(e, 20)] as Pt, text: e.attribs?.NAME?.text ?? "" })).filter((l) => l.text);
    out.push({ kind: "plan", key: `L${lv}`, title: f.stories > 1 ? (lv === 1 ? "First floor" : `Floor ${lv}`) : "Floor plan", svg: svg(ents, region, labels) });
  }
  for (const fac of f.facades) {
    const own = model.filter((e) => e.layer === `FAC-${fac.label}-ELEV` || e.layer === `FAC-${fac.label}-MATL`);
    const box = union(own.map(bounds));
    if (!box) continue;
    const region = grow(box, 30);
    const ents = model.filter((e) => drawn(e) && (own.includes(e) || within(bounds(e), grow(region, 1)))
      && !/^FAC-/.test(e.layer.replace(`FAC-${fac.label}-`, "")));
    out.push({ kind: "elevation", key: fac.label, title: `Facade ${fac.label}${fac.style ? `, ${fac.style}` : ""}`, svg: svg(ents, region, []) });
  }
  return out;
}

function svg(ents: Ent[], [x0, y0, x1, y1]: Box, labels: { at: Pt; text: string }[]): string {
  const w = x1 - x0, h = y1 - y0;
  const width = 1600, height = Math.max(1, Math.round((width * h) / w));
  const flip = (y: number) => n2(y0 + y1 - y);
  const pts = (p: Pt[]) => p.map(([x, y]) => `${n2(x)},${flip(y)}`).join(" ");
  const fills: string[] = [];
  const parts: string[] = [];
  for (const e of ents) {
    const heavy = /WALL$|WALLS|ELEV-OTLN|ELEV-GRND|^A-ROOF$|^ROOF$/.test(e.layer);
    const stroke = `stroke="#000" stroke-width="${heavy ? 2 : 1}" vector-effect="non-scaling-stroke" fill="none"`;
    if (e.type === "LINE") {
      parts.push(`<line x1="${n2(num(e, 10))}" y1="${flip(num(e, 20))}" x2="${n2(num(e, 11))}" y2="${flip(num(e, 21))}" ${stroke}/>`);
    } else if (e.type === "LWPOLYLINE") {
      const p = lwpoly(e);
      parts.push(`<${p.closed ? "polygon" : "polyline"} points="${pts(p.pts)}" ${stroke}/>`);
    } else if (e.type === "CIRCLE") {
      parts.push(`<circle cx="${n2(num(e, 10))}" cy="${flip(num(e, 20))}" r="${n2(num(e, 40))}" ${stroke}/>`);
    } else if (e.type === "ARC") {
      const cx = num(e, 10), cy = num(e, 20), r = num(e, 40);
      const a0 = (num(e, 50) * Math.PI) / 180, a1 = (num(e, 51) * Math.PI) / 180;
      let sweep = a1 - a0;
      if (sweep <= 0) sweep += 2 * Math.PI;
      const p0: Pt = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], p1: Pt = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
      parts.push(`<path d="M${n2(p0[0])} ${flip(p0[1])} A${n2(r)} ${n2(r)} 0 ${sweep > Math.PI ? 1 : 0} 0 ${n2(p1[0])} ${flip(p1[1])}" ${stroke}/>`);
    } else if (e.type === "ELLIPSE") {
      const cx = num(e, 10), cy = num(e, 20), mx = num(e, 11), my = num(e, 21), ratioE = num(e, 40);
      const rx = Math.hypot(mx, my), rot = (-Math.atan2(my, mx) * 180) / Math.PI;
      parts.push(`<ellipse cx="${n2(cx)}" cy="${flip(cy)}" rx="${n2(rx)}" ry="${n2(rx * ratioE)}" transform="rotate(${n2(rot)} ${n2(cx)} ${flip(cy)})" ${stroke}/>`);
    } else if (e.type === "HATCH") {
      const hp = hatchPaths(e);
      const fill = hp.solid ? "#b6b6b6" : e.layer.endsWith("-MATL") ? "#e6e6e6" : "#f1f1f1";
      const d = hp.paths.map((p) => `M${p.pts.map(([x, y]) => `${n2(x)} ${flip(y)}`).join(" L")} Z`).join(" ");
      if (d) fills.push(`<path d="${d}" fill="${fill}" fill-rule="evenodd" stroke="none"/>`);
    }
  }
  const fontSize = Math.max(8, Math.min(w, h) / 48);
  for (const l of labels) {
    parts.push(`<text x="${n2(l.at[0])}" y="${flip(l.at[1])}" font-family="Arial, sans-serif" font-size="${n2(fontSize)}" text-anchor="middle" fill="#5a5a5a">${esc(l.text)}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n2(x0)} ${n2(y0)} ${n2(w)} ${n2(h)}" width="${width}" height="${height}">`
    + `<rect x="${n2(x0)}" y="${n2(y0)}" width="${n2(w)}" height="${n2(h)}" fill="#fff"/>${fills.join("")}${parts.join("")}</svg>`;
}
