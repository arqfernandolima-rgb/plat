"use server";

import { updateTag } from "next/cache";
import { headers } from "next/headers";
import { checkForma } from "@/lib/aps/forma-sync";
import { readTakeoff, setupTakeoff } from "@/lib/aps/forma-takeoff";
import { accessToken, readSession } from "@/lib/aps/session";
import { DATA_TAG } from "@/lib/library";

type Step = { ok: boolean; message: string };
const fail = (message: string): Step => ({ ok: false, message });

/** Publishes the cost items as a classification and creates the plan's package in Forma Takeoff. */
export async function setUpTakeoff(code: string): Promise<Step> {
  const session = await readSession();
  if (!session) return fail("Sign in with Autodesk first.");
  try {
    const r = await setupTakeoff(await accessToken(), code, session.user ?? "Autodesk user");
    updateTag(DATA_TAG);
    if (!r.ok) return fail(r.error ?? "Forma said no.");
    const s = r.summary as { package: string; classification: string };
    return { ok: true, message: `Package ${s.package} is ready in Forma Takeoff, classified with ${s.classification}.` };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Reads the measured quantities back from Forma Takeoff. */
export async function readTakeoffBack(code: string): Promise<Step> {
  const session = await readSession();
  if (!session) return fail("Sign in with Autodesk first.");
  try {
    const r = await readTakeoff(await accessToken(), code, session.user ?? "Autodesk user");
    updateTag(DATA_TAG);
    if (!r.ok) return fail(r.error ?? "Forma said no.");
    const s = r.summary as { types: number; items: number; lines: number; unclassified: string[]; skipped: string[] };
    return { ok: true, message: `${s.items} takeoff items in ${s.types} types became ${s.lines} quantity lines`
      + (s.unclassified.length ? `; not classified with a cost item: ${s.unclassified.join(", ")}` : "")
      + (s.skipped.length ? `; left out: ${s.skipped.join("; ")}` : "") + "." };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Looks for a version of this plan's drawing or takeoff workbook that Plat hasn't read yet (the webhook does the same on
 * its own). */
export async function checkPlanInForma(code: string): Promise<Step> {
  const session = await readSession();
  if (!session) return fail("Sign in with Autodesk first.");
  try {
    const h = await headers();
    const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
    const r = await checkForma(await accessToken(), { plan: code, budgetMs: 200_000, origin });
    updateTag(DATA_TAG);
    if (!r.ok) return fail(r.error ?? "Forma said no.");
    const s = r.summary as { newVersions: number; outcomes: { file: string; version: number; state: string; note?: string }[] };
    if (!s.newVersions) return { ok: true, message: "No new version in Forma: Plat has the latest." };
    return { ok: true, message: s.outcomes.map((o) => `${o.file} version ${o.version}: ${o.state}${o.note ? ` (${o.note})` : ""}`).join("; ") };
  } catch (e) {
    return fail((e as Error).message);
  }
}
