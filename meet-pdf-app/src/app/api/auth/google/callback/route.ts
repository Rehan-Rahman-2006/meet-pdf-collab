import { NextRequest, NextResponse } from "next/server";
import {
  AUTH_COOKIE_NAME,
  OAUTH_STATE_COOKIE,
  sanitizeNextPath,
  signAuthUser,
} from "@/lib/auth";
import type { AuthUser } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const stateParam = request.nextUrl.searchParams.get("state");
  const oauthError = request.nextUrl.searchParams.get("error");

  const stateCookieRaw = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  let expectedState = "";
  let nextPath = "/";
  let isMobile = false;

  if (stateCookieRaw) {
    try {
      const parsed = JSON.parse(stateCookieRaw) as {
        state?: string;
        next?: string;
        mobile?: boolean;
      };
      expectedState = parsed.state ?? "";
      nextPath = sanitizeNextPath(parsed.next);
      isMobile = Boolean(parsed.mobile);
    } catch {
      expectedState = "";
    }
  }

  const origin =
    process.env.NEXT_PUBLIC_BASE_URL?.trim() || request.nextUrl.origin;

  if (oauthError || !code || !stateParam || !expectedState || stateParam !== expectedState) {
    if (isMobile) {
      const resp = NextResponse.redirect(
        `meetpdf://auth?error=${encodeURIComponent(oauthError || "oauth_failed")}`
      );
      resp.cookies.delete(OAUTH_STATE_COOKIE);
      return resp;
    }
    const errUrl = new URL(nextPath, origin);
    errUrl.searchParams.set("authError", oauthError || "oauth_failed");
    const resp = NextResponse.redirect(errUrl);
    resp.cookies.delete(OAUTH_STATE_COOKIE);
    return resp;
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  const redirectUri = `${origin}/api/auth/google/callback`;

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      throw new Error("Google token exchange failed");
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      throw new Error("Missing Google access_token");
    }

    const userRes = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      }
    );

    if (!userRes.ok) {
      throw new Error("Failed to load Google profile");
    }

    const profile = (await userRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!profile.sub || !profile.email) {
      throw new Error("Incomplete Google profile");
    }

    const authUser: AuthUser = {
      sub: `google:${profile.sub}`,
      email: profile.email,
      name: (profile.name || profile.email.split("@")[0] || "Google User").slice(0, 64),
      picture: profile.picture,
      provider: "google",
    };

    const signed = signAuthUser(authUser);
    if (isMobile) {
      const resp = NextResponse.redirect(
        `meetpdf://auth?token=${encodeURIComponent(signed)}`
      );
      resp.cookies.delete(OAUTH_STATE_COOKIE);
      return resp;
    }

    const successUrl = new URL(nextPath, origin);
    const resp = NextResponse.redirect(successUrl);
    resp.cookies.delete(OAUTH_STATE_COOKIE);
    resp.cookies.set(AUTH_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      path: "/",
      maxAge: 7 * 24 * 60 * 60,
    });
    return resp;
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    if (isMobile) {
      const resp = NextResponse.redirect("meetpdf://auth?error=oauth_exchange_failed");
      resp.cookies.delete(OAUTH_STATE_COOKIE);
      return resp;
    }
    const errUrl = new URL(nextPath, origin);
    errUrl.searchParams.set("authError", "oauth_exchange_failed");
    const resp = NextResponse.redirect(errUrl);
    resp.cookies.delete(OAUTH_STATE_COOKIE);
    return resp;
  }
}
