// Forma API console for the signed-in user: Plat setup work and spikes call Forma (APS) with the user's own token,
// through the server, so the browser never sees the token. Only Forma project APIs, only with the console header
// (a cross-site page can't send it without a preflight this route never approves), and every call is logged
// as [plat-console] with method, path and status, never the token or the body.
import { NextResponse, type NextRequest } from "next/server";
import { APS, accessToken } from "@/lib/aps/session";

const ALLOWED = /^\/(construction|data\/v1|project\/v1|bim360\/docs\/v1)\//;

export async function POST(request: NextRequest) {
  if (request.headers.get("x-plat-console") !== "1") return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  let token: string;
  try {
    token = await accessToken();
  } catch {
    return NextResponse.json({ error: "Sign in with Autodesk first." }, { status: 401 });
  }
  const { method = "GET", path = "", body, contentType } = await request.json().catch(() => ({})) as
    { method?: string; path?: string; body?: unknown; contentType?: string };
  if (!ALLOWED.test(path) || /\.\.|[\r\n]/.test(path)) return NextResponse.json({ error: "Path not allowed." }, { status: 400 });
  if (!["GET", "POST", "PATCH", "PUT", "DELETE"].includes(method)) return NextResponse.json({ error: "Method not allowed." }, { status: 400 });
  const t0 = Date.now();
  const res = await fetch(APS + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": contentType ?? "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const text = await res.text();
  let json: unknown = text;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  console.log(`[plat-console] ${method} ${path.split("?")[0].slice(0, 160)} ${res.status} ${Date.now() - t0}ms`);
  return NextResponse.json({ status: res.status, json });
}
