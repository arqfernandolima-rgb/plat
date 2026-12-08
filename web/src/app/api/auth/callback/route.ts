import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE, STATE_COOKIE, callbackUrl, cookieOptions, seal, tokenRequest, userName,
} from "@/lib/aps/session";

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const back = (problem?: string) => {
    const url = new URL("/admin", request.nextUrl.origin);
    if (problem) url.searchParams.set("auth_error", problem);
    return url;
  };
  if (p.get("error")) {
    return NextResponse.redirect(back(`${p.get("error")}: ${p.get("error_description") ?? ""}`));
  }
  if (!p.get("state") || p.get("state") !== request.cookies.get(STATE_COOKIE)?.value) {
    return NextResponse.redirect(back("The sign-in expired or came from another tab. Try again."));
  }
  try {
    const session = await tokenRequest({
      grant_type: "authorization_code", code: p.get("code") ?? "", redirect_uri: callbackUrl(request.nextUrl.origin),
    });
    session.user = await userName(session.access_token);
    const res = NextResponse.redirect(back());
    res.cookies.set(SESSION_COOKIE, seal(session), cookieOptions);
    res.cookies.delete(STATE_COOKIE);
    return res;
  } catch (e) {
    return NextResponse.redirect(back((e as Error).message));
  }
}
