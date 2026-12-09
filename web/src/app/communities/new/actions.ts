"use server";

import { updateTag } from "next/cache";
import { headers } from "next/headers";
import { type CheckResult } from "@/lib/aps/checks";
import { registerHooks } from "@/lib/aps/forma-sync";
import {
  copyModels, createProject, formaOptions, loadCommunity, onboardRpc, projectReady, setupFolders, STATES,
} from "@/lib/aps/onboard";
import { accessToken, readSession } from "@/lib/aps/session";
import { makeCommunityPicture } from "@/lib/community-picture";
import { DATA_TAG, getLibrary } from "@/lib/library";

export type Step = { ok: boolean; message: string; summary?: Record<string, unknown> };

const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
const fail = (message: string): Step => ({ ok: false, message });
const fromCheck = (r: CheckResult, ok: string): Step =>
  r.ok ? { ok: true, message: ok, summary: r.summary } : { ok: false, message: r.error ?? "Forma said no.", summary: r.summary };

async function withToken(fn: (token: string) => Promise<Step>): Promise<Step> {
  try {
    return await fn(await accessToken());
  } catch (e) {
    return fail((e as Error).message);
  }
}

async function siteOrigin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

export type CommunityForm = {
  id?: string; name: string; code: string; division: string; address_line: string; city: string; state: string;
  postal_code: string; latitude: string; longitude: string; lots_planned: string; models: string[]; project_name: string;
};

/** Saves the community and its picked models (step 1 and 2 of the wizard). */
export async function saveCommunity(f: CommunityForm): Promise<Step & { id?: string; slug?: string }> {
  if (!(await readSession())) return fail("Sign in with Autodesk first (Forma setup page).");
  const name = f.name.trim().slice(0, 80);
  const code = f.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (name.length < 3) return fail("Give the community a name.");
  if (code.length < 3) return fail("Give it a short code of 3 to 6 letters, used in file names.");
  if (!STATES[f.state]) return fail("Pick a state.");
  if (f.lots_planned && !/^\d{1,5}$/.test(f.lots_planned)) return fail("Planned lots is a whole number.");
  for (const v of [f.latitude, f.longitude]) if (v && !/^-?\d{1,3}(\.\d+)?$/.test(v)) return fail("Latitude and longitude are decimal degrees.");
  const { templates } = await getLibrary();
  const models = [...new Set(f.models)].filter((m) => templates.some((t) => t.plan_code === m && t.status !== "retired"));
  if (!models.length) return fail("Pick at least one model.");
  try {
    const r = await onboardRpc({
      action: "save", id: f.id && isId(f.id) ? f.id : null, name, code, division: f.division,
      address_line: f.address_line.trim().slice(0, 120), city: f.city.trim().slice(0, 60), state: f.state,
      postal_code: f.postal_code.trim().slice(0, 10), latitude: f.latitude, longitude: f.longitude,
      timezone: STATES[f.state].tz, lots_planned: f.lots_planned, models,
      project_name: (f.project_name.trim() || `Plat - ${name} - ${f.state}`).slice(0, 120),
    });
    updateTag(DATA_TAG); // the community shows up on Communities as being onboarded
    return { ok: true, message: `Saved ${name}.`, id: r.id, slug: r.slug };
  } catch (e) {
    return fail((e as Error).message);
  }
}

export async function loadOptions(): Promise<Step> {
  return withToken(async (t) => fromCheck(await formaOptions(t), "Found the hubs and templates."));
}

export async function runCreateProject(id: string, hub: string, template: string | null): Promise<Step> {
  if (!isId(id) || !/^b\.[0-9a-f-]{36}$/i.test(hub)) return fail("Pick a hub.");
  if (template && !/^[0-9a-f-]{36}$/i.test(template)) return fail("That template id looks wrong.");
  return withToken(async (t) => {
    const r = await createProject(t, id, hub, template);
    if (r.ok) updateTag(DATA_TAG);
    return fromCheck(r, "Project created.");
  });
}

export async function runProjectReady(id: string): Promise<Step> {
  if (!isId(id)) return fail("No community.");
  return withToken(async (t) => fromCheck(await projectReady(t, id), "Checked the project."));
}

export async function runFolders(id: string): Promise<Step> {
  if (!isId(id)) return fail("No community.");
  return withToken(async (t) => fromCheck(await setupFolders(t, id), "Folders and attributes are set up."));
}

export async function runModels(id: string): Promise<Step> {
  if (!isId(id)) return fail("No community.");
  const origin = await siteOrigin();
  return withToken(async (t) => fromCheck(await copyModels(t, id, origin), "Models copied."));
}

export async function runPicture(id: string): Promise<Step> {
  if (!isId(id)) return fail("No community.");
  if (!(await readSession())) return fail("Sign in with Autodesk first (Forma setup page).");
  try {
    const c = await loadCommunity(id);
    const r = await makeCommunityPicture(c.slug);
    if (r.ok) updateTag(DATA_TAG);
    return { ok: r.ok, message: r.message, summary: r.url ? { url: r.url } : undefined };
  } catch (e) {
    return fail((e as Error).message);
  }
}

export async function runFinish(id: string): Promise<Step> {
  if (!isId(id)) return fail("No community.");
  const session = await readSession();
  if (!session) return fail("Sign in with Autodesk first (Forma setup page).");
  try {
    const r = await onboardRpc({ action: "done", id, actor: session.user ?? "Plat" });
    // the new project gets its Forma webhook, so versions saved there come back to Plat (same as Forma setup, step 9)
    const hooks = await registerHooks(await accessToken(), `${await siteOrigin()}/api/forma/hook`).catch(() => null);
    updateTag(DATA_TAG);
    return { ok: true, message: hooks?.ok ? "Onboarded; new versions saved in Forma come back to Plat." : "Onboarded.",
      summary: { slug: r.slug } };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** A new made-up picture for a community already in Forma (from its page). */
export async function newPicture(slug: string): Promise<Step> {
  if (!/^[a-z0-9-]{2,80}$/.test(slug)) return fail("No community.");
  if (!(await readSession())) return fail("Sign in with Autodesk (Forma setup page) to make a picture.");
  const r = await makeCommunityPicture(slug);
  if (r.ok) updateTag(DATA_TAG);
  return { ok: r.ok, message: r.message };
}
