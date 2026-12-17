import { NextRequest, NextResponse } from "next/server";
import { getAuthUserFromRequest } from "@/lib/auth";
import {
  checkPendingAdmission,
  checkRateLimit,
  getRoomAccessPreview,
  isValidId,
  requestRoomEntry,
} from "@/lib/roomStore";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> }
) {
  const { roomId } = await context.params;
  if (!isValidId(roomId)) {
    return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
  }

  const user = getAuthUserFromRequest(request);
  if (!user) {
    return NextResponse.json(
      { error: "Google authentication required" },
      { status: 401 }
    );
  }

  const participantId = request.nextUrl.searchParams.get("participantId")?.trim();
  const requestToken = request.nextUrl.searchParams.get("requestToken")?.trim();

  if (participantId && requestToken) {
    const result = checkPendingAdmission(roomId, participantId, requestToken);
    if (!result) {
      return NextResponse.json({ error: "Invalid join request" }, { status: 404 });
    }
    return NextResponse.json(result);
  }

  return NextResponse.json(getRoomAccessPreview(roomId, user));
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> }
) {
  try {
    const { roomId } = await context.params;
    const user = getAuthUserFromRequest(request);
    if (!user) {
      return NextResponse.json(
        { error: "Google Sign-In is required before entering a meeting." },
        { status: 401 }
      );
    }

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

    if (!checkRateLimit(`session:${ip}:${user.sub}`, 40, 60_000)) {
      return NextResponse.json(
        { error: "Too many join requests. Try again shortly." },
        { status: 429 }
      );
    }

    const body = (await request.json()) as { participantId?: string };
    const participantId = (body.participantId ?? "").trim();

    const result = requestRoomEntry(roomId, participantId, user);
    if (result.status === "error") {
      return NextResponse.json(
        { error: result.error },
        { status: result.httpStatus }
      );
    }

    return NextResponse.json(result);
  } catch {
    return NextResponse.json(
      { error: "Invalid session request" },
      { status: 400 }
    );
  }
}
