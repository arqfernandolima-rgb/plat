import { NextResponse, type NextRequest } from "next/server";
import { saveServiceSession } from "@/lib/aps/service-session";
import {
  RETURN_COOKIE, SESSION_COOKIE, STATE_COOKIE, callbackUrl, cookieOptions, seal, tokenRequest, userName,
} from "@/lib/aps/session";

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const back = (problem?: string) => {
    const next = request.cookies.get(RETURN_COOKIE)?.value;
    const url = new URL(!problem && next?.startsWith("/") && !next.startsWith("//") ? next : "/admin", request.nextUrl.origin);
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
    await saveServiceSession(session); // the sign-in Forma webhooks use (encrypted, secret key only)
    const res = NextResponse.redirect(back());
    res.cookies.set(SESSION_COOKIE, seal(session), cookieOptions);
    res.cookies.delete(STATE_COOKIE);
    res.cookies.delete(RETURN_COOKIE);
    return res;
  } catch (e) {
    return NextResponse.redirect(back((e as Error).message));
  }
}
