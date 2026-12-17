import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  OAUTH_STATE_COOKIE,
  buildGoogleAuthUrl,
  isGoogleOAuthConfigured,
  sanitizeNextPath,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const nextPath = sanitizeNextPath(request.nextUrl.searchParams.get("next"));
  const isMobile = request.nextUrl.searchParams.get("mobile") === "1";

  if (!isGoogleOAuthConfigured()) {
    if (isMobile) {
      return NextResponse.redirect("meetpdf://auth?error=google_not_configured");
    }
    const redirectUrl = new URL(nextPath, request.url);
    redirectUrl.searchParams.set("authError", "google_not_configured");
    return NextResponse.redirect(redirectUrl);
  }

  const origin =
    process.env.NEXT_PUBLIC_BASE_URL?.trim() || request.nextUrl.origin;
  const redirectUri = `${origin}/api/auth/google/callback`;
  const stateNonce = crypto.randomBytes(24).toString("hex");
  const authUrl = buildGoogleAuthUrl(redirectUri, stateNonce);

  if (!authUrl) {
    return NextResponse.json(
      { error: "Google OAuth is not configured" },
      { status: 503 }
    );
  }

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(
    OAUTH_STATE_COOKIE,
    JSON.stringify({ state: stateNonce, next: nextPath, mobile: isMobile }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      path: "/",
      maxAge: 600,
    }
  );
  return response;
}
