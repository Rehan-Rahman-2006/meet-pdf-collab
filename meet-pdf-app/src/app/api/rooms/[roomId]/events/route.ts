import { NextRequest } from "next/server";
import {
  isValidId,
  subscribeToRoom,
  unsubscribeFromRoom,
  verifySessionToken,
} from "@/lib/roomStore";
import type { ParticipantState, ServerSSEEvent } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> }
) {
  const { roomId } = await context.params;
  const searchParams = request.nextUrl.searchParams;
  const participantId = (searchParams.get("participantId") ?? "").trim();
  const sessionToken = (searchParams.get("sessionToken") ?? "").trim();
  const audioEnabled = searchParams.get("audio") !== "false";
  const videoEnabled = searchParams.get("video") !== "false";

  if (!isValidId(roomId) || !isValidId(participantId)) {
    return new Response("Invalid roomId or participantId", { status: 400 });
  }

  const session = verifySessionToken(sessionToken, roomId, participantId);
  if (!session) {
    return new Response("Unauthorized room session", { status: 401 });
  }

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: ServerSSEEvent) => {
        const line = `data: ${JSON.stringify(event)}\n\n`;
        controller.enqueue(encoder.encode(line));
      };

      const participant: ParticipantState = {
        id: participantId,
        userId: session.userId,
        name: session.userName,
        picture: session.userPicture,
        audioEnabled,
        videoEnabled,
        screenSharing: false,
        handRaised: false,
      };

      subscribeToRoom(roomId, participant, session.userId, send);

      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          if (heartbeat) clearInterval(heartbeat);
        }
      }, 15000);

      request.signal.addEventListener("abort", () => {
        if (heartbeat) clearInterval(heartbeat);
        unsubscribeFromRoom(roomId, participantId);
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      });
    },
    cancel() {
      if (heartbeat) clearInterval(heartbeat);
      unsubscribeFromRoom(roomId, participantId);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
