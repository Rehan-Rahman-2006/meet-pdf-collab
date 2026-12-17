import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  AUTH_COOKIE_NAME,
  isLocalDevLoginAllowed,
  signAuthUser,
} from "@/lib/auth";
import type { AuthUser } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isLocalDevLoginAllowed(request)) {
    return NextResponse.json(
      { error: "Google Sign-In is required." },
      { status: 403 }
    );
  }

  try {
    const body = (await request.json()) as { name?: string; email?: string };
    const cleanName = (body.name ?? "Local Tester").trim().slice(0, 64) || "Local Tester";
    const cleanEmail = (body.email ?? "").trim().slice(0, 120);
    const email =
      cleanEmail && cleanEmail.includes("@")
        ? cleanEmail
        : `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, "") || "user"}@local.dev`;

    const user: AuthUser = {
      sub: `dev:${crypto.createHash("sha256").update(email).digest("hex").slice(0, 16)}`,
      email,
      name: cleanName,
      provider: "dev",
    };

    const signed = signAuthUser(user);
    const resp = NextResponse.json({ user });
    resp.cookies.set(AUTH_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60,
    });
    return resp;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
