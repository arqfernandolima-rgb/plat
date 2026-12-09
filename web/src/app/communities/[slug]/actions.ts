"use server";

import { updateTag } from "next/cache";
import { headers } from "next/headers";
import { type BuildStep, connectBuild, placeHome, syncField } from "@/lib/aps/build";
import { type LotFile, type Sale, checkSale, communityDoc, communityRecord, fileLot, generateLotPlan, recordSale } from "@/lib/aps/lots";
import { accessToken, readSession } from "@/lib/aps/session";
import { DATA_TAG } from "@/lib/library";

export type Step = { ok: boolean; message: string };
export type Sold = Step & { key?: string; files?: LotFile[] };

const fail = (message: string) => ({ ok: false, message });
const origin = async () => {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
};

/** Sells an open lot: checks it, runs the lot plan generator and records the sale in Plat. */
export async function sellLot(slug: string, sale: Sale): Promise<Sold> {
  const session = await readSession();
  if (!session) return fail("Sign in with Autodesk first.");
  try {
    const clean: Sale = {
      phase: String(sale.phase), block: String(sale.block), lot: String(sale.lot), plan_code: String(sale.plan_code),
      facade: String(sale.facade), swing: sale.swing === "R" ? "R" : "L", options: (sale.options ?? []).map(String),
    };
    const [c, doc] = await Promise.all([communityRecord(slug), communityDoc(slug)]);
    const open = checkSale(doc, clean);
    const gen = await generateLotPlan(await origin(), c, open, clean);
    await recordSale(c, open, clean, gen.files, gen.meta, session.user ?? "Autodesk user");
    updateTag(DATA_TAG);
    console.log(`[plat-sell] ${JSON.stringify({ slug, key: gen.key, plan: clean.plan_code, facade: clean.facade, swing: clean.swing, seconds: gen.seconds })}`);
    return { ok: true, message: `Lot plan generated in ${gen.seconds} s.`, key: gen.key, files: gen.files };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Files the lot plan in the lot's folder in Forma. */
export async function fileLotInForma(slug: string, key: string): Promise<Step> {
  try {
    const r = await fileLot(await accessToken(), slug, key);
    updateTag(DATA_TAG);
    if (!r.ok) return fail(r.error ?? "Forma said no.");
    const s = r.summary as { folder: string; files: number };
    return { ok: true, message: `${s.files} files in ${s.folder}, with their attributes.` };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Gives the sold lot its location and home asset in Forma Build. */
export async function placeInBuild(slug: string, key: string): Promise<Step> {
  try {
    const r = await placeHome(await accessToken(), slug, key);
    updateTag(DATA_TAG);
    return r.ok ? { ok: true, message: String((r.summary as { message?: string }).message ?? "In Forma Build.") } : fail(r.error ?? "Forma said no.");
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** One-time Forma Build setup for the community: lot locations, the Homes category, statuses, attributes, assets. */
export async function connectToBuild(slug: string): Promise<Step & { steps?: BuildStep[] }> {
  try {
    const r = await connectBuild(await accessToken(), slug);
    updateTag(DATA_TAG);
    return r.ok ? { ok: true, message: "Connected to Forma Build.", steps: (r.summary as { steps: BuildStep[] }).steps } : fail(r.error ?? "Forma said no.");
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Reads home status, issues and RFIs from Forma Build into Plat. */
export async function refreshFromBuild(slug: string): Promise<Step> {
  try {
    const r = await syncField(await accessToken(), slug);
    updateTag(DATA_TAG);
    if (!r.ok) return fail(r.error ?? "Forma said no.");
    const s = r.summary as { issues: number; rfis: number; homes: number; findings: number };
    return { ok: true, message: `${s.homes} homes, ${s.issues} issues and ${s.rfis} RFIs read${s.findings ? `; ${s.findings} new findings on plans` : ""}.` };
  } catch (e) {
    return fail((e as Error).message);
  }
}
