import { NextRequest, NextResponse } from "next/server";
import {
  applyRoomBroadcast,
  checkRateLimit,
  getRoomSnapshot,
  handleRoomSignal,
  isValidId,
  verifySessionToken,
} from "@/lib/roomStore";
import type { P2PSignalMessage, RoomBroadcastMessage } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> }
) {
  const { roomId } = await context.params;
  const sessionToken = request.headers.get("x-meet-session")?.trim();

  if (!isValidId(roomId)) {
    return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
  }
  const session = verifySessionToken(sessionToken, roomId);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json(getRoomSnapshot(roomId, session.userId));
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> }
) {
  try {
    const { roomId } = await context.params;
    if (!isValidId(roomId)) {
      return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
    }

    const body = (await request.json()) as {
      senderId?: string;
      signal?: P2PSignalMessage;
      broadcast?: RoomBroadcastMessage;
      fanout?: boolean;
    };

    const senderId = (body.senderId ?? "").trim();
    const sessionToken = request.headers.get("x-meet-session")?.trim();
    if (!isValidId(senderId)) {
      return NextResponse.json({ error: "Invalid senderId" }, { status: 400 });
    }

    const session = verifySessionToken(sessionToken, roomId, senderId);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (
      body.broadcast?.type === "chat" &&
      !checkRateLimit(`chat:${roomId}:${senderId}`, 40, 60_000)
    ) {
      return NextResponse.json(
        { error: "Chat rate limit exceeded" },
        { status: 429 }
      );
    }

    if (body.signal) {
      const ok = handleRoomSignal(roomId, senderId, body.signal);
      if (!ok) {
        return NextResponse.json(
          { error: "Invalid signal payload" },
          { status: 400 }
        );
      }
    }

    if (body.broadcast) {
      const ok = applyRoomBroadcast(
        roomId,
        senderId,
        body.broadcast,
        body.fanout !== false
      );
      if (!ok) {
        return NextResponse.json(
          { error: "Invalid broadcast payload" },
          { status: 400 }
        );
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Room sync error:", err);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
