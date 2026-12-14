import { NextRequest, NextResponse } from "next/server";
import { legacyStoryCreationRedirect } from "@/lib/story-creation-url";

/**
 * Edge middleware cannot open SQLite, so this only checks that a session
 * cookie is present and sends visitors without one to the login page. The
 * pages and every API route still validate the session on the Node runtime.
 */
const SESSION_COOKIE = "sb_session";
const PROTECTED_PREFIXES = [
  "/create", "/me", "/inspirations", "/drafts", "/books",
  "/user/books",
  "/family",
];

function isProtected(pathname: string) {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function middleware(request: NextRequest) {
  const url = new URL(request.url);

  if (isProtected(url.pathname) && !request.cookies.get(SESSION_COOKIE)?.value) {
    const login = new URL("/login", url);
    login.searchParams.set("next", `${url.pathname}${url.search}`);
    return NextResponse.redirect(login, 307);
  }

  const destination = legacyStoryCreationRedirect(url);
  if (destination) return NextResponse.redirect(destination, 308);
  if (!isProtected(url.pathname)) return NextResponse.next();
  // Lets the page-level session check send an expired session back here after login.
  const forwarded = new Headers(request.headers);
  forwarded.set("x-storybloom-path", `${url.pathname}${url.search}`);
  return NextResponse.next({ request: { headers: forwarded } });
}

export const config = {
  matcher: ["/", "/en", "/user/books", "/family",
    "/create/:path*", "/me/:path*", "/inspirations/:path*", "/drafts/:path*", "/books/:path*"],
};
