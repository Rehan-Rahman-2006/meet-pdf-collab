import { NextRequest, NextResponse } from "next/server";
import {
  getAuthUserFromRequest,
  isGoogleOAuthConfigured,
  isLocalDevLoginAllowed,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const user = getAuthUserFromRequest(request);
  return NextResponse.json({
    user,
    googleConfigured: isGoogleOAuthConfigured(),
    devLoginAllowed: isLocalDevLoginAllowed(request),
  });
}
