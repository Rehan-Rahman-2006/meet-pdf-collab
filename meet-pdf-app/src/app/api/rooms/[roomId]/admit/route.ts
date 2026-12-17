import { NextRequest, NextResponse } from "next/server";
import { getAuthUserFromRequest } from "@/lib/auth";
import {
  isValidId,
  resolveJoinRequest,
  verifySessionToken,
} from "@/lib/roomStore";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> }
) {
  try {
    const { roomId } = await context.params;
    const user = getAuthUserFromRequest(request);
    const sessionToken = request.headers.get("x-meet-session")?.trim();

    if (!isValidId(roomId)) {
      return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
    }

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const session = verifySessionToken(sessionToken, roomId);
    if (!session || session.userId !== user.sub) {
      return NextResponse.json({ error: "Unauthorized session" }, { status: 401 });
    }

    const body = (await request.json()) as {
      participantId?: string;
      action?: "admit" | "deny";
    };

    const targetPid = (body.participantId ?? "").trim();
    const action = body.action;
    if (!isValidId(targetPid) || (action !== "admit" && action !== "deny")) {
      return NextResponse.json({ error: "Invalid admission request" }, { status: 400 });
    }

    const result = resolveJoinRequest(roomId, user.sub, targetPid, action);
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.httpStatus }
      );
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
