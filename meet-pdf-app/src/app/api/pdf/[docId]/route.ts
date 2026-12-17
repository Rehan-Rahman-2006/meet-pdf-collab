import fs from "node:fs/promises";
import { NextRequest, NextResponse } from "next/server";
import {
  getPdfFilePath,
  isPdfOwnedByRoom,
  isValidId,
  verifySessionToken,
} from "@/lib/roomStore";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ docId: string }> }
) {
  try {
    const { docId } = await context.params;
    const roomId =
      request.headers.get("x-meet-room")?.trim() ||
      request.nextUrl.searchParams.get("roomId")?.trim() ||
      "";
    const sessionToken =
      request.headers.get("x-meet-session")?.trim() || "";

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!isValidId(docId) || !isValidId(roomId)) {
      return NextResponse.json(
        { error: "Invalid document or room ID" },
        { status: 400 }
      );
    }

    const session = verifySessionToken(sessionToken, roomId);
    if (!session || !isPdfOwnedByRoom(docId, roomId)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const filePath = getPdfFilePath(docId);
    if (!filePath) {
      return NextResponse.json({ error: "Invalid document ID" }, { status: 400 });
    }

    const bytes = await fs.readFile(filePath);
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch {
    return NextResponse.json({ error: "PDF not found" }, { status: 404 });
  }
}
