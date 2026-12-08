"use server";

import { updateTag } from "next/cache";
import { readSession } from "@/lib/aps/session";
import { DATA_TAG } from "@/lib/library";
import { recheckRendering, renderFacade, type RenderResult, type Variant } from "@/lib/render";

/** Generates one rendering. Signed-in Autodesk users only, since every image costs money. */
export async function generate(plan: string, facade: string, variant: Variant): Promise<RenderResult> {
  if (!/^[A-Z0-9]{3,8}$/i.test(plan) || !/^[A-Z]{1,3}$/.test(facade) || !["drawing", "photo"].includes(variant)) {
    return { ok: false, message: "Pick a plan and a facade." };
  }
  const session = await readSession();
  if (!session) return { ok: false, message: "Sign in with Autodesk (Forma setup page) to generate renderings." };
  return renderFacade(plan, facade, variant);
}

export type DecideRenderingState = { ok: boolean; message: string } | null;

/** Approves or rejects a rendering through rendering_decide (service role only). */
export async function decideRendering(_prev: DecideRenderingState, form: FormData): Promise<DecideRenderingState> {
  const id = String(form.get("id") ?? "");
  const decision = String(form.get("decision") ?? "");
  const note = String(form.get("note") ?? "").trim().slice(0, 300) || null;
  if (!/^[0-9a-f-]{36}$/.test(id) || !["approve", "reject"].includes(decision)) return { ok: false, message: "Pick approve or reject." };
  const session = await readSession();
  if (!session) return { ok: false, message: "Sign in with Autodesk (Forma setup page) to approve renderings." };
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false, message: "Approving needs the Supabase secret key on the server." };
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const res = await fetch(`${url}/rest/v1/rpc/rendering_decide`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ p_id: id, p_decision: decision, p_actor: session.user ?? "Autodesk user", p_note: note }),
    cache: "no-store",
  });
  const body = await res.json().catch(() => null);
  console.log(`[plat-render] ${JSON.stringify({ decide: decision, id, status: res.status })}`);
  if (!res.ok) return { ok: false, message: `The database refused it: ${body?.message ?? res.status}` };
  updateTag(DATA_TAG);
  return decision === "approve"
    ? { ok: true, message: `Approved. ${body.rendered} of ${body.facades} facades rendered; ${body.points} of 15 points.` }
    : { ok: true, message: "Rejected." };
}

/** Approves every rendering that passed the drawing check and still waits, newest per facade, without replacing a
 * facade's existing approved rendering. */
export async function approvePassed(): Promise<{ ok: boolean; message: string }> {
  const session = await readSession();
  if (!session) return { ok: false, message: "Sign in with Autodesk (Forma setup page) to approve renderings." };
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false, message: "Approving needs the Supabase secret key on the server." };
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const get = (q: string) => fetch(`${url}/rest/v1/v_renderings?${q}`, { headers: auth, cache: "no-store" }).then((r) => r.json());
  const [waiting, approved] = await Promise.all([
    get("select=id,plan_code,facade,check_result&status=eq.generated&variant=eq.drawing&order=created_at.desc"),
    get("select=plan_code,facade&status=eq.approved"),
  ]) as [{ id: string; plan_code: string; facade: string; check_result: { verdict?: string } | null }[], { plan_code: string; facade: string }[]];
  const taken = new Set(approved.map((r) => `${r.plan_code}/${r.facade}`));
  let n = 0;
  for (const r of waiting) {
    const k = `${r.plan_code}/${r.facade}`;
    if (taken.has(k) || r.check_result?.verdict !== "pass") continue;
    taken.add(k);
    const res = await fetch(`${url}/rest/v1/rpc/rendering_decide`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ p_id: r.id, p_decision: "approve", p_actor: session.user ?? "Autodesk user", p_note: "Approved in bulk after the drawing check passed" }),
      cache: "no-store",
    });
    if (res.ok) n++;
  }
  console.log(`[plat-render] ${JSON.stringify({ bulkApproved: n })}`);
  updateTag(DATA_TAG);
  return { ok: true, message: `Approved ${n} ${n === 1 ? "rendering" : "renderings"}.` };
}

/** Runs the drawing check again for one rendering. */
export async function recheck(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false, message: "No such rendering." };
  const session = await readSession();
  if (!session) return { ok: false, message: "Sign in with Autodesk (Forma setup page) to run the check." };
  return recheckRendering(id);
}
