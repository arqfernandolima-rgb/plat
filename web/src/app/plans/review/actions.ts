"use server";

import { updateTag } from "next/cache";
import { readSession } from "@/lib/aps/session";
import { DATA_TAG } from "@/lib/library";

export type DecideState = { ok: boolean; message: string } | null;
const DECISIONS = ["complete", "keep_both", "merge", "retire"] as const;

/** Records a review decision through the database function review_decide (service role only). */
export async function decide(_prev: DecideState, form: FormData): Promise<DecideState> {
  const plan = String(form.get("plan") ?? "");
  const decision = String(form.get("decision") ?? "") as (typeof DECISIONS)[number];
  const other = String(form.get("other") ?? "") || null;
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  if (!/^[A-Z0-9]{3,8}$/i.test(plan) || !DECISIONS.includes(decision)) return { ok: false, message: "Pick a decision first." };
  if ((decision === "keep_both" || decision === "merge") && !other) return { ok: false, message: "Pick the other plan." };
  const session = await readSession();
  if (!session) return { ok: false, message: "Sign in with Autodesk (Forma setup page) to record decisions." };
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return { ok: false, message: "Recording decisions needs the Supabase secret key in Vercel (SUPABASE_SECRET_KEY)." };
  }
  const headers: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const res = await fetch(`${url}/rest/v1/rpc/review_decide`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ p_plan_code: plan, p_decision: decision, p_other_code: other, p_note: note, p_actor: session.user ?? "Autodesk user" }),
    cache: "no-store",
  });
  const body = await res.json().catch(() => null);
  console.log(`[plat-review] ${JSON.stringify({ plan, decision, other, status: res.status, result: res.ok ? body : undefined })}`);
  if (!res.ok) return { ok: false, message: `The database refused it: ${body?.message ?? res.status}` };
  updateTag(DATA_TAG);
  const done: Record<string, string> = {
    complete: `Completing ${plan}: ${body?.tasks ?? 0} tasks created.`,
    keep_both: `Kept both ${plan} and ${other}.`,
    merge: `${other} merged into ${plan}${body?.models_moved ? `; ${body.models_moved} community models now point to ${plan}` : ""}.`,
    retire: `${plan} retired.`,
  };
  return { ok: true, message: done[decision] };
}
