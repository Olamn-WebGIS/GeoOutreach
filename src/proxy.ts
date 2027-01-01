import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  if (
    request.nextUrl.pathname === "/login"
    || request.nextUrl.pathname === "/api/auth/login"
    || request.nextUrl.pathname === "/api/webhooks/zoho"
    || request.nextUrl.pathname === "/api/webhooks/gmail"
    || request.nextUrl.pathname === "/api/gmail/watch"
    || request.nextUrl.pathname === "/api/discover/run-batch"
    || request.nextUrl.pathname === "/api/followups/generate"
    || request.nextUrl.pathname === "/manifest.webmanifest"
    || request.nextUrl.pathname === "/sw.js"
    || request.nextUrl.pathname === "/icon.svg"
    || request.nextUrl.pathname === "/icon-192.png"
    || request.nextUrl.pathname === "/icon-512.png"
    || request.nextUrl.pathname === "/apple-touch-icon.png"
  ) {
    return NextResponse.next();
  }
  const username = process.env.BASIC_AUTH_USERNAME;
  const password = process.env.BASIC_AUTH_PASSWORD;
  if (!username || !password) return NextResponse.next();

  const authorization = request.headers.get("authorization");
  const expected = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const session = request.cookies.get("geooutreach_session")?.value;
  if (session === Buffer.from(`${username}:${password}`).toString("base64")) return NextResponse.next();
  if (authorization === expected) return NextResponse.next();

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
