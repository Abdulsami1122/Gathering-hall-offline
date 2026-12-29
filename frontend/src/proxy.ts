import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  // Marker set by lib/session.ts; "auth_token" keeps sessions from before it working
  const token = request.cookies.get("gh_session")?.value || request.cookies.get("auth_token")?.value;

  // Root redirect
  if (url.pathname === "/") {
    if (token) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
    return NextResponse.next();
  }

  const isOwnerDashboardPath = url.pathname.startsWith("/dashboard");

  if (!isOwnerDashboardPath) {
    return NextResponse.next();
  }

  if (!token) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirectTo", url.pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export default proxy;

export const config = {
  matcher: ["/", "/dashboard/:path*"],
};
