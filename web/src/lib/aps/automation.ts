// Automation API for AutoCAD (APS Design Automation v3): cloud AutoCAD that turns Plat's DXFs into real DWGs and
// reads new DWG versions back as DXF, so the drawing reader (lib/plan-intake.ts) works on whatever was saved in Forma.
// One activity, "PlatConvert", runs accoreconsole on the input drawing with a script passed in each work item:
//   to DWG:  SAVEAS 2018 result.dwg        to DXF:  DXFOUT result.dxf
// The app's own (2-legged, code:all) token drives it; Forma files come and go through signed S3 URLs.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS payloads are read loosely on purpose */
import "server-only";
import { serviceDb, storeFile } from "./db";
import { APS } from "./session";

const DA = `${APS}/da/us-east/v3`;
const ACTIVITY = "PlatConvert";
const ALIAS = "plat";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let app: { token: string; exp: number } | undefined;

/** The APS app's own token (client credentials), for the Automation API only. */
async function appToken(): Promise<string> {
  if (app && app.exp - Date.now() > 120_000) return app.token;
  const id = process.env.APS_CLIENT_ID, secret = process.env.APS_CLIENT_SECRET;
  if (!id || !secret) throw new Error("APS_CLIENT_ID and APS_CLIENT_SECRET are not set on the server.");
  const res = await fetch(`${APS}/authentication/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64") },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "code:all" }),
    cache: "no-store",
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Automation API token failed (${res.status}): ${j.error ?? ""} ${j.error_description ?? ""}`.trim());
  app = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return app.token;
}

async function da(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; json: any }> {
  const res = await fetch(`${DA}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await appToken()}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const text = await res.text();
  let json: any = text;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep the text */ }
  return { ok: res.ok, status: res.status, json };
}

async function must(method: string, path: string, body?: unknown) {
  const r = await da(method, path, body);
  if (!r.ok) throw new Error(`Automation API ${method} ${path} returned ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
  return r.json;
}

/** The newest AutoCAD engine the service offers (Autodesk.AutoCAD+25_1 and so on). */
async function latestEngine(): Promise<string> {
  const ids: string[] = [];
  let page: string | undefined;
  do {
    const j = await must("GET", `/engines${page ? `?page=${encodeURIComponent(page)}` : ""}`);
    ids.push(...(j.data ?? []));
    page = j.paginationToken || undefined;
  } while (page);
  const acad = ids.map((id) => ({ id, m: id.match(/^Autodesk\.AutoCAD\+(\d+)_(\d+)$/) }))
    .filter((x) => x.m).sort((a, b) => Number(b.m![1]) - Number(a.m![1]) || Number(b.m![2]) - Number(a.m![2]));
  if (!acad.length) throw new Error("The Automation API lists no AutoCAD engine for this app.");
  return acad[0].id;
}

let activityId: string | undefined;

/** Creates the PlatConvert activity and its alias once; returns the id work items use (nickname.PlatConvert+plat). */
export async function ensureActivity(): Promise<{ id: string; engine?: string; created: boolean }> {
  if (activityId) return { id: activityId, created: false };
  const nickname: string = await must("GET", "/forgeapps/me");
  const id = `${nickname}.${ACTIVITY}+${ALIAS}`;
  if ((await da("GET", `/activities/${encodeURIComponent(id)}`)).ok) {
    activityId = id;
    return { id, created: false };
  }
  const engine = await latestEngine();
  const made = await da("POST", "/activities", {
    id: ACTIVITY, engine, description: "Plat: open a drawing and save it in another format (script per work item)",
    commandLine: [`$(engine.path)\\accoreconsole.exe /i "$(args[input].path)" /s "$(args[script].path)"`],
    parameters: {
      input: { verb: "get", localName: "input.dwg", required: true, description: "Drawing to open (DWG or DXF)" },
      script: { verb: "get", localName: "convert.scr", required: true, description: "AutoCAD script" },
      result: { verb: "put", localName: "result.dwg", required: true, description: "The saved drawing" },
    },
  });
  if (!made.ok && made.status !== 409) throw new Error(`Couldn't create the activity (${made.status}): ${JSON.stringify(made.json).slice(0, 300)}`);
  const alias = await da("POST", `/activities/${ACTIVITY}/aliases`, { id: ALIAS, version: Number(made.json?.version ?? 1) });
  if (!alias.ok && alias.status !== 409) throw new Error(`Couldn't create the activity alias (${alias.status}): ${JSON.stringify(alias.json).slice(0, 300)}`);
  activityId = id;
  return { id, engine, created: true };
}

export type Target = "dwg" | "dxf";
const SCRIPTS: Record<Target, string> = {
  // LISP, so the answers can't be misread as more input; the file goes next to the input (the work item's folder).
  // SAVEAS asks for the format, then the name
  dwg: '(command "_.SAVEAS" "2018" (strcat (getvar "DWGPREFIX") "result.dwg"))\n',
  // DXFOUT asks for the name, then the precision (16 = full), and writes the current version as ASCII
  dxf: '(command "_.DXFOUT" (strcat (getvar "DWGPREFIX") "result.dxf") "16")\n',
};

export type WorkItem = { id: string; status: string; seconds: number; report?: string };

/**
 * Opens `inputUrl` (a signed download) in cloud AutoCAD and PUTs it, saved as `to`, at `resultUrl` (a signed upload).
 * `before` runs first (script lines, for the dev console's simulated edits). Waits until the work item ends or
 * `timeoutMs` passes.
 */
export async function convert(inputUrl: string, from: Target, to: Target, resultUrl: string, timeoutMs = 150_000,
  before = ""): Promise<WorkItem> {
  const { id: activity } = await ensureActivity();
  const t0 = Date.now();
  // The script goes in as a file AutoCAD downloads like the drawing (a data: URL reached the console garbled), from
  // Plat's storage bucket for the length of the work item. Windows line ends, as accoreconsole expects.
  const path = `da-scripts/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.scr`;
  const script = await storeFile(path, Buffer.from((before + SCRIPTS[to]).replace(/\r?\n/g, "\r\n")), "text/plain");
  try {
    const w = await must("POST", "/workitems", {
      activityId: activity,
      arguments: {
        input: { url: inputUrl, localName: `input.${from}` },
        script: { url: script, localName: "convert.scr" },
        result: { verb: "put", url: resultUrl, localName: `result.${to}` },
      },
    });
    let status: string = w.status;
    let report: string | undefined;
    while (["pending", "inprogress"].includes(status) && Date.now() - t0 < timeoutMs) {
      await sleep(3000);
      const s = await must("GET", `/workitems/${w.id}`);
      status = s.status;
      report = s.reportUrl;
    }
    return { id: w.id, status, seconds: Math.round((Date.now() - t0) / 1000), report };
  } finally {
    const d = serviceDb();
    await fetch(`${d.url}/storage/v1/object/renderings/${path}`, { method: "DELETE", headers: d.auth, cache: "no-store" }).catch(() => null);
  }
}

/** AutoCAD's console output from a work item's report (without the timing summary at its end), to explain a failure;
 * the full report is logged as [plat-automation]. */
export async function reportTail(url: string | undefined, chars = 600): Promise<string> {
  if (!url) return "";
  const res = await fetch(url, { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return "";
  const text = await res.text();
  // From the script phase on, without the font substitutions and the timing JSON at the end
  const from = Math.max(0, text.indexOf("Start script phase"));
  const lines = text.slice(from).split(/\r?\n/)
    .filter((l) => l.trim() && !/^\s*[{}"\]]/.test(l) && !/"time[A-Z]/.test(l) && !/Substituting \[/.test(l))
    .map((l) => l.replace(/^\[[^\]]+\]\s*/, "").replace(/https:\/\/\S+/g, "<url>"));
  const tail = lines.join(" | ").slice(-3000);
  // In pieces, so each log line stays readable in the log viewer
  for (let i = 0; i < tail.length; i += 1200) console.log(`[plat-automation] ${tail.slice(i, i + 1200)}`);
  return lines.filter((l) => !/^(Download|Starting|Processing|Phase)/i.test(l)).join(" | ").slice(-chars);
}

/** For the setup page: the app's nickname, the engine and whether the activity is ready. */
export async function automationStatus() {
  const nickname: string = await must("GET", "/forgeapps/me");
  const a = await ensureActivity();
  return { nickname, activity: a.id, engine: a.engine ?? null, createdNow: a.created };
}
