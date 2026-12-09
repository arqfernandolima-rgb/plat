// The Autodesk sign-in Plat keeps on the server for work nobody is on the page for (Forma webhooks): the latest
// session of whoever signed in, sealed like the cookie (AES-GCM, key from the APS client secret) in
// service_tokens, which only the secret key can read. Refresh tokens are single-use, so the cookie and this copy
// share one chain: whoever refreshes writes the new pair here, and the cookie falls back to it when its own refresh
// token was already spent (session.ts accessToken).
import "server-only";
import { serviceDb } from "./db";
import { SCOPES, type Session, seal, tokenRequest, unseal } from "./session";

const ID = "aps";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function loadServiceSession(): Promise<{ session: Session; updatedAt: string } | undefined> {
  let d;
  try { d = serviceDb(); } catch { return undefined; }
  const res = await fetch(`${d.url}/rest/v1/service_tokens?select=sealed,updated_at&id=eq.${ID}`, { headers: d.auth, cache: "no-store" });
  if (!res.ok) return undefined;
  const [row] = (await res.json()) as { sealed: string; updated_at: string }[];
  const session = row ? unseal(row.sealed) : undefined;
  return session ? { session, updatedAt: row.updated_at } : undefined;
}

export async function saveServiceSession(s: Session): Promise<void> {
  let d;
  try { d = serviceDb(); } catch { return; } // no secret key: the site runs without background work
  await fetch(`${d.url}/rest/v1/service_tokens?on_conflict=id`, {
    method: "POST",
    headers: { ...d.headers, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id: ID, sealed: seal(s), user_name: s.user ?? null, updated_at: new Date().toISOString() }),
    cache: "no-store",
  }).catch(() => null);
}

/** A fresh access token from the stored session, refreshing (and storing the new pair) when it is about to expire. */
export async function serviceAccessToken(): Promise<{ token: string; user?: string }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const stored = await loadServiceSession();
    if (!stored) throw new Error("No stored Autodesk sign-in: sign in to Plat once so Forma updates can be read.");
    const s = stored.session;
    if (s.expires_at - Date.now() > 120_000) return { token: s.access_token, user: s.user };
    try {
      const fresh = { ...(await tokenRequest({ grant_type: "refresh_token", refresh_token: s.refresh_token, scope: SCOPES })), user: s.user };
      await saveServiceSession(fresh);
      return { token: fresh.access_token, user: fresh.user };
    } catch (e) {
      // another request may have refreshed the same pair a moment ago: read it again once
      if (attempt === 0) { await sleep(1500); continue; }
      throw new Error(`The stored Autodesk sign-in has run out (${(e as Error).message}). Sign in to Plat again.`);
    }
  }
  throw new Error("No usable Autodesk sign-in.");
}
