// Plat's database with the secret key, for server code that writes: rows read past the cache, database functions,
// and files in the public storage bucket (renderings/).
import "server-only";

export function serviceDb() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("This needs SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY on the server.");
  const auth: Record<string, string> = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { url, auth, headers: { ...auth, "Content-Type": "application/json" } };
}

/** Rows from a table or view, uncached. */
export async function serviceRows<T>(path: string): Promise<T[]> {
  const d = serviceDb();
  const res = await fetch(`${d.url}/rest/v1/${path}`, { headers: d.auth, cache: "no-store" });
  if (!res.ok) throw new Error(`Supabase ${res.status} reading ${path.split("?")[0]}: ${(await res.text()).slice(0, 160)}`);
  return res.json();
}

/** A database function that takes one jsonb argument `p`. */
export async function rpc<T = unknown>(fn: string, p: Record<string, unknown>): Promise<T> {
  const d = serviceDb();
  const res = await fetch(`${d.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: d.headers, body: JSON.stringify({ p }), cache: "no-store" });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error(j?.message ?? `Supabase ${res.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j as T;
}

/** Stores a file in the public bucket and returns its public URL. */
export async function storeFile(path: string, body: Blob | Buffer, type: string) {
  const d = serviceDb();
  const res = await fetch(`${d.url}/storage/v1/object/renderings/${path}`, {
    method: "POST", headers: { ...d.auth, "Content-Type": type, "x-upsert": "true" }, body: body as BodyInit, cache: "no-store",
  });
  if (!res.ok) throw new Error(`Storing ${path} failed: ${(await res.text()).slice(0, 160)}`);
  return `${d.url}/storage/v1/object/public/renderings/${path}`;
}
