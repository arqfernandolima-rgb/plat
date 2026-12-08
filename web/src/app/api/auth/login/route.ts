import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { RETURN_COOKIE, STATE_COOKIE, authorizeUrl } from "@/lib/aps/session";

export async function GET(request: NextRequest) {
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(authorizeUrl(request.nextUrl.origin, state));
  res.cookies.set(STATE_COOKIE, state, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  // Where to land after signing in: a path on this site only (default the Forma setup page).
  const next = request.nextUrl.searchParams.get("next") ?? "";
  if (/^\/(?![\/\\])[\w\-/?=&%.]*$/.test(next)) {
    res.cookies.set(RETURN_COOKIE, next, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  }
  return res;
}
