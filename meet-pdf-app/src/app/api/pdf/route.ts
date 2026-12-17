import fs from "node:fs/promises";
import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  checkRateLimit,
  getPdfFilePath,
  isValidId,
  registerRoomPdf,
  sanitizeFileName,
  verifySessionToken,
} from "@/lib/roomStore";

const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB

export async function POST(request: NextRequest) {
  try {
    const roomId = request.headers.get("x-meet-room")?.trim() ?? "";
    const sessionToken = request.headers.get("x-meet-session")?.trim() ?? "";

    if (!sessionToken) {
      return NextResponse.json(
        { error: "Unauthorized room session" },
        { status: 401 }
      );
    }

    if (!isValidId(roomId)) {
      return NextResponse.json({ error: "Invalid roomId" }, { status: 400 });
    }

    const session = verifySessionToken(sessionToken, roomId);
    if (!session) {
      return NextResponse.json(
        { error: "Unauthorized room session" },
        { status: 401 }
      );
    }

    if (!checkRateLimit(`pdf:${roomId}:${session.participantId}`, 15, 60_000)) {
      return NextResponse.json(
        { error: "Upload rate limit exceeded. Please wait a moment." },
        { status: 429 }
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing PDF file" }, { status: 400 });
    }

    const isPdfMime = file.type === "application/pdf";
    const isPdfName = file.name.toLowerCase().endsWith(".pdf");
    if (!isPdfMime && !isPdfName) {
      return NextResponse.json(
        { error: "Only PDF files are supported" },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_PDF_BYTES) {
      return NextResponse.json(
        { error: "PDF must be between 1 byte and 50 MB" },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length > MAX_PDF_BYTES) {
      return NextResponse.json(
        { error: "PDF exceeds maximum 50 MB limit" },
        { status: 400 }
      );
    }

    if (buffer.subarray(0, 4).toString("ascii") !== "%PDF") {
      return NextResponse.json(
        { error: "Uploaded file is not a valid PDF document" },
        { status: 400 }
      );
    }

    const docId = crypto.randomUUID();
    const filePath = getPdfFilePath(docId);
    if (!filePath) {
      return NextResponse.json({ error: "Invalid document ID" }, { status: 500 });
    }

    const registered = registerRoomPdf(docId, roomId, session.participantId);
    if (!registered) {
      return NextResponse.json(
        { error: "Room PDF storage quota reached" },
        { status: 429 }
      );
    }

    await fs.writeFile(filePath, buffer);
    const safeName = sanitizeFileName(file.name);

    return NextResponse.json({
      docId,
      fileName: safeName,
      size: file.size,
    });
  } catch (err) {
    console.error("PDF upload failed:", err);
    return NextResponse.json({ error: "PDF upload failed" }, { status: 500 });
  }
}
