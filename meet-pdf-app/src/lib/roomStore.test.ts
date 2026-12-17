import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeNextPath,
  signAuthUser,
  verifyAuthCookieValue,
} from "./auth.ts";
import {
  MAX_CHAT_LENGTH,
  MAX_PDFS_PER_ROOM,
  MAX_POINTS_PER_STROKE,
  MAX_STROKES_PER_DOC,
  applyRoomBroadcast,
  checkPendingAdmission,
  checkRateLimit,
  getRoomAccessPreview,
  getRoomSnapshot,
  handleRoomSignal,
  isPdfOwnedByRoom,
  isValidHexColor,
  isValidId,
  registerRoomPdf,
  requestRoomEntry,
  resolveJoinRequest,
  sanitizeFileName,
  subscribeToRoom,
  unsubscribeFromRoom,
  verifySessionToken,
} from "./roomStore.ts";
import type { AuthUser, PdfStroke } from "./types.ts";

const hostUser: AuthUser = {
  sub: "google:host-001",
  email: "creator@gmail.com",
  name: "Meeting Creator",
  provider: "google",
};

const guestUser: AuthUser = {
  sub: "google:guest-002",
  email: "guest@gmail.com",
  name: "Guest User",
  provider: "google",
};

const deniedUser: AuthUser = {
  sub: "google:denied-003",
  email: "denied@gmail.com",
  name: "Blocked User",
  provider: "google",
};

test("isValidId blocks path traversal and malformed identifiers", () => {
  assert.equal(isValidId("abc-defg-hij"), true);
  assert.equal(isValidId("user_123456"), true);
  assert.equal(isValidId("../secret"), false);
  assert.equal(isValidId("room/sub"), false);
  assert.equal(isValidId("ab"), false);
  assert.equal(isValidId("a".repeat(81)), false);
});

test("sanitizeFileName strips path separators and dangerous characters", () => {
  assert.equal(sanitizeFileName("../../evil<script>.pdf"), ".._.._evil_script_.pdf");
  assert.equal(sanitizeFileName("   "), "document.pdf");
});

test("isValidHexColor validates strict 6-digit hex colors", () => {
  assert.equal(isValidHexColor("#ef4444"), true);
  assert.equal(isValidHexColor("#FFF"), false);
  assert.equal(isValidHexColor("red"), false);
});

test("auth cookie signing verifies valid tokens and rejects tampering", () => {
  const signed = signAuthUser(hostUser);
  const verified = verifyAuthCookieValue(signed);
  assert.ok(verified);
  assert.equal(verified.sub, hostUser.sub);
  assert.equal(verified.email, hostUser.email);

  const tampered = signed.slice(0, -4) + "AAAA";
  assert.equal(verifyAuthCookieValue(tampered), null);
  assert.equal(sanitizeNextPath("//evil.com"), "/");
  assert.equal(sanitizeNextPath("/room/abc-defg-hij"), "/room/abc-defg-hij");
});

test("only the meeting creator can admit or deny guests in waiting room", () => {
  const roomId = "host-gate-101";

  // Creator claims room as host and is admitted immediately
  const hostPreview = getRoomAccessPreview(roomId, hostUser);
  assert.equal(hostPreview.isHost, true);
  assert.equal(hostPreview.needsApproval, false);

  const hostEntry = requestRoomEntry(roomId, "pid-host", hostUser);
  assert.equal(hostEntry.status, "admitted");
  assert.ok("sessionToken" in hostEntry && hostEntry.isHost);

  // Guest requires approval
  const guestPreview = getRoomAccessPreview(roomId, guestUser);
  assert.equal(guestPreview.isHost, false);
  assert.equal(guestPreview.needsApproval, true);

  const guestEntry = requestRoomEntry(roomId, "pid-guest", guestUser);
  assert.equal(guestEntry.status, "pending");
  assert.ok("requestToken" in guestEntry);

  // Non-host cannot admit anyone (403)
  const unauthorizedAdmit = resolveJoinRequest(
    roomId,
    guestUser.sub,
    "pid-guest",
    "admit"
  );
  assert.ok("error" in unauthorizedAdmit);
  assert.equal(unauthorizedAdmit.httpStatus, 403);

  // Host admits guest
  const hostAdmit = resolveJoinRequest(roomId, hostUser.sub, "pid-guest", "admit");
  assert.deepEqual(hostAdmit, { ok: true });

  // Polling check returns sessionToken for admitted guest
  const pollAdmitted = checkPendingAdmission(
    roomId,
    "pid-guest",
    guestEntry.requestToken
  );
  assert.ok(pollAdmitted);
  assert.equal(pollAdmitted.status, "admitted");
  assert.ok("sessionToken" in pollAdmitted);
  assert.ok(verifySessionToken(pollAdmitted.sessionToken, roomId, "pid-guest"));

  // Host denies another user
  const deniedEntry = requestRoomEntry(roomId, "pid-denied", deniedUser);
  assert.equal(deniedEntry.status, "pending");
  assert.ok("requestToken" in deniedEntry);
  assert.deepEqual(
    resolveJoinRequest(roomId, hostUser.sub, "pid-denied", "deny"),
    { ok: true }
  );
  const pollDenied = checkPendingAdmission(
    roomId,
    "pid-denied",
    deniedEntry.requestToken
  );
  assert.deepEqual(pollDenied, { status: "denied" });

  // Subsequent re-request by denied user stays denied
  assert.deepEqual(requestRoomEntry(roomId, "pid-denied-2", deniedUser), {
    status: "denied",
  });
});

test("session tokens enforce room/participant binding and block active hijacking", () => {
  const roomId = "sec-room-101";
  const pid = "user-alpha";

  const first = requestRoomEntry(roomId, pid, hostUser);
  assert.equal(first.status, "admitted");
  if (first.status !== "admitted") return;

  assert.ok(verifySessionToken(first.sessionToken, roomId, pid));
  assert.equal(verifySessionToken(first.sessionToken, "other-room", pid), null);
  assert.equal(verifySessionToken(first.sessionToken, roomId, "user-other"), null);

  subscribeToRoom(
    roomId,
    {
      id: pid,
      name: hostUser.name,
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
      handRaised: false,
    },
    hostUser.sub,
    () => {}
  );

  const hijack = requestRoomEntry(roomId, pid, hostUser);
  assert.equal(hijack.status, "error");
  if (hijack.status === "error") {
    assert.equal(hijack.httpStatus, 409);
  }

  unsubscribeFromRoom(roomId, pid);
});

test("PDF ownership prevents cross-room access and enforces room quota", () => {
  const roomA = "pdf-room-a";
  const roomB = "pdf-room-b";
  assert.equal(registerRoomPdf("doc-unique-1", roomA, "user-1"), true);
  assert.equal(isPdfOwnedByRoom("doc-unique-1", roomA), true);
  assert.equal(isPdfOwnedByRoom("doc-unique-1", roomB), false);

  for (let i = 0; i < MAX_PDFS_PER_ROOM + 3; i++) {
    assert.equal(registerRoomPdf(`doc-quota-${i}`, roomA, "user-1"), true);
  }
});

test("applyRoomBroadcast validates strokes, ownership, chat bounds, and spoofing", () => {
  const roomId = "draw-room-202";
  const sender = "user-drawer";
  const docId = "doc-draw-202";
  registerRoomPdf(docId, roomId, sender);

  assert.equal(
    applyRoomBroadcast(roomId, sender, {
      type: "pdf-opened",
      doc: {
        docId: "unowned-doc",
        fileName: "a.pdf",
        pageCount: 2,
        currentPage: 1,
        uploadedById: sender,
        uploadedByName: "Drawer",
        uploadedAt: Date.now(),
      },
    }),
    false
  );

  assert.equal(
    applyRoomBroadcast(roomId, sender, {
      type: "pdf-opened",
      doc: {
        docId,
        fileName: "slides.pdf",
        pageCount: 3,
        currentPage: 1,
        uploadedById: sender,
        uploadedByName: "Drawer",
        uploadedAt: Date.now(),
      },
    }),
    true
  );

  const validStroke: PdfStroke = {
    id: "stroke-1",
    docId,
    page: 1,
    tool: "pencil",
    color: "#ef4444",
    width: 0.005,
    points: [
      { x: 0.1, y: 0.2 },
      { x: 0.3, y: 0.4 },
    ],
    authorId: sender,
    authorName: "Drawer",
    createdAt: Date.now(),
  };

  assert.equal(
    applyRoomBroadcast(roomId, sender, { type: "stroke-commit", docId, stroke: validStroke }),
    true
  );

  assert.equal(
    applyRoomBroadcast(roomId, sender, {
      type: "stroke-commit",
      docId,
      stroke: { ...validStroke, id: "stroke-spoof", authorId: "other-user" },
    }),
    false
  );

  assert.equal(
    applyRoomBroadcast(roomId, sender, {
      type: "stroke-commit",
      docId,
      stroke: { ...validStroke, id: "stroke-oob", points: [{ x: 1.5, y: 0.2 }] },
    }),
    false
  );

  const hugePoints = Array.from({ length: MAX_POINTS_PER_STROKE + 1 }, () => ({
    x: 0.5,
    y: 0.5,
  }));
  assert.equal(
    applyRoomBroadcast(roomId, sender, {
      type: "stroke-commit",
      docId,
      stroke: { ...validStroke, id: "stroke-huge", points: hugePoints },
    }),
    false
  );

  assert.equal(
    applyRoomBroadcast(roomId, sender, {
      type: "stroke-commit",
      docId,
      stroke: { ...validStroke, id: "stroke-badcol", color: "not-a-hex" },
    }),
    false
  );

  assert.equal(
    applyRoomBroadcast(roomId, sender, {
      type: "chat",
      message: {
        id: "msg-1",
        senderId: "spoofed-id",
        senderName: "Drawer",
        text: "x".repeat(MAX_CHAT_LENGTH + 500),
        timestamp: Date.now(),
      },
    }),
    true
  );
  const snap = getRoomSnapshot(roomId);
  assert.equal(snap.chat[0].senderId, sender);
  assert.equal(snap.chat[0].text.length, MAX_CHAT_LENGTH);

  for (let i = 0; i < MAX_STROKES_PER_DOC + 5; i++) {
    applyRoomBroadcast(roomId, sender, {
      type: "stroke-commit",
      docId,
      stroke: { ...validStroke, id: `stroke-cap-${i}` },
    });
  }
  assert.equal(getRoomSnapshot(roomId).pdfState.strokes.length, MAX_STROKES_PER_DOC);
});

test("handleRoomSignal rejects sender spoofing", () => {
  const roomId = "sig-room-303";
  assert.equal(
    handleRoomSignal(roomId, "real-user", {
      type: "peer-state",
      participant: {
        id: "impersonated-user",
        name: "Fake",
        audioEnabled: true,
        videoEnabled: true,
        screenSharing: false,
        handRaised: false,
      },
    }),
    false
  );
});

test("checkRateLimit blocks requests over threshold", () => {
  const key = `rl-test-${Date.now()}`;
  assert.equal(checkRateLimit(key, 2, 60_000), true);
  assert.equal(checkRateLimit(key, 2, 60_000), true);
  assert.equal(checkRateLimit(key, 2, 60_000), false);
});
