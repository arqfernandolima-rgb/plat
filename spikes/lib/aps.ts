// Shared helpers for the Phase 0 spikes: .env loading, 3-legged OAuth with a local callback, a small fetch
// wrapper that logs every call (never the token), and result files in spikes/out/.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SPIKES = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT = resolve(SPIKES, "..");
export const BASE = "https://developer.api.autodesk.com";
const TOKEN_FILE = join(ROOT, ".token.json");
const SCOPES = "data:read data:write data:create account:read account:write";

// ---------------------------------------------------------------- env
export function loadEnv(): Record<string, string> {
  const file = join(ROOT, ".env");
  if (!existsSync(file)) throw new Error(`Missing ${file}. Copy .env.example to .env and fill in the APS values.`);
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*([^#]*)/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return process.env as Record<string, string>;
}

export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is empty in .env (run S1 to find it).`);
  return v;
}

/** Docs/Admin APIs want the bare GUID; Data Management wants "b.<guid>". */
export const bare = (id: string) => id.replace(/^b\./, "");
export const withB = (id: string) => (id.startsWith("b.") ? id : `b.${id}`);
export const enc = encodeURIComponent;

// ---------------------------------------------------------------- results
const runLog: unknown[] = [];

export function record(entry: Record<string, unknown>) {
  runLog.push({ at: new Date().toISOString(), ...entry });
}

export function saveRun(spike: string, summary: Record<string, unknown>) {
  const dir = join(SPIKES, "out");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${spike}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ spike, summary, calls: runLog }, null, 2));
  console.log(`\nRun log: ${file}`);
  return file;
}

export function saveOut(name: string, data: unknown) {
  const dir = join(SPIKES, "out");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), JSON.stringify(data, null, 2));
}

export function readOut<T>(name: string): T | undefined {
  const file = join(SPIKES, "out", name);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
}

// ---------------------------------------------------------------- auth (3-legged, authorization code)
type Token = { access_token: string; refresh_token: string; expires_at: number };

function basicAuth() {
  return "Basic " + Buffer.from(`${need("APS_CLIENT_ID")}:${need("APS_CLIENT_SECRET")}`).toString("base64");
}

async function tokenRequest(body: Record<string, string>): Promise<Token> {
  const res = await fetch(`${BASE}/authentication/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: basicAuth() },
    body: new URLSearchParams(body),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Token request failed ${res.status}: ${json.error ?? ""} ${json.error_description ?? ""}`);
  const t = { access_token: json.access_token, refresh_token: json.refresh_token, expires_at: Date.now() + json.expires_in * 1000 };
  writeFileSync(TOKEN_FILE, JSON.stringify(t));
  return t;
}

function openBrowser(url: string) {
  // No shell: cmd.exe would mangle the & and % in the URL.
  if (process.platform === "win32") execFile("rundll32", ["url.dll,FileProtocolHandler", url], () => undefined);
  else execFile(process.platform === "darwin" ? "open" : "xdg-open", [url], () => undefined);
}

/** Query string with %20 for spaces (not "+"), which the Autodesk sign-in expects. */
const query = (o: Record<string, string>) =>
  Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");

async function login(): Promise<Token> {
  const redirect = need("APS_CALLBACK_URL");
  const { port, pathname } = new URL(redirect);
  const state = randomBytes(16).toString("hex"); // required by /authorize; checked on the way back
  const url = `${BASE}/authentication/v2/authorize?` + query({
    response_type: "code", client_id: need("APS_CLIENT_ID"), redirect_uri: redirect, scope: SCOPES, state,
  });
  const code = await new Promise<string>((ok, fail) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", redirect);
      if (u.pathname !== pathname) return void res.writeHead(404).end();
      const c = u.searchParams.get("code");
      const err = u.searchParams.get("error");
      const problem = err ? `${err}: ${u.searchParams.get("error_description") ?? ""}`
        : u.searchParams.get("state") !== state ? "state mismatch (an old sign-in tab?)" : !c ? "no code returned" : "";
      res.writeHead(200, { "Content-Type": "text/html" }).end(problem
        ? `<p>Sign-in failed: ${problem.replace(/</g, "&lt;")}</p><p>Check the terminal.</p>`
        : "<p>Signed in. You can close this tab and go back to the terminal.</p>");
      server.close();
      problem ? fail(new Error(`Sign-in failed: ${problem}`)) : ok(c!);
    }).listen(Number(port || 80));
    console.log(`Opening the Autodesk sign-in page. If it doesn't open, paste this into your browser:\n${url}\n`);
    openBrowser(url);
  });
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirect });
}

let cached: Token | undefined;

export async function token(): Promise<string> {
  if (!cached && existsSync(TOKEN_FILE)) cached = JSON.parse(readFileSync(TOKEN_FILE, "utf8"));
  if (cached && cached.expires_at - Date.now() > 60_000) return cached.access_token;
  if (cached?.refresh_token) {
    try {
      cached = await tokenRequest({ grant_type: "refresh_token", refresh_token: cached.refresh_token, scope: SCOPES });
      return cached.access_token;
    } catch (e) {
      console.log(`Refresh failed (${(e as Error).message}); signing in again.`);
    }
  }
  cached = await login();
  return cached.access_token;
}

// ---------------------------------------------------------------- calls
export type ApiResult = { status: number; ok: boolean; json: any; ms: number };

/** Calls an APS endpoint, logs method/path/status/time, never the token. Does not throw on HTTP errors. */
export async function api(method: string, path: string, body?: unknown, contentType = "application/json"): Promise<ApiResult> {
  const t0 = Date.now();
  const res = await fetch(path.startsWith("http") ? path : BASE + path, {
    method,
    headers: { Authorization: `Bearer ${await token()}`, ...(body !== undefined ? { "Content-Type": contentType } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = text;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  const ms = Date.now() - t0;
  record({ method, path: path.replace(BASE, ""), status: res.status, ms, response: res.ok ? undefined : json });
  console.log(`${res.ok ? "  ok " : "  ERR"} ${res.status} ${method} ${path.replace(BASE, "").slice(0, 110)} (${ms} ms)`);
  return { status: res.status, ok: res.ok, json, ms };
}

export async function must(method: string, path: string, body?: unknown, contentType?: string) {
  const r = await api(method, path, body, contentType);
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${JSON.stringify(r.json).slice(0, 600)}`);
  return r.json;
}

/** Follows JSON:API "links.next" pagination and returns all data items. */
export async function all(path: string): Promise<any[]> {
  const out: any[] = [];
  let next: string | undefined = path;
  while (next) {
    const j: any = await must("GET", next);
    out.push(...(j.data ?? []));
    next = j.links?.next?.href;
  }
  return out;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
