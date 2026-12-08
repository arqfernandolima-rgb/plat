import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/aps/session";

export async function GET(request: NextRequest) {
  const res = NextResponse.redirect(new URL("/admin", request.nextUrl.origin));
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
