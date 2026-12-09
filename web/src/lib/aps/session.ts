// Autodesk (APS) 3-legged sign-in for the web app. Tokens live in an AES-GCM encrypted, HTTP-only cookie, so the
// browser stores an opaque blob it can't read; only the server decrypts it. The key is derived from the APS client
// secret, which never leaves the server. The latest session is also kept on the server (service-session.ts) for
// Forma webhooks; refresh tokens are single-use, so both share one chain.
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

export const APS = "https://developer.api.autodesk.com";
export const SCOPES = "data:read data:write data:create account:read account:write user-profile:read";
export const SESSION_COOKIE = "plat_aps";
export const STATE_COOKIE = "plat_aps_state";
export const RETURN_COOKIE = "plat_aps_next";
const SESSION_DAYS = 14; // APS refresh tokens last 15 days

export type Session = { access_token: string; refresh_token: string; expires_at: number; user?: string };

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set on the server.`);
  return v;
}

/** Sign-in comes back to the address it started on, so the site works under more than one address (each callback
 * must be registered on the APS app). APS_CALLBACK_URL still wins when it is for this same address, e.g. behind a proxy. */
export const callbackUrl = (origin: string) => {
  const set = process.env.APS_CALLBACK_URL;
  const own = `${origin}/api/auth/callback`;
  try { return set && new URL(set).host === new URL(origin).host ? set : own; } catch { return set || own; }
};

const key = () => createHash("sha256").update(`plat-session:${env("APS_CLIENT_SECRET")}`).digest();

export function seal(s: Session): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(s), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

export function unseal(v: string | undefined): Session | undefined {
  if (!v) return undefined;
  try {
    const raw = Buffer.from(v, "base64url");
    const d = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8"));
  } catch {
    return undefined;
  }
}

export const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: SESSION_DAYS * 86400 };

/** Query string with %20 for spaces, which the Autodesk sign-in expects. */
export const query = (o: Record<string, string>) =>
  Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");

export function authorizeUrl(origin: string, state: string) {
  return `${APS}/authentication/v2/authorize?` + query({
    response_type: "code", client_id: env("APS_CLIENT_ID"), redirect_uri: callbackUrl(origin), scope: SCOPES, state,
  });
}

export async function tokenRequest(body: Record<string, string>): Promise<Session> {
  const res = await fetch(`${APS}/authentication/v2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(`${env("APS_CLIENT_ID")}:${env("APS_CLIENT_SECRET")}`).toString("base64"),
    },
    body: new URLSearchParams(body),
    cache: "no-store",
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Token request failed (${res.status}): ${j.error ?? ""} ${j.error_description ?? ""}`.trim());
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000 };
}

export async function userName(token: string): Promise<string | undefined> {
  const res = await fetch("https://api.userprofile.autodesk.com/userinfo", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!res.ok) return undefined;
  const u = await res.json();
  return u.name || u.email || u.preferred_username;
}

export async function readSession(): Promise<Session | undefined> {
  return unseal((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Access token for a server action, refreshed (and the cookie rewritten) when it's about to expire. */
export async function accessToken(): Promise<string> {
  const jar = await cookies();
  const s = unseal(jar.get(SESSION_COOKIE)?.value);
  if (!s) throw new Error("Sign in with Autodesk first.");
  if (s.expires_at - Date.now() > 60_000) return s.access_token;
  const shared = await import("./service-session");
  // the stored copy may already hold a newer pair (a webhook refreshed it): take it rather than spend ours
  const stored = await shared.loadServiceSession();
  const same = stored && stored.session.user === s.user ? stored.session : undefined;
  if (same && same.expires_at - Date.now() > 60_000) {
    jar.set(SESSION_COOKIE, seal(same), cookieOptions);
    return same.access_token;
  }
  let fresh: Session;
  try {
    fresh = { ...(await tokenRequest({ grant_type: "refresh_token", refresh_token: s.refresh_token, scope: SCOPES })), user: s.user };
  } catch (e) {
    if (!same || same.refresh_token === s.refresh_token) throw e;
    fresh = { ...(await tokenRequest({ grant_type: "refresh_token", refresh_token: same.refresh_token, scope: SCOPES })), user: s.user };
  }
  jar.set(SESSION_COOKIE, seal(fresh), cookieOptions);
  if (!stored || same) await shared.saveServiceSession(fresh);
  return fresh.access_token;
}
