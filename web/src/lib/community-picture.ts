// A made-up aerial picture of a community for its card and page: Gemini paints a new neighborhood street from the
// approved renderings of the community's own models (materials, colors, roof forms), with regional landscaping.
// It is an illustration, labeled as such where it is shown; nothing in it is a real site plan.
import "server-only";
import { type Community, getApprovedRenderings } from "@/lib/library";
import { fetchImage, gemini, IMAGE_MODEL, region } from "@/lib/render";

function db() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { url, auth };
}

export function picturePrompt(c: Pick<Community, "name" | "city" | "state" | "lots_planned">, references: number, stories: Set<number>) {
  const homes = stories.size > 1 ? "one- and two-story homes" : stories.has(2) ? "two-story homes" : "one-story homes";
  return [
    `A photorealistic aerial view of ${c.name}, a brand-new neighborhood of ${homes} in ${[c.city, c.state].filter(Boolean).join(", ")},`,
    `seen from about 150 feet up at a 35-degree angle in warm late-afternoon light. Landscaping of ${region(c.state)}.`,
    "A gently curving street with sidewalks and young street trees, lawns, driveways and houses on both sides,",
    c.lots_planned ? `part of a community of about ${c.lots_planned} homesites, with more lots graded in the distance.` : "with more lots graded in the distance.",
    references
      ? "The houses take their design from the reference images: the same materials, roof forms and garage doors. Alternate the designs along the street so no two neighbors look alike, and vary the colors of siding, brick, trim, front doors and roofs from house to house, as a real production neighborhood does."
      : "Simple, well-proportioned production homes with lap siding, brick or stucco and shingle roofs.",
    "Near the entrance a low landscaped stone monument wall with no letters or logo, and a small park with a playground and a pond with a fountain.",
    "A few people walking, a cyclist, a car or two in driveways. A clear sky with a few clouds.",
    "No text, no lettering, no street signs with words, no logos, no watermark, no borders. Output a single 16:9 image.",
  ].join(" ");
}

/** Makes the picture, stores it in the renderings bucket and records it on the community. */
export async function makeCommunityPicture(slug: string): Promise<{ ok: boolean; message: string; url?: string }> {
  const d = db();
  if (!d) return { ok: false, message: "Pictures need the Supabase secret key on the server." };
  // Read past the page cache: during onboarding the models were adopted moments ago.
  const res = await fetch(`${d.url}/rest/v1/v_communities?select=doc&slug=eq.${encodeURIComponent(slug)}`, { headers: d.auth, cache: "no-store" });
  const c = res.ok ? ((await res.json()) as { doc: Community }[])[0]?.doc : undefined;
  if (!c) return { ok: false, message: "No such community." };
  const approved = await getApprovedRenderings();
  // each model's featured facade when the community picked one, so the street mixes as many looks as the models show
  const urls = c.models.flatMap((m) => {
    const mine = approved[m.plan_code] ?? {};
    const u = (m.featured_facade ? mine[m.featured_facade] : undefined) ?? Object.values(mine)[0];
    return u ? [u] : [];
  }).slice(0, 4);
  const references = (await Promise.all(urls.map((u) => fetchImage(u)))).filter(Boolean);
  const stories = new Set(c.models.map((m) => Number(m.stories)));
  const prompt = picturePrompt(c, references.length, stories);
  let image: { mimeType: string; data: string } | undefined;
  try {
    const out = await gemini(IMAGE_MODEL, [{ text: prompt }, ...references], ["TEXT", "IMAGE"], { aspectRatio: "16:9", imageSize: "1K" });
    image = out.images[out.images.length - 1];
    if (!image) return { ok: false, message: `No picture came back${out.reason ? ` (${out.reason})` : ""}.` };
  } catch (e) {
    return { ok: false, message: String((e as Error).message).slice(0, 300) };
  }
  const ext = image.mimeType.includes("jpeg") ? "jpg" : "png";
  const path = `communities/${c.slug}/picture-${Date.now()}.${ext}`;
  const up = await fetch(`${d.url}/storage/v1/object/renderings/${path}`, {
    method: "POST", headers: { ...d.auth, "Content-Type": image.mimeType, "x-upsert": "true" },
    body: Buffer.from(image.data, "base64"), cache: "no-store",
  });
  if (!up.ok) return { ok: false, message: `Storing the picture failed: ${(await up.text()).slice(0, 200)}` };
  const url = `${d.url}/storage/v1/object/public/renderings/${path}`;
  const rec = await fetch(`${d.url}/rest/v1/rpc/community_onboard`, {
    method: "POST", headers: { ...d.auth, "Content-Type": "application/json" },
    body: JSON.stringify({ p: { action: "picture", id: c.id, url } }), cache: "no-store",
  });
  if (!rec.ok) return { ok: false, message: `Recording the picture failed: ${(await rec.text()).slice(0, 200)}` };
  console.log(`[plat-picture] ${JSON.stringify({ slug: c.slug, references: references.length, url })}`);
  return { ok: true, message: `New picture of ${c.name}.`, url };
}
