// A small reader for ASCII DXF (R2000 and later): header variables, text styles, layouts and the entities of model
// space and every layout, with block attributes, polyline vertices, Plat's XDATA, hatch boundaries and multileader
// block attribute values. It reads what Plat's drawing standard puts in a plan; it is not a general CAD kernel.
import "server-only";

export type Pt = [number, number];
export type Path = { pts: Pt[]; closed: boolean };
export type Ent = {
  type: string; handle: string; owner: string; layer: string;
  codes: [number, string][];                 // every group of the entity, in order (XDATA included)
  attribs?: Record<string, { text: string; at: Pt; height: number }>; // INSERT: ATTRIBs that follow it, by tag
};
export type Dxf = {
  header: Record<string, string>;
  styles: string[];
  layouts: { name: string; block: string; plotStyle: string }[];   // block = block record handle
  modelSpace: string;                                               // block record handle of *Model_Space
  entities: Ent[];                                                  // model space, layouts and blocks
};

export function parseDxf(text: string): Dxf {
  const lines = text.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isFinite(code)) throw new Error(`Not a DXF text file (line ${i + 1}).`);
    pairs.push([code, lines[i + 1].replace(/\s+$/, "")]);
  }
  if (!pairs.some(([c, v]) => c === 0 && v === "SECTION")) throw new Error("Not a DXF text file (no sections). Save it as an ASCII DXF.");

  const header: Record<string, string> = {};
  const styles: string[] = [];
  const records = new Map<string, string>();     // block record handle -> name
  const layoutObjs: { name: string; block: string; plotStyle: string }[] = [];
  const entities: Ent[] = [];
  let section = "";
  let i = 0;
  const next = () => {                          // the groups of one record, up to the next 0 group
    const start = i;
    i++;
    while (i < pairs.length && pairs[i][0] !== 0) i++;
    return pairs.slice(start, i);
  };
  let lastInsert: Ent | null = null;
  while (i < pairs.length) {
    const [c, v] = pairs[i];
    if (c === 0 && v === "SECTION") { section = pairs[i + 1]?.[1] ?? ""; i += 2; continue; }
    if (c === 0 && v === "ENDSEC") { section = ""; i++; continue; }
    if (c === 0 && v === "EOF") break;
    if (section === "HEADER") {
      if (c === 9) { header[v] = pairs[i + 1]?.[1] ?? ""; i += 2; } else i++;
      continue;
    }
    if (c !== 0) { i++; continue; }
    const rec = next();
    const type = rec[0][1];
    const get = (code: number) => rec.find(([k]) => k === code)?.[1] ?? "";
    if (section === "TABLES") {
      if (type === "STYLE") styles.push(get(2));
      if (type === "BLOCK_RECORD") records.set(get(5), get(2));
      continue;
    }
    if (section === "OBJECTS") {
      if (type === "LAYOUT") {
        const at = rec.findIndex(([k, val]) => k === 100 && val === "AcDbLayout");
        const tail = at >= 0 ? rec.slice(at) : rec;
        layoutObjs.push({
          name: tail.find(([k]) => k === 1)?.[1] ?? "",
          block: tail.find(([k]) => k === 330)?.[1] ?? "",
          plotStyle: rec.slice(0, at >= 0 ? at : rec.length).find(([k]) => k === 7)?.[1] ?? "",
        });
      }
      continue;
    }
    if (section !== "ENTITIES" && section !== "BLOCKS") continue;
    if (type === "BLOCK" || type === "ENDBLK") continue;
    if (type === "ATTRIB" && lastInsert) {
      const tag = get(2);
      lastInsert.attribs![tag] = { text: get(1), at: [Number(get(10)), Number(get(20))], height: Number(get(40)) || 0 };
      continue;
    }
    if (type === "SEQEND") { lastInsert = null; continue; }
    const ent: Ent = { type, handle: get(5), owner: get(330), layer: get(8) || "0", codes: rec.slice(1) };
    if (type === "INSERT") { ent.attribs = {}; lastInsert = ent; } else lastInsert = null;
    entities.push(ent);
  }
  const modelSpace = [...records.entries()].find(([, n]) => n.toLowerCase() === "*model_space")?.[0] ?? "";
  return { header, styles, layouts: layoutObjs, modelSpace, entities };
}

// ---------------------------------------------------------------- reading entities
export const num = (e: Ent, code: number, nth = 0) => {
  let k = 0;
  for (const [c, v] of e.codes) if (c === code && k++ === nth) return Number(v);
  return NaN;
};
export const str = (e: Ent, code: number) => e.codes.find(([c]) => c === code)?.[1] ?? "";

/** XDATA values of one application, in order (after its 1001 group, up to the next 1001). */
export function xdata(e: Ent, app: string): string[] {
  const at = e.codes.findIndex(([c, v]) => c === 1001 && v === app);
  if (at < 0) return [];
  const out: string[] = [];
  for (const [c, v] of e.codes.slice(at + 1)) {
    if (c === 1001) break;
    if (c >= 1000) out.push(v);
  }
  return out;
}

/** LWPOLYLINE vertices (bulges flattened to a few segments) and closed flag. */
export function lwpoly(e: Ent): Path {
  const pts: Pt[] = [];
  const bulges: number[] = [];
  let x: number | null = null;
  for (const [c, v] of e.codes) {
    if (c >= 1000) break;
    if (c === 10) x = Number(v);
    else if (c === 20 && x !== null) { pts.push([x, Number(v)]); bulges.push(0); x = null; }
    else if (c === 42 && bulges.length) bulges[bulges.length - 1] = Number(v);
  }
  const closed = (num(e, 70) & 1) === 1;
  return { pts: flattenBulges(pts, bulges, closed), closed };
}

function flattenBulges(pts: Pt[], bulges: number[], closed: boolean): Pt[] {
  if (!bulges.some((b) => b)) return pts;
  const out: Pt[] = [];
  const n = pts.length;
  for (let k = 0; k < n; k++) {
    const a = pts[k], b = pts[(k + 1) % n];
    out.push(a);
    if (bulges[k] && (closed || k < n - 1)) {
      // signed included angle; positive bulge = counterclockwise, the center lies left of a -> b
      const theta = 4 * Math.atan(bulges[k]);
      const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!chord) continue;
      const radius = Math.abs(chord / (2 * Math.sin(theta / 2)));
      const d = chord / 2 / Math.tan(theta / 2);
      const nx = -(b[1] - a[1]) / chord, ny = (b[0] - a[0]) / chord;
      const cx = (a[0] + b[0]) / 2 + nx * d, cy = (a[1] + b[1]) / 2 + ny * d;
      const a0 = Math.atan2(a[1] - cy, a[0] - cx);
      for (let s = 1; s < 8; s++) {
        const t = a0 + (theta * s) / 8;
        out.push([cx + radius * Math.cos(t), cy + radius * Math.sin(t)]);
      }
    }
  }
  return out;
}

/** HATCH boundary paths (polyline and line/arc edge paths), and whether it is a solid fill. */
export function hatchPaths(e: Ent): { solid: boolean; paths: Path[] } {
  const solid = num(e, 70) === 1;
  const c = e.codes;
  const paths: Path[] = [];
  let k = c.findIndex(([code]) => code === 91);
  if (k < 0) return { solid, paths };
  const count = Number(c[k][1]);
  k++;
  const take = (code: number) => {
    while (k < c.length && c[k][0] !== code) k++;
    return k < c.length ? Number(c[k++][1]) : NaN;
  };
  for (let p = 0; p < count && k < c.length; p++) {
    const flags = take(92);
    if (flags & 2) {
      const hasBulge = take(72);
      take(73);
      const nv = take(93);
      const pts: Pt[] = [];
      for (let v = 0; v < nv; v++) {
        const x = take(10), y = take(20);
        pts.push([x, y]);
        if (hasBulge) { if (c[k]?.[0] === 42) k++; }
      }
      paths.push({ pts, closed: true });
    } else {
      const ne = take(93);
      const pts: Pt[] = [];
      for (let ed = 0; ed < ne; ed++) {
        const kind = take(72);
        if (kind === 1) {
          const x0 = take(10), y0 = take(20), x1 = take(11), y1 = take(21);
          if (!pts.length) pts.push([x0, y0]);
          pts.push([x1, y1]);
        } else if (kind === 2) {
          const cx = take(10), cy = take(20), r = take(40), s = take(50), en = take(51), ccw = take(73);
          const a0 = (s * Math.PI) / 180, a1 = (en * Math.PI) / 180;
          let sweep = a1 - a0;
          if (sweep <= 0) sweep += 2 * Math.PI;
          for (let q = 0; q <= 8; q++) {
            const t = ccw ? a0 + (sweep * q) / 8 : -(a0 + (sweep * q) / 8);
            pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
          }
        } else break;               // ellipse and spline edges: not used by the standard
      }
      if (pts.length > 2) paths.push({ pts, closed: true });
    }
    // skip the source boundary object references of this path
    const refs = c[k]?.[0] === 97 ? Number(c[k++][1]) : 0;
    for (let r = 0; r < refs; r++) if (c[k]?.[0] === 330) k++;
  }
  return { solid, paths };
}

/** Strings of a MULTILEADER's block attributes (code 302 values after the leader data), e.g. ["SID-01", "FIBER ..."]. */
export const mleaderTexts = (e: Ent) => e.codes.filter(([c, v]) => c === 302 && !v.endsWith("{")).map(([, v]) => v);

/** Bounding box of an entity's points (lines, polylines, circles, arcs, text and inserts by their insertion point). */
export function bounds(e: Ent): [number, number, number, number] | null {
  const xs: number[] = [], ys: number[] = [];
  const add = (x: number, y: number) => { if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); } };
  if (e.type === "LWPOLYLINE") lwpoly(e).pts.forEach(([x, y]) => add(x, y));
  else if (e.type === "HATCH") hatchPaths(e).paths.forEach((p) => p.pts.forEach(([x, y]) => add(x, y)));
  else if (e.type === "CIRCLE" || e.type === "ARC") {
    const r = num(e, 40);
    add(num(e, 10) - r, num(e, 20) - r); add(num(e, 10) + r, num(e, 20) + r);
  } else {
    add(num(e, 10), num(e, 20));
    if (e.type === "LINE") add(num(e, 11), num(e, 21));
  }
  if (!xs.length) return null;
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
