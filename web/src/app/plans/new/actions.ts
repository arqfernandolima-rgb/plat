"use server";

import { updateTag } from "next/cache";
import { headers } from "next/headers";
import { convertDrawings } from "@/lib/aps/convert";
import { dxfFromDwg, isDwg } from "@/lib/aps/dwg";
import { publishLibrary } from "@/lib/aps/library";
import { serviceRpc } from "@/lib/aps/onboard";
import { accessToken, readSession } from "@/lib/aps/session";
import { DATA_TAG, getLibrary } from "@/lib/library";
import { type Facts, compare, readDrawing } from "@/lib/plan-intake";
import { type Check, type Meta, type Similar, band, metaChecks, route, total } from "@/lib/plan-score";

const MAX = 3_000_000;   // per file; the whole request stays under Vercel's 4.5 MB body limit

export type Preview = { kind: "elevation" | "plan"; key: string; title: string; svg: string };
export type Analysis =
  | { ok: true; file: { name: string; bytes: number }; sheets: { name: string; bytes: number } | null; facts: Facts;
      checks: Check[]; previews: Preview[]; similar: Similar[]; codeTaken: string | null }
  | { ok: false; message: string };
export type PlanForm = {
  plan_code: string; plan_name: string; division: string; collection: string; archetype: string; product_type: string;
  min_lot_width_ft: string; source: string; descriptions: Record<string, string>;
};
export type Added = { ok: boolean; message: string; code?: string; route?: "library" | "review"; score?: number; reasons?: string[] };

const fail = (message: string) => ({ ok: false as const, message });

async function readFiles(form: FormData) {
  const dxf = form.get("dxf"), pdf = form.get("pdf");
  if (!(dxf instanceof File) || !dxf.size) throw new Error("Pick a DWG or DXF file.");
  if (!/\.(dxf|dwg)$/i.test(dxf.name)) throw new Error("The drawing has to be a DWG or a DXF.");
  if (dxf.size > MAX) throw new Error("That drawing is over 3 MB. Purge it and save again, or leave the sheets PDF out.");
  const sheets = pdf instanceof File && pdf.size ? pdf : null;
  if (sheets && !/\.pdf$/i.test(sheets.name)) throw new Error("The sheet set has to be a PDF.");
  if (sheets && sheets.size > MAX) throw new Error("That PDF is over 3 MB.");
  return { dxf, sheets };
}

/** The drawing as DXF text: a DXF as is, a DWG saved out as DXF by cloud AutoCAD (about ten seconds). */
async function dxfText(file: File): Promise<{ text: string; name: string }> {
  if (!isDwg(file.name)) return { text: await file.text(), name: file.name };
  return { text: await dxfFromDwg(Buffer.from(await file.arrayBuffer()), file.name), name: file.name.replace(/\.dwg$/i, ".dxf") };
}

/** Reads the drawing, checks it against the standard and compares it with the library. Saves nothing. */
export async function analyzePlan(form: FormData): Promise<Analysis> {
  try {
    const { dxf, sheets } = await readFiles(form);
    const drawing = readDrawing((await dxfText(dxf)).text, { sheets: !!sheets });
    const { templates } = await getLibrary();
    const taken = templates.find((t) => t.plan_code === drawing.facts.plan_code && t.status !== "retired");
    return {
      ok: true, file: { name: dxf.name, bytes: dxf.size }, sheets: sheets ? { name: sheets.name, bytes: sheets.size } : null,
      facts: drawing.facts, checks: drawing.checks, previews: drawing.previews, similar: compare(drawing.facts, templates),
      codeTaken: taken ? `${taken.plan_name} (${taken.division.name})` : null,
    };
  } catch (e) {
    return fail((e as Error).message);
  }
}

function db() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Adding plans needs the Supabase secret key on the server.");
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { url, auth };
}

async function store(path: string, body: Blob | Buffer, type: string) {
  const d = db();
  const res = await fetch(`${d.url}/storage/v1/object/renderings/${path}`, {
    method: "POST", headers: { ...d.auth, "Content-Type": type, "x-upsert": "true" }, body: body as BodyInit, cache: "no-store",
  });
  if (!res.ok) throw new Error(`Storing ${path} failed: ${(await res.text()).slice(0, 160)}`);
  return `${d.url}/storage/v1/object/public/renderings/${path}`;
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_");

/** Stores the plan: files and preview images in storage, the plan and its checks in the database. */
export async function addPlan(form: FormData): Promise<Added> {
  const session = await readSession();
  if (!session) return fail("Sign in with Autodesk first, so the plan records who added it.");
  try {
    const { dxf, sheets } = await readFiles(form);
    const f = JSON.parse(String(form.get("form") ?? "{}")) as PlanForm;
    const code = f.plan_code.trim(), name = f.plan_name.trim();
    if (!/^[A-Za-z0-9-]{2,12}$/.test(code)) return fail("The plan code is 2 to 12 letters, digits or dashes.");
    if (name.length < 2) return fail("Give the plan a name.");
    const read = await dxfText(dxf);
    const drawing = readDrawing(read.text, { sheets: !!sheets });
    const facts = drawing.facts;
    if (!facts.rooms.length) return fail("The drawing has no rooms on A-AREA, so Plat can't read its program. Check it against the drawing standard.");
    const { templates } = await getLibrary();
    const divisions = new Set(templates.map((t) => t.division.code));
    if (!divisions.has(f.division)) return fail("Pick the division.");
    const taken = templates.find((t) => t.plan_code === code && t.status !== "retired");
    if (taken) return fail(`Plan code ${code} is already ${taken.plan_name} in ${taken.division.name}. Give this plan its own code.`);

    const meta: Meta = {
      plan_code: code, plan_name: name, division: f.division, collection: f.collection.trim(), archetype: f.archetype,
      product_type: f.product_type || "single_family", stories: facts.stories, beds: facts.beds, baths_full: facts.baths_full,
      garage_bays: facts.garage_bays, heated_sf: facts.heated_sf, min_lot_width_ft: Number(f.min_lot_width_ft) || null,
      source: f.source, swings: ["L", "R"], optionLayersRecorded: true,
    };
    const checks = [...drawing.checks, ...metaChecks(meta)];
    const similar = compare(facts, templates);
    const routed = route(checks, similar);
    const score = total(checks);

    // files and preview images (rasterized in the browser) go to storage under uploads/<code>/
    const base = `uploads/${safe(code)}`;
    const files: { label: string; kind: string; href: string; bytes: number }[] = [];
    // a DWG is kept as the DXF AutoCAD saved from it; publishing puts it in Forma and cloud AutoCAD saves it as DWG again
    const drawingFile = isDwg(dxf.name) ? Buffer.from(read.text) : dxf;
    files.push({ label: "Drawing (DXF)", kind: "dxf", href: await store(`${base}/${safe(read.name)}`, drawingFile, "application/dxf"),
      bytes: isDwg(dxf.name) ? Buffer.byteLength(read.text) : dxf.size });
    if (sheets) files.push({ label: "Sheets (PDF)", kind: "pdf", href: await store(`${base}/${safe(sheets.name)}`, sheets, "application/pdf"), bytes: sheets.size });
    const elevations: Record<string, { src: string; w: number; h: number }> = {};
    const plans: { level: number; label: string; src: string; w: number; h: number }[] = [];
    for (const p of drawing.previews) {
      const img = form.get(`img-${p.kind}-${p.key}`);
      const size = String(form.get(`size-${p.kind}-${p.key}`) ?? "").split("x").map(Number);
      if (!(img instanceof File) || !img.size || img.size > 1_500_000) continue;
      const src = await store(`${base}/${p.kind === "elevation" ? `elev-${safe(p.key)}` : `plan-${p.key.slice(1)}`}.png`, img, "image/png");
      const w = size[0] || 1600, h = size[1] || 800;
      if (p.kind === "elevation") elevations[p.key] = { src, w, h };
      else plans.push({ level: Number(p.key.slice(1)), label: p.title, src, w, h });
    }

    const r = await serviceRpc<{ id: string; code: string; route: "library" | "review" }>("plan_add", {
      division: f.division, collection: meta.collection, plan_code: code, plan_name: name, revision: facts.revision,
      archetype: f.archetype, product_type: meta.product_type, stories: facts.stories, beds: facts.beds,
      baths_full: facts.baths_full, baths_half: facts.baths_half, garage_bays: facts.garage_bays, heated_sf: facts.heated_sf,
      footprint_w_ft: facts.footprint_w_ft, footprint_d_ft: facts.footprint_d_ft, min_lot_width_ft: meta.min_lot_width_ft,
      plate_height_ft: facts.plate_height_ft, roof_pitch: facts.roof_pitch, swings: meta.swings,
      public_reference: f.source.trim() ? { source: f.source.trim() } : null,
      assets: { elevations, plans, files, front: facts.front },
      intake: { by: session.user ?? "Autodesk user", file: dxf.name, sheets: sheets?.name ?? null, at: new Date().toISOString() },
      search_text: [name, code, meta.collection, ...facts.facades.flatMap((x) => [x.style, ...x.materials.map((m) => m.description)]),
        ...facts.rooms.map((x) => x.name)].filter(Boolean).join(" "),
      rooms: facts.rooms,
      facades: facts.facades.map((x) => ({ label: x.label, style: x.style, layout: x.layout, description: f.descriptions?.[x.label] ?? "",
        materials: x.materials.map((m) => m.code) })),
      options: facts.options, checks, findings: routed.findings, similar, score,
      tasks: [
        { code: "REND-FACADES", label: `Render the ${facts.facades.length} facades from their elevations` },
        { code: "COST-TAKEOFF", label: "Measure the quantity takeoff and price it" },
      ],
    });
    updateTag(DATA_TAG);
    console.log(`[plat-intake] ${JSON.stringify({ code, file: dxf.name, score, band: band(score), route: r.route, by: session.user })}`);
    return { ok: true, message: r.route === "library" ? "Added to the library." : "Added; waiting in Needs review.", code, route: r.route, score, reasons: routed.reasons };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Publishes the added plan into Plat - Plan Library in Forma (its folder, drawing, sheets, attributes). */
export async function publishAdded(code: string): Promise<{ ok: boolean; message: string; url?: string | null }> {
  if (!/^[A-Za-z0-9-]{2,12}$/.test(code)) return fail("No such plan.");
  try {
    const d = db();
    const where = await fetch(`${d.url}/rest/v1/acc_files?select=hub_id,project_id&role=eq.plan_dwg&template_id=not.is.null&limit=1`,
      { headers: d.auth, cache: "no-store" }).then((x) => x.json()) as { hub_id: string; project_id: string }[];
    if (!where[0]) return fail("The plan library isn't published to Forma yet (Forma setup, step 7).");
    const h = await headers();
    const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
    const token = await accessToken();
    const r = await publishLibrary(token, where[0].hub_id, where[0].project_id, origin, false, code);
    if (!r.ok) return fail(r.error ?? "Forma said no.");
    // then cloud AutoCAD saves the drawing as a real DWG (a new version of the same file)
    const conv = await convertDrawings(token, { dryRun: false, plan: code, budgetMs: 100_000 }).catch(() => null);
    const cs = conv?.summary as { converted?: number; failed?: number } | undefined;
    const dwg = cs?.converted ? " The drawing is saved as DWG." : cs?.failed ? " The drawing stays DXF for now (Forma setup, step 8 converts it)." : "";
    updateTag(DATA_TAG);
    const s = r.summary as { files?: { uploaded?: number; failed?: number } } | undefined;
    const folder = await fetch(`${d.url}/rest/v1/v_forma?select=folder&plan_code=eq.${encodeURIComponent(code)}`, { headers: d.auth, cache: "no-store" })
      .then((x) => x.json()).catch(() => []) as { folder: { url: string } | null }[];
    return { ok: !s?.files?.failed, message: `${s?.files?.uploaded ?? 0} files published with their attributes${s?.files?.failed ? `, ${s.files.failed} failed` : ""}.${dwg}`,
      url: folder[0]?.folder?.url ?? null };
  } catch (e) {
    return fail((e as Error).message);
  }
}
