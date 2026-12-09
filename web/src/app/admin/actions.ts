"use server";

import { updateTag } from "next/cache";
import { headers } from "next/headers";
import { type CheckResult, folders, s1, s2, s3 } from "@/lib/aps/checks";
import { automationStatus } from "@/lib/aps/automation";
import { convertDrawings } from "@/lib/aps/convert";
import { checkForma, registerHooks } from "@/lib/aps/forma-sync";
import { publishLibrary } from "@/lib/aps/library";
import { populateCommunity } from "@/lib/aps/populate";
import { provisionCommunity } from "@/lib/aps/provision";
import { accessToken } from "@/lib/aps/session";
import { DATA_TAG } from "@/lib/library";

async function withToken(fn: (token: string) => Promise<CheckResult>): Promise<CheckResult> {
  try {
    return await fn(await accessToken());
  } catch (e) {
    return { ok: false, summary: {}, calls: [], error: (e as Error).message };
  }
}

const bad = (error: string): CheckResult => ({ ok: false, summary: {}, calls: [], error });
const isProject = (p: string) => /^b\.[0-9a-f-]{36}$/i.test(p);
const isFolder = (f: string) => f.startsWith("urn:adsk.wipprod:fs.folder:");

export async function runS1(match: string) {
  return withToken((t) => s1(t, match.trim().slice(0, 100)));
}

export async function listFolders(hub: string, project: string) {
  if (!isProject(project)) return bad("That doesn't look like a project ID (b.<guid>).");
  return withToken((t) => folders(t, hub, project));
}

export async function runS2(project: string, folder: string) {
  if (!isProject(project) || !isFolder(folder)) return bad("Pick a project and a test folder first.");
  return withToken((t) => s2(t, project, folder));
}

async function siteOrigin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

export async function runS3(project: string, folder: string) {
  if (!isProject(project) || !isFolder(folder)) return bad("Pick a project and a test folder first.");
  const origin = await siteOrigin();
  return withToken((t) => s3(t, project, folder, origin));
}

export async function provisionFolders(hub: string, project: string, dryRun: boolean) {
  if (!isProject(project) || !hub.startsWith("b.")) return bad("Pick a project in step 1 first.");
  return withToken((t) => provisionCommunity(t, hub, project, dryRun));
}

export async function fillSample(hub: string, project: string, dryRun: boolean) {
  if (!isProject(project) || !hub.startsWith("b.")) return bad("Pick a project in step 1 first.");
  const origin = await siteOrigin();
  const r = await withToken((t) => populateCommunity(t, hub, project, origin, dryRun));
  if (r.ok) updateTag(DATA_TAG); // the community page links to the files it just recorded
  return r;
}

export async function publishPlanLibrary(hub: string, project: string, dryRun: boolean) {
  if (!isProject(project) || !hub.startsWith("b.")) return bad("Pick a project in step 1 first.");
  const origin = await siteOrigin();
  const r = await withToken((t) => publishLibrary(t, hub, project, origin, dryRun));
  if (!dryRun && r.ok) updateTag(DATA_TAG); // plan pages pick up the new Forma links
  return r;
}

export async function cloudAutocad() {
  try {
    return { ok: true, summary: await automationStatus(), calls: [] } as CheckResult;
  } catch (e) {
    return bad((e as Error).message);
  }
}

export async function convertToDwg(dryRun: boolean, plan?: string) {
  const code = plan?.trim().slice(0, 12) || undefined;
  const r = await withToken((t) => convertDrawings(t, { dryRun, plan: code }));
  if (!dryRun && r.ok) updateTag(DATA_TAG); // plan pages and community pages name the DWGs
  return r;
}

export async function turnOnUpdates() {
  const origin = await siteOrigin();
  return withToken((t) => registerHooks(t, `${origin}/api/forma/hook`));
}

export async function checkFormaNow() {
  const origin = await siteOrigin();
  const r = await withToken((t) => checkForma(t, { origin }));
  if (r.ok) updateTag(DATA_TAG);
  return r;
}
