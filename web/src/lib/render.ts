// AI renderings (server only). The facade's elevation drawing decides the house; a style reference from the
// builder's public listing images decides camera, light, landscaping and realism. Gemini draws it, a second Gemini
// pass checks it against the drawing (one redo when it fails), and the image goes to the public `renderings`
// bucket with a row in `renderings` waiting for a person to approve it.
import { headers } from "next/headers";
import refs from "@/data/rendering_refs.json";
import { absolute, assetsFor, getLibrary, type Template } from "@/lib/library";

export const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
const CHECK_MODEL = process.env.GEMINI_CHECK_MODEL || IMAGE_MODEL;
const IMAGE_SIZE = process.env.GEMINI_IMAGE_SIZE || "1K";
const DAILY_LIMIT = Number(process.env.RENDER_DAILY_LIMIT || 120); // keeps a public demo from running up the bill
const API = "https://generativelanguage.googleapis.com";

export type Variant = "drawing" | "photo";
export type CheckResult = {
  verdict: "pass" | "fail" | "unchecked";
  notes: string;
  stories?: [number, number];        // [drawing, rendering]
  garage_doors?: [number, number];
  front_windows?: [number, number];
  roof_matches?: boolean;
  materials_match?: boolean;
  garage_same_side?: boolean;
  front_order_matches?: boolean;
  front_door_visible?: boolean;
  house_blocked?: boolean;
  text_or_logos?: boolean;
  error?: string;
};
export type RenderResult = { ok: boolean; message: string; id?: string; image_url?: string; check?: CheckResult };
type Inline = { inlineData: { mimeType: string; data: string } };
type Ref = { url: string; label: string; page: string };

// A touch of life, picked per plan and facade so the library varies; one in six stays quiet.
const SCENES = [
  "a woman walking a leashed dog along the sidewalk",
  "a bicycle standing on its kickstand at the edge of the front walk",
  "a parent and a small child chatting by the mailbox at the curb",
  "a jogger passing on the far side of the street",
  "a kid's scooter and a ball resting on the lawn",
  "no people; a quiet, sunny morning",
];

export function sceneFor(code: string, label: string) {
  let h = 2166136261; // FNV-1a, so neighboring plan codes land on different scenes
  for (const ch of `${code}/${label}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return SCENES[h % SCENES.length];
}

export function region(state: string | null) {
  switch (state) {
    case "FL": return "a new Florida community: St. Augustine grass, a sabal palm or two, crepe myrtles and low tropical shrubs";
    case "TX": return "a new Texas community: St. Augustine grass, young live oaks and crepe myrtles, low boxwood and liriope";
    case "NC": case "SC": return "a new Carolina community: fescue lawn, young red maples, boxwoods, tall pines in the distance";
    case "AL": return "a new Gulf Coast community: St. Augustine grass, young live oaks, azaleas, pines in the distance";
    default: return "a new suburban community with a fresh lawn, young street trees and simple foundation planting";
  }
}

/** The plan's own listing exterior when there is one, otherwise the reference kept for its story count. */
export function referenceFor(t: Template): (Ref & { own: boolean }) | null {
  const plans = refs.plans as Record<string, Ref>;
  if (plans[t.plan_code]) return { ...plans[t.plan_code], own: true };
  const byStories = refs.byStories as Record<string, string>;
  const code = byStories[String(Math.min(2, Math.max(1, Math.round(Number(t.stories)))))];
  return code && plans[code] ? { ...plans[code], own: false } : null;
}

/** The ground floor from left to right as drawn (swing L), e.g. "double garage door (16 ft), entry door, window". */
export function frontOrder(p: string | Pick<Template, "plan_code" | "assets">): { order: string; split: boolean } | null {
  const front = assetsFor(p).front;
  if (!front?.length) return null;
  const word = (o: { kind: string; ft: number }) =>
    o.kind === "garage door" ? `${o.ft >= 14 ? "double" : "single"} garage door (${o.ft} ft)` : o.kind;
  const g = front.flatMap((o, i) => (o.kind === "garage door" ? [i] : []));
  const e = front.findIndex((o) => o.kind === "entry door");
  return { order: front.map(word).join(", "), split: g.length > 1 && e > g[0] && e < g[g.length - 1] };
}

export function buildPrompt(t: Template, label: string, variant: Variant, scene: string, hasStyleRef: boolean, fix?: string) {
  const f = t.facades.find((x) => x.label === label);
  const materials = f?.materials.map((m) => m.description.toLowerCase()).join("; ") || "as drawn";
  const storyWords = Number(t.stories) === 1 ? "one story" : `${Number(t.stories)} stories`;
  const garage = t.garage_bays ? `a ${t.garage_bays}-car ${t.garage_load ?? "front"}-load garage (count its doors in the drawing: a 3-car garage is often one double and one single door)` : "no garage";
  const look = `${f?.style ?? ""} ${f?.description ?? ""}`.toLowerCase();
  const front = frontOrder(t);
  const gablesToo = /front gable|gables over/.test(look);
  const roofWords = /dutch/.test(look) && gablesToo
    ? "ROOF: a hip roof with a Dutch-gable peak at the top, plus front-facing gables exactly where the drawing shows them; no others."
    : /stepping down/.test(look)
      ? "ROOF: hip roofs only, every side sloping down to the eaves, with the lower hip roof over the garage exactly as drawn. No front-facing gables."
      : /dutch/.test(look)
    ? "ROOF: a Dutch-gable roof, i.e. a hip roof whose ridge ends in a small gable near the very top. No front-facing gables below that small peak, no porch gables."
    : /front gable|gable front|gables over/.test(look)
      ? "ROOF: front-facing gables exactly where the drawing shows them, a hip roof behind; no others."
      : /hip/.test(look)
        ? "ROOF: a hip roof, every side sloping down to the eaves. No front-facing gables or porch gables unless the drawing shows one."
        : "ROOF: exactly the roof the drawing shows: the same gables in the same places and no others.";
  const kind = t.product_type.replace(/_/g, " ");
  const common = [
    "CAMERA AND LIGHT: a three-quarter view from the street, standing at the front corner of the lot, eye level about 5.5 feet,",
    "35 mm lens, vertical lines kept straight, the whole house in frame with the front lawn, driveway and sidewalk in the foreground.",
    "Late-morning sun, blue sky with a few soft clouds, natural colors, soft realistic shadows. Photorealistic, like a polished",
    "architectural visualization for a homebuilder's website: crisp, clean and inviting, not sterile.",
    `SETTING: ${region(t.division.state)}. Freshly laid sod, mulched foundation beds with low shrubs and a few flowers, one young`,
    "street tree, concrete driveway and front walk, curb and sidewalk at the bottom of the frame, mature trees behind the house,",
    "neighboring homes soft and partly out of frame at the edges.",
    `LIFE: ${scene}. Keep people, pets and objects small and off to the side, on the sidewalk, lawn or walk: never on the`,
    "driveway, never overlapping the garage door, the front door or any window in the picture, at most two people, no faces",
    "turned to the camera.",
    "NEVER: text, signs, logos, watermarks or house numbers; cars in the driveway or in front of the garage; night, dusk, rain or",
    "snow; fisheye, tilted verticals or a dramatic HDR look; floors, windows, dormers, chimneys, shutters or porches that are not",
    "in the source.",
    "OUTPUT: one landscape image, 3:2.",
  ];
  const fixLine = fix ? [`A first attempt was rejected by the drawing check: ${fix} Correct that this time.`] : [];
  if (variant === "photo") {
    return [
      `Re-stage this ${kind} as a warm, lived-in architectural rendering.`,
      "THE FIRST IMAGE is a rendering of the actual home. Keep the house exactly as shown: same massing, roof, windows, doors,",
      "garage, porch, trim, materials and colors. Only the scene, light and life around it change.",
      ...fixLine,
      ...common,
    ].join("\n");
  }
  return [
    `Create a photorealistic architectural rendering of a new ${kind} home, ${storyWords}, with ${garage}.`,
    "THE FIRST IMAGE is the front elevation drawing of this exact house and is the source of truth for the building:",
    "- same number of stories, same roof form and pitch" + (t.roof_pitch ? ` (${t.roof_pitch})` : "") + ", same eaves and gables;",
    "- every window, door and garage door in the same place, with the same size, count and grid pattern;",
    front
      ? `- the ground floor reads, from left to right: ${front.order}. Keep exactly that order` +
        (front.split ? " (a split garage: one garage door at each end with the entry between them)" : "") +
        "; never mirror the house or move a door;"
      : "- the garage is on the LEFT side of the house and the entry to its right, exactly as drawn: never mirror the house;",
    "  the garage doors keep the drawing's count, order and widths from left to right;",
    roofWords,
    "- nothing added and nothing removed: keep every roof plane, gable and porch roof exactly as drawn (no extra gables,",
    "  dormers, gable vents or water tables), and the garage door panel and window pattern as drawn.",
    `EXTERIOR MATERIALS for facade ${label}${f?.style ? ` (${f.style})` : ""}: ${materials}.` + (f?.description ? ` ${f.description}.` : ""),
    "Use only these materials: no stone, brick, shutters or accents that are not listed.",
    "Hatching in the drawing marks materials: dotted fields are stucco, horizontal lines lap siding, vertical lines board and batten,",
    "small rectangles brick or stone. Choose tasteful, realistic colors for them.",
    hasStyleRef
      ? "THE SECOND IMAGE is a style reference only: match its camera height, light, landscaping and level of realism. Do not copy its house."
      : "",
    ...fixLine,
    ...common,
  ].filter(Boolean).join("\n");
}

const CHECK_PROMPT = (variant: Variant, materials: string, context?: string) => [
  "You check an AI architectural rendering against its source.",
  `THE FIRST IMAGE is the source of truth (${variant === "photo" ? "a rendering of the actual home" : "a front elevation drawing"}).`,
  "THE SECOND IMAGE is the new rendering, seen from the street.",
  variant === "drawing" ? `The house may use only these exterior materials: ${materials}.` : "",
  context ?? "",
  "Count only what faces the street on the front of the house. Reply with JSON only, no prose:",
  '{"stories":[source,rendering],"garage_doors":[source,rendering],"front_windows":[source,rendering],"roof_matches":true,',
  '"materials_match":true,"garage_same_side":true,"front_order_matches":true,"front_door_visible":true,"house_blocked":false,"text_or_logos":false,',
  '"verdict":"pass","notes":"one short sentence"}',
  "garage_same_side is false when the garage is on the other side of the house than in the source (the house is mirrored).",
  "front_order_matches is false when the garage doors, entry door and ground-floor windows are in a different left-to-right order than in the source (for example two garage doors side by side where the source has one at each end).",
  variant === "drawing" ? "The drawing is a flat front view: the rendering shows the same roof in perspective, so receding hip slopes and ridges are expected, and a triangle of siding at the top of a hip in the drawing is a Dutch gable. roof_matches is false only when the rendering adds or drops a front-facing gable, a dormer or a roof step, or turns a hip into a gable or the reverse." : "",
  "house_blocked is true when any person, pet, vehicle or object overlaps the garage door, the front door or a window in the image. Shrubs and young trees in the planting beds do not count.",
  "materials_match is false when the rendering shows a material that is not allowed (for example stone or brick that is not listed).",
  "verdict is pass only when stories and garage doors match, the garage is on the same side and the front order matches, front windows differ by at most one, the roof form and materials",
  "match, the front door is visible, nothing blocks the house and there is no text or logo. In notes, say what is wrong when it fails.",
].filter(Boolean).join("\n");

class GeminiError extends Error {
  constructor(public status: number, body: string) {
    let msg = body;
    try { msg = JSON.parse(body)?.error?.message ?? body; } catch { /* not JSON */ }
    super(status === 429 && /quota/i.test(msg)
      ? `Gemini 429: the API key has no quota left for ${/limit: 0/.test(msg) ? "image models on its current plan (free tier)" : "this model right now"}. ${msg.replace(/\s+/g, " ").slice(0, 400)}`
      : `Gemini ${status}: ${msg.replace(/\s+/g, " ").slice(0, 400)}`);
  }
}

export async function gemini(model: string, parts: unknown[], modalities: string[], image?: { aspectRatio: string; imageSize: string }) {
  const key = process.env.GEMINI_KEY || process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_KEY is not set on the server");
  const call = (version: string, generationConfig: Record<string, unknown>) =>
    fetch(`${API}/${version}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig }),
      cache: "no-store",
    });
  // v1beta with generationConfig.imageConfig is the shape the image models accept today; v1 with
  // responseFormat.image is the newer documented one, tried when the first is refused as invalid.
  const beta = { responseModalities: modalities, ...(image ? { imageConfig: image } : {}) };
  let res = await call("v1beta", beta);
  for (const wait of [4000, 12000]) { // 503/500 when demand spikes, 429 when requests come too fast: a short wait clears both
    if (![429, 500, 503].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, wait));
    res = await call("v1beta", beta);
  }
  if (!res.ok && (res.status === 400 || res.status === 404)) {
    const first = await res.text();
    res = await call("v1", { responseModalities: modalities, ...(image ? { responseFormat: { image } } : {}) });
    if (!res.ok) throw new GeminiError(res.status, `${await res.text()} (v1beta: ${first})`);
  } else if (!res.ok) {
    throw new GeminiError(res.status, await res.text());
  }
  const body = await res.json();
  type Part = { text?: string; thought?: boolean; inlineData?: { mimeType: string; data: string }; inline_data?: { mime_type: string; data: string } };
  const out: Part[] = (body.candidates?.[0]?.content?.parts ?? []).filter((p: Part) => !p.thought);
  const images = out.flatMap((p) => p.inlineData ? [p.inlineData] : p.inline_data ? [{ mimeType: p.inline_data.mime_type, data: p.inline_data.data }] : []);
  const text = out.map((p) => p.text ?? "").join("\n").trim();
  const reason = body.candidates?.[0]?.finishReason ?? body.promptFeedback?.blockReason;
  return { images, text, reason: reason as string | undefined };
}

export async function fetchImage(url: string): Promise<Inline | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", Accept: "image/*" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const mimeType = (res.headers.get("content-type") ?? "image/png").split(";")[0];
    if (!mimeType.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8_000_000) return null;
    return { inlineData: { mimeType, data: buf.toString("base64") } };
  } catch {
    return null;
  }
}

/** What the drawing check is told besides the images: the ground-floor order and the facade's own description. */
function checkContext(t: Template, label: string): string {
  const front = frontOrder(t);
  const f = t.facades.find((x) => x.label === label);
  return [
    front ? `In the source, the ground floor reads from left to right: ${front.order}.` : "",
    f?.description ? `The source facade is described as: ${f.description}.` : "",
  ].filter(Boolean).join("\n");
}

async function checkAgainst(source: Inline, rendering: Inline, variant: Variant, materials: string, context?: string): Promise<CheckResult> {
  try {
    const { text } = await gemini(CHECK_MODEL, [{ text: CHECK_PROMPT(variant, materials, context) }, source, rendering], ["TEXT"]);
    const json = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "").trim());
    return { ...json, verdict: json.verdict === "pass" ? "pass" : "fail", notes: String(json.notes ?? "") };
  } catch (e) {
    return { verdict: "unchecked", notes: "The automatic check did not run.", error: String((e as Error).message).slice(0, 300) };
  }
}

function db() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { url, auth };
}

async function siteOrigin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  return host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}` : process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000";
}

async function renderedToday(d: NonNullable<ReturnType<typeof db>>) {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const res = await fetch(`${d.url}/rest/v1/renderings?select=id&created_at=gte.${since}`, {
    headers: { ...d.auth, Prefer: "count=exact", Range: "0-0" }, cache: "no-store",
  });
  return Number(res.headers.get("content-range")?.split("/")[1] ?? 0);
}

/** Generates, checks, stores and records one rendering. Returns a message for the person who asked. */
export async function renderFacade(code: string, label: string, variant: Variant): Promise<RenderResult> {
  const d = db();
  if (!d) return { ok: false, message: "Renderings need the Supabase secret key on the server." };
  if ((await renderedToday(d)) >= DAILY_LIMIT) return { ok: false, message: `The daily limit of ${DAILY_LIMIT} renderings is reached.` };
  const { templates } = await getLibrary();
  const t = templates.find((x) => x.plan_code === code);
  if (!t) return { ok: false, message: `No plan ${code}.` };
  const pic = assetsFor(t).elevations[label];
  if (!pic || !t.facades.some((f) => f.label === label)) return { ok: false, message: `${t.plan_name} has no drawing for facade ${label}.` };

  const origin = await siteOrigin();
  const drawing = await fetchImage(absolute(pic.src, origin));
  if (!drawing) return { ok: false, message: `Could not load the elevation drawing for ${t.plan_name} ${label}.` };
  const ref = referenceFor(t);
  const reference = ref ? await fetchImage(ref.url) : null;
  if (variant === "photo" && !(ref?.own && reference)) {
    return { ok: false, message: `There is no listing image of ${t.plan_name} to start from${ref?.own ? " (it did not load)" : ""}.` };
  }
  const scene = sceneFor(code, label);
  const source = variant === "photo" ? reference! : drawing;
  const materialList = t.facades.find((f) => f.label === label)?.materials.map((m) => m.description.toLowerCase()).join("; ") ?? "";

  let image: Inline | null = null;
  let check: CheckResult = { verdict: "unchecked", notes: "" };
  let prompt = "";
  let attempts = 0;
  try {
    for (attempts = 1; attempts <= 2; attempts++) {
      prompt = buildPrompt(t, label, variant, scene, !!reference, attempts > 1 ? check.notes : undefined);
      const parts = variant === "photo" ? [{ text: prompt }, reference] : [{ text: prompt }, drawing, ...(reference ? [reference] : [])];
      const out = await gemini(IMAGE_MODEL, parts, ["TEXT", "IMAGE"], { aspectRatio: "3:2", imageSize: IMAGE_SIZE });
      if (!out.images.length) throw new Error(`No image came back${out.reason ? ` (${out.reason})` : ""}${out.text ? `: ${out.text.slice(0, 160)}` : ""}`);
      image = { inlineData: out.images[out.images.length - 1] };
      check = await checkAgainst(source, image, variant, materialList, variant === "drawing" ? checkContext(t, label) : undefined);
      if (check.verdict !== "fail") break;
    }
  } catch (e) {
    console.log(`[plat-render] ${JSON.stringify({ code, label, variant, error: String((e as Error).message).slice(0, 900) })}`);
    if (!image) return { ok: false, message: `Gemini did not return an image. ${String((e as Error).message).slice(0, 320)}` };
  }
  attempts = Math.min(attempts, 2);

  const ext = image!.inlineData.mimeType.includes("jpeg") ? "jpg" : "png";
  const path = `${code}/${label}-${variant}-${Date.now()}.${ext}`;
  const up = await fetch(`${d.url}/storage/v1/object/renderings/${path}`, {
    method: "POST",
    headers: { ...d.auth, "Content-Type": image!.inlineData.mimeType, "x-upsert": "true" },
    body: Buffer.from(image!.inlineData.data, "base64"),
    cache: "no-store",
  });
  if (!up.ok) return { ok: false, message: `Storing the image failed: ${(await up.text()).slice(0, 200)}` };
  const image_url = `${d.url}/storage/v1/object/public/renderings/${path}`;

  const fac = await fetch(`${d.url}/rest/v1/facades?select=id&template_id=eq.${t.id}&label=eq.${encodeURIComponent(label)}`, {
    headers: d.auth, cache: "no-store",
  }).then((r) => r.json());
  const row = {
    facade_id: fac?.[0]?.id, rendering_key: `${code}:r${t.revision}:${label}:${variant}`, status: "generated",
    provider: "gemini", model: IMAGE_MODEL, prompt, image_url, reference_url: reference ? ref!.url : null, variant,
    check_result: check, attempts, scene,
  };
  const ins = await fetch(`${d.url}/rest/v1/renderings`, {
    method: "POST",
    headers: { ...d.auth, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(row),
    cache: "no-store",
  });
  const saved = await ins.json().catch(() => null);
  if (!ins.ok) return { ok: false, message: `Recording the rendering failed: ${saved?.message ?? ins.status}` };
  console.log(`[plat-render] ${JSON.stringify({ code, label, variant, attempts, verdict: check.verdict, ref: !!reference })}`);
  const verdict = check.verdict === "pass" ? "passed the drawing check" : check.verdict === "fail" ? `failed the check: ${check.notes}` : "was not checked";
  return { ok: true, id: saved?.[0]?.id, image_url, check, message: `${t.plan_name} ${label} ${verdict}` };
}

/** Runs the drawing check again for one rendering, e.g. after its facade was redrawn to match it. */
export async function recheckRendering(id: string): Promise<RenderResult> {
  const d = db();
  if (!d) return { ok: false, message: "Checking needs the Supabase secret key on the server." };
  const rows = await fetch(`${d.url}/rest/v1/v_renderings?select=plan_code,facade,variant,image_url&id=eq.${id}`, {
    headers: d.auth, cache: "no-store",
  }).then((r) => r.json()) as { plan_code: string; facade: string; variant: Variant; image_url: string | null }[];
  const r = rows?.[0];
  if (!r?.image_url) return { ok: false, message: "No such rendering." };
  const { templates } = await getLibrary();
  const t = templates.find((x) => x.plan_code === r.plan_code);
  const pic = t ? assetsFor(t).elevations[r.facade] : undefined;
  if (!t || !pic) return { ok: false, message: "The drawing for this facade is missing." };
  const origin = await siteOrigin();
  const ref = referenceFor(t);
  const [image, source] = await Promise.all([
    fetchImage(r.image_url),
    r.variant === "photo" && ref ? fetchImage(ref.url) : fetchImage(absolute(pic.src, origin)),
  ]);
  if (!image || !source) return { ok: false, message: "Could not load the images to compare." };
  const materials = t.facades.find((f) => f.label === r.facade)?.materials.map((m) => m.description.toLowerCase()).join("; ") ?? "";
  const check = await checkAgainst(source, image, r.variant, materials, r.variant === "drawing" ? checkContext(t, r.facade) : undefined);
  const up = await fetch(`${d.url}/rest/v1/renderings?id=eq.${id}`, {
    method: "PATCH",
    headers: { ...d.auth, "Content-Type": "application/json" },
    body: JSON.stringify({ check_result: { ...check, rechecked_at: new Date().toISOString() } }),
    cache: "no-store",
  });
  if (!up.ok) return { ok: false, message: `Saving the check failed: ${up.status}` };
  console.log(`[plat-render] ${JSON.stringify({ recheck: id, verdict: check.verdict })}`);
  return { ok: true, check, message: check.verdict === "pass" ? "Matches the drawing now." : `Still differs: ${check.notes}` };
}
