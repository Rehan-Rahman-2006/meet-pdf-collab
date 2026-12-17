import { NextResponse } from "next/server";
import { AUTH_COOKIE_NAME } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST() {
  const resp = NextResponse.json({ ok: true });
  resp.cookies.delete(AUTH_COOKIE_NAME);
  return resp;
}
