import { NextRequest, NextResponse } from "next/server";
import { AccessToken } from "livekit-server-sdk";
import {
  checkRateLimit,
  isValidId,
  verifySessionToken,
} from "@/lib/roomStore";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      roomId?: string;
      participantId?: string;
      participantName?: string;
      sessionToken?: string;
    };

    const roomId = (body.roomId ?? "").trim();
    const participantId = (body.participantId ?? "").trim();
    const participantName =
      (body.participantName ?? "Guest").trim().slice(0, 64) || "Guest";
    const sessionToken =
      request.headers.get("x-meet-session")?.trim() ||
      body.sessionToken?.trim();

    if (!isValidId(roomId) || !isValidId(participantId)) {
      return NextResponse.json(
        { error: "Invalid roomId or participantId" },
        { status: 400 }
      );
    }

    const session = verifySessionToken(sessionToken, roomId, participantId);
    if (!session) {
      return NextResponse.json(
        { error: "Unauthorized room session" },
        { status: 401 }
      );
    }

    if (!checkRateLimit(`lk:${session.roomId}:${session.participantId}`, 15, 60_000)) {
      return NextResponse.json(
        { error: "Too many token requests" },
        { status: 429 }
      );
    }

    const livekitUrl = process.env.LIVEKIT_URL?.trim();
    const apiKey = process.env.LIVEKIT_API_KEY?.trim();
    const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();

    if (!livekitUrl || !apiKey || !apiSecret) {
      return NextResponse.json({
        mode: "local-p2p",
        configured: false,
      });
    }

    const at = new AccessToken(apiKey, apiSecret, {
      identity: participantId,
      name: participantName,
      ttl: "2h",
    });

    at.addGrant({
      room: roomId,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();

    return NextResponse.json({
      mode: "livekit",
      configured: true,
      url: livekitUrl,
      token,
    });
  } catch (err) {
    console.error("Failed to create LiveKit token:", err);
    return NextResponse.json(
      { error: "Failed to initialize room token" },
      { status: 500 }
    );
  }
}
