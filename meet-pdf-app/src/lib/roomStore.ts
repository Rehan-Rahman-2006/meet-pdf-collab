import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  AuthUser,
  ChatMessage,
  JoinRequest,
  P2PSignalMessage,
  ParticipantState,
  PdfDocumentMeta,
  PdfStroke,
  RoomBroadcastMessage,
  RoomPdfState,
  ServerSSEEvent,
} from "./types";

interface SessionRecord {
  roomId: string;
  participantId: string;
  userId: string;
  userName: string;
  userPicture?: string;
  createdAt: number;
}

interface PdfOwnerRecord {
  roomId: string;
  uploadedById: string;
  createdAt: number;
}

interface PendingJoinRecord extends JoinRequest {
  requestToken: string;
  status: "pending" | "admitted" | "denied";
  sessionToken?: string;
}

interface RoomData {
  hostUserId: string | null;
  admittedUserIds: Set<string>;
  deniedUserIds: Set<string>;
  pendingRequests: Map<string, PendingJoinRecord>;
  peers: Map<string, ParticipantState>;
  subscribers: Map<string, { userId: string; send: (event: ServerSSEEvent) => void }>;
  pdfState: RoomPdfState;
  chat: ChatMessage[];
  docIds: Set<string>;
  evictionTimer: ReturnType<typeof setTimeout> | null;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const globalStore = globalThis as unknown as {
  __meetRooms?: Map<string, RoomData>;
  __meetSessions?: Map<string, SessionRecord>;
  __meetPdfOwners?: Map<string, PdfOwnerRecord>;
  __meetRateLimits?: Map<string, RateBucket>;
};

const rooms = globalStore.__meetRooms ?? new Map<string, RoomData>();
globalStore.__meetRooms = rooms;

const sessions = globalStore.__meetSessions ?? new Map<string, SessionRecord>();
globalStore.__meetSessions = sessions;

const pdfOwners = globalStore.__meetPdfOwners ?? new Map<string, PdfOwnerRecord>();
globalStore.__meetPdfOwners = pdfOwners;

const rateLimits = globalStore.__meetRateLimits ?? new Map<string, RateBucket>();
globalStore.__meetRateLimits = rateLimits;

const PDF_STORAGE_DIR = path.join(process.cwd(), ".data", "pdfs");

export const MAX_STROKES_PER_DOC = 5000;
export const MAX_POINTS_PER_STROKE = 2000;
export const MAX_CHAT_LENGTH = 2000;
export const MAX_PDFS_PER_ROOM = 20;
const ROOM_EVICTION_MS = 5 * 60 * 1000;

export function ensurePdfStorageDir() {
  if (!fs.existsSync(PDF_STORAGE_DIR)) {
    fs.mkdirSync(PDF_STORAGE_DIR, { recursive: true });
  }
}

export function isValidId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{3,80}$/.test(id);
}

export function isValidHexColor(color: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(color);
}

export function sanitizeFileName(name: string): string {
  const base = name.replace(/[\\/\0\r\n<>:"|?*]/g, "_").trim();
  if (!base) return "document.pdf";
  return base.slice(0, 160);
}

export function getPdfFilePath(docId: string): string | null {
  if (!isValidId(docId)) return null;
  ensurePdfStorageDir();
  return path.join(PDF_STORAGE_DIR, `${docId}.pdf`);
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const bucket = rateLimits.get(key);
  if (!bucket || now >= bucket.resetAt) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function issueSessionToken(
  roomId: string,
  participantId: string,
  user: { sub: string; name: string; picture?: string }
): string {
  for (const [tok, rec] of sessions.entries()) {
    if (rec.roomId === roomId && rec.participantId === participantId) {
      sessions.delete(tok);
    }
  }
  const sessionToken = crypto.randomBytes(32).toString("hex");
  sessions.set(sessionToken, {
    roomId,
    participantId,
    userId: user.sub,
    userName: user.name,
    userPicture: user.picture,
    createdAt: Date.now(),
  });
  return sessionToken;
}

export function getRoomAccessPreview(roomId: string, user: AuthUser) {
  const room = rooms.get(roomId);
  if (!room || !room.hostUserId) {
    return { isHost: true, needsApproval: false, denied: false };
  }
  if (room.hostUserId === user.sub) {
    return { isHost: true, needsApproval: false, denied: false };
  }
  if (room.admittedUserIds.has(user.sub)) {
    return { isHost: false, needsApproval: false, denied: false };
  }
  if (room.deniedUserIds.has(user.sub)) {
    return { isHost: false, needsApproval: false, denied: true };
  }
  return { isHost: false, needsApproval: true, denied: false };
}

export function requestRoomEntry(
  roomId: string,
  participantId: string,
  user: AuthUser
):
  | { status: "admitted"; sessionToken: string; isHost: boolean }
  | { status: "pending"; requestToken: string }
  | { status: "denied" }
  | { status: "error"; error: string; httpStatus: number } {
  if (!isValidId(roomId) || !isValidId(participantId)) {
    return { status: "error", error: "Invalid roomId or participantId", httpStatus: 400 };
  }

  const room = getOrCreateRoom(roomId);
  if (room.subscribers.has(participantId)) {
    return {
      status: "error",
      error: "Participant ID is already active in this room",
      httpStatus: 409,
    };
  }

  // Creator claims host on first join
  if (!room.hostUserId) {
    room.hostUserId = user.sub;
    room.admittedUserIds.add(user.sub);
  }

  if (room.hostUserId === user.sub || room.admittedUserIds.has(user.sub)) {
    const sessionToken = issueSessionToken(roomId, participantId, user);
    return {
      status: "admitted",
      sessionToken,
      isHost: room.hostUserId === user.sub,
    };
  }

  if (room.deniedUserIds.has(user.sub)) {
    return { status: "denied" };
  }

  // Create or refresh pending request for host admission
  const existing = room.pendingRequests.get(participantId);
  if (existing && existing.userId === user.sub && existing.status === "pending") {
    return { status: "pending", requestToken: existing.requestToken };
  }

  const requestToken = crypto.randomBytes(24).toString("hex");
  const record: PendingJoinRecord = {
    participantId,
    userId: user.sub,
    name: user.name,
    email: user.email,
    picture: user.picture,
    requestedAt: Date.now(),
    requestToken,
    status: "pending",
  };
  room.pendingRequests.set(participantId, record);

  const publicReq: JoinRequest = {
    participantId: record.participantId,
    userId: record.userId,
    name: record.name,
    email: record.email,
    picture: record.picture,
    requestedAt: record.requestedAt,
  };
  notifyHostSubscribers(room, { kind: "join-request", request: publicReq });

  return { status: "pending", requestToken };
}

export function checkPendingAdmission(
  roomId: string,
  participantId: string,
  requestToken: string
):
  | { status: "pending" }
  | { status: "admitted"; sessionToken: string; isHost: boolean }
  | { status: "denied" }
  | null {
  const room = rooms.get(roomId);
  if (!room) return null;
  const req = room.pendingRequests.get(participantId);
  if (!req || !requestToken) return null;

  const a = Buffer.from(req.requestToken);
  const b = Buffer.from(requestToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  if (req.status === "admitted" && req.sessionToken) {
    room.pendingRequests.delete(participantId);
    return {
      status: "admitted",
      sessionToken: req.sessionToken,
      isHost: room.hostUserId === req.userId,
    };
  }

  if (req.status === "denied") {
    room.pendingRequests.delete(participantId);
    return { status: "denied" };
  }

  return { status: "pending" };
}

export function resolveJoinRequest(
  roomId: string,
  hostUserId: string,
  targetParticipantId: string,
  action: "admit" | "deny"
): { ok: true } | { error: string; httpStatus: number } {
  const room = rooms.get(roomId);
  if (!room) {
    return { error: "Room not found", httpStatus: 404 };
  }
  if (room.hostUserId !== hostUserId) {
    return { error: "Only the meeting creator can admit or deny participants", httpStatus: 403 };
  }

  const req = room.pendingRequests.get(targetParticipantId);
  if (!req || req.status !== "pending") {
    return { error: "Pending join request not found", httpStatus: 404 };
  }

  if (action === "admit") {
    room.admittedUserIds.add(req.userId);
    req.status = "admitted";
    req.sessionToken = issueSessionToken(roomId, targetParticipantId, {
      sub: req.userId,
      name: req.name,
      picture: req.picture,
    });
  } else {
    room.deniedUserIds.add(req.userId);
    req.status = "denied";
  }

  notifyHostSubscribers(room, {
    kind: "join-request-resolved",
    participantId: targetParticipantId,
  });

  return { ok: true };
}

function notifyHostSubscribers(room: RoomData, event: ServerSSEEvent) {
  if (!room.hostUserId) return;
  for (const sub of room.subscribers.values()) {
    if (sub.userId === room.hostUserId) {
      try {
        sub.send(event);
      } catch {
        // Ignore broken stream
      }
    }
  }
}

export function verifySessionToken(
  sessionToken: string | null | undefined,
  roomId: string,
  expectedParticipantId?: string
): SessionRecord | null {
  if (!sessionToken) return null;
  const rec = sessions.get(sessionToken);
  if (!rec) return null;
  if (rec.roomId !== roomId) return null;
  if (expectedParticipantId && rec.participantId !== expectedParticipantId) {
    return null;
  }
  return rec;
}

export function registerRoomPdf(
  docId: string,
  roomId: string,
  uploadedById: string
): boolean {
  const room = getOrCreateRoom(roomId);
  if (room.docIds.size >= MAX_PDFS_PER_ROOM) {
    const oldestDocId = Array.from(room.docIds).find(
      (id) => id !== room.pdfState.doc?.docId
    );
    if (!oldestDocId) return false;
    deletePdfFromDiskAndRegistry(room, oldestDocId);
  }
  room.docIds.add(docId);
  pdfOwners.set(docId, {
    roomId,
    uploadedById,
    createdAt: Date.now(),
  });
  return true;
}

export function isPdfOwnedByRoom(docId: string, roomId: string): boolean {
  const owner = pdfOwners.get(docId);
  return Boolean(owner && owner.roomId === roomId);
}

function deletePdfFromDiskAndRegistry(room: RoomData, docId: string) {
  room.docIds.delete(docId);
  pdfOwners.delete(docId);
  const filePath = getPdfFilePath(docId);
  if (filePath && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // Ignore unlink failure
    }
  }
}

export function getOrCreateRoom(roomId: string): RoomData {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      hostUserId: null,
      admittedUserIds: new Set(),
      deniedUserIds: new Set(),
      pendingRequests: new Map(),
      peers: new Map(),
      subscribers: new Map(),
      pdfState: { doc: null, strokes: [] },
      chat: [],
      docIds: new Set(),
      evictionTimer: null,
    };
    rooms.set(roomId, room);
  }
  if (room.evictionTimer) {
    clearTimeout(room.evictionTimer);
    room.evictionTimer = null;
  }
  return room;
}

export function subscribeToRoom(
  roomId: string,
  participant: ParticipantState,
  userId: string,
  send: (event: ServerSSEEvent) => void
) {
  const room = getOrCreateRoom(roomId);
  const enrichedParticipant: ParticipantState = {
    ...participant,
    userId,
    isHost: room.hostUserId === userId,
  };
  room.peers.set(participant.id, enrichedParticipant);
  room.subscribers.set(participant.id, { userId, send });

  const pendingList: JoinRequest[] | undefined =
    room.hostUserId === userId
      ? Array.from(room.pendingRequests.values())
          .filter((r) => r.status === "pending")
          .map((r) => ({
            participantId: r.participantId,
            userId: r.userId,
            name: r.name,
            email: r.email,
            picture: r.picture,
            requestedAt: r.requestedAt,
          }))
      : undefined;

  send({
    kind: "init",
    peers: Array.from(room.peers.values()),
    pdfState: room.pdfState,
    chat: room.chat,
    hostUserId: room.hostUserId,
    pendingRequests: pendingList,
  });

  broadcastToOthers(room, participant.id, {
    kind: "signal",
    payload: { type: "peer-joined", participant: enrichedParticipant },
  });
}

export function unsubscribeFromRoom(roomId: string, participantId: string) {
  const room = rooms.get(roomId);
  if (!room) return;
  room.peers.delete(participantId);
  room.subscribers.delete(participantId);

  broadcastToOthers(room, participantId, {
    kind: "signal",
    payload: { type: "peer-left", participantId },
  });

  if (room.peers.size === 0 && room.subscribers.size === 0) {
    room.evictionTimer = setTimeout(() => {
      const current = rooms.get(roomId);
      if (!current || current.peers.size > 0 || current.subscribers.size > 0) {
        return;
      }
      for (const docId of Array.from(current.docIds)) {
        deletePdfFromDiskAndRegistry(current, docId);
      }
      for (const [tok, rec] of sessions.entries()) {
        if (rec.roomId === roomId) sessions.delete(tok);
      }
      rooms.delete(roomId);
    }, ROOM_EVICTION_MS);
    room.evictionTimer.unref?.();
  }
}

export function broadcastToOthers(
  room: RoomData,
  senderId: string,
  event: ServerSSEEvent
) {
  for (const [peerId, sub] of room.subscribers.entries()) {
    if (peerId === senderId) continue;
    try {
      sub.send(event);
    } catch {
      // Stale subscriber will be cleaned up on stream abort
    }
  }
}

function isFiniteNormalized(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
}

function validateStroke(stroke: PdfStroke, expectedAuthorId: string): boolean {
  if (!stroke || typeof stroke !== "object") return false;
  if (!isValidId(stroke.id) || !isValidId(stroke.docId)) return false;
  if (stroke.authorId !== expectedAuthorId) return false;
  if (stroke.tool !== "pencil" && stroke.tool !== "highlighter") return false;
  if (!isValidHexColor(stroke.color)) return false;
  if (
    typeof stroke.page !== "number" ||
    !Number.isInteger(stroke.page) ||
    stroke.page < 1 ||
    stroke.page > 5000
  ) {
    return false;
  }
  if (
    typeof stroke.width !== "number" ||
    !Number.isFinite(stroke.width) ||
    stroke.width <= 0 ||
    stroke.width > 0.1
  ) {
    return false;
  }
  if (
    !Array.isArray(stroke.points) ||
    stroke.points.length === 0 ||
    stroke.points.length > MAX_POINTS_PER_STROKE
  ) {
    return false;
  }
  for (const pt of stroke.points) {
    if (!pt || !isFiniteNormalized(pt.x) || !isFiniteNormalized(pt.y)) {
      return false;
    }
  }
  return true;
}

export function handleRoomSignal(
  roomId: string,
  senderId: string,
  payload: P2PSignalMessage
): boolean {
  const room = getOrCreateRoom(roomId);
  if (payload.type === "peer-state") {
    if (payload.participant?.id !== senderId) return false;
    const prev = room.peers.get(senderId);
    const sanitized: ParticipantState = {
      id: senderId,
      userId: prev?.userId,
      picture: prev?.picture,
      isHost: prev?.isHost,
      name: String(payload.participant.name || prev?.name || "Guest").slice(0, 64),
      audioEnabled: Boolean(payload.participant.audioEnabled),
      videoEnabled: Boolean(payload.participant.videoEnabled),
      screenSharing: Boolean(payload.participant.screenSharing),
      handRaised: Boolean(payload.participant.handRaised),
    };
    room.peers.set(senderId, sanitized);
    broadcastToOthers(room, senderId, {
      kind: "signal",
      payload: { type: "peer-state", participant: sanitized },
    });
    return true;
  }

  if (
    payload.type === "rtc-offer" ||
    payload.type === "rtc-answer" ||
    payload.type === "rtc-ice"
  ) {
    if (payload.fromId !== senderId || !isValidId(payload.targetId)) {
      return false;
    }
    const targetSub = room.subscribers.get(payload.targetId);
    if (targetSub) {
      try {
        targetSub.send({ kind: "signal", payload });
      } catch {
        // Ignore broken stream
      }
    }
    return true;
  }

  return false;
}

export function applyRoomBroadcast(
  roomId: string,
  senderId: string,
  msg: RoomBroadcastMessage,
  fanout = true
): boolean {
  if (!msg || typeof msg !== "object") return false;
  const room = getOrCreateRoom(roomId);
  let outboundMsg: RoomBroadcastMessage = msg;

  switch (msg.type) {
    case "pdf-opened": {
      const d = msg.doc as PdfDocumentMeta;
      if (!d || !isValidId(d.docId) || !isPdfOwnedByRoom(d.docId, roomId)) {
        return false;
      }
      const pageCount =
        typeof d.pageCount === "number" && Number.isInteger(d.pageCount)
          ? Math.max(1, Math.min(5000, d.pageCount))
          : 1;
      const sanitizedDoc: PdfDocumentMeta = {
        docId: d.docId,
        fileName: sanitizeFileName(String(d.fileName || "document.pdf")),
        pageCount,
        currentPage: 1,
        uploadedById: senderId,
        uploadedByName: String(d.uploadedByName || "Guest").slice(0, 64),
        uploadedAt: Date.now(),
      };
      room.pdfState = {
        doc: sanitizedDoc,
        strokes: room.pdfState.doc?.docId === d.docId ? room.pdfState.strokes : [],
      };
      outboundMsg = { type: "pdf-opened", doc: sanitizedDoc };
      break;
    }
    case "pdf-closed":
      room.pdfState = { doc: null, strokes: [] };
      break;
    case "pdf-page": {
      if (
        !isValidId(msg.docId) ||
        typeof msg.page !== "number" ||
        !Number.isInteger(msg.page) ||
        msg.page < 1 ||
        msg.page > (room.pdfState.doc?.pageCount ?? 5000)
      ) {
        return false;
      }
      if (room.pdfState.doc && room.pdfState.doc.docId === msg.docId) {
        room.pdfState.doc = { ...room.pdfState.doc, currentPage: msg.page };
      }
      break;
    }
    case "stroke-commit":
      if (!validateStroke(msg.stroke, senderId)) return false;
      if (room.pdfState.doc?.docId === msg.docId && msg.stroke.docId === msg.docId) {
        if (
          room.pdfState.strokes.length < MAX_STROKES_PER_DOC &&
          !room.pdfState.strokes.some((s) => s.id === msg.stroke.id)
        ) {
          room.pdfState.strokes.push(msg.stroke);
        }
      }
      break;
    case "stroke-live":
      if (!validateStroke(msg.stroke, senderId)) return false;
      break;
    case "stroke-remove": {
      if (!isValidId(msg.docId) || !Array.isArray(msg.strokeIds) || msg.strokeIds.length > 500) {
        return false;
      }
      if (room.pdfState.doc?.docId === msg.docId) {
        const removeSet = new Set(msg.strokeIds.filter((id) => isValidId(id)));
        room.pdfState.strokes = room.pdfState.strokes.filter((s) => !removeSet.has(s.id));
      }
      break;
    }
    case "page-clear":
      if (
        !isValidId(msg.docId) ||
        typeof msg.page !== "number" ||
        !Number.isInteger(msg.page) ||
        msg.page < 1
      ) {
        return false;
      }
      if (room.pdfState.doc?.docId === msg.docId) {
        room.pdfState.strokes = room.pdfState.strokes.filter((s) => s.page !== msg.page);
      }
      break;
    case "chat": {
      const text = String(msg.message?.text ?? "").trim().slice(0, MAX_CHAT_LENGTH);
      if (!text || !isValidId(msg.message?.id ?? "")) return false;
      const sanitizedMsg: ChatMessage = {
        id: msg.message.id,
        senderId,
        senderName: String(msg.message.senderName || "Guest").slice(0, 64),
        text,
        timestamp: Date.now(),
      };
      room.chat.push(sanitizedMsg);
      if (room.chat.length > 200) {
        room.chat = room.chat.slice(-200);
      }
      outboundMsg = { type: "chat", message: sanitizedMsg };
      break;
    }
    case "hand-raise": {
      if (msg.participantId !== senderId) return false;
      const existing = room.peers.get(senderId);
      if (existing) {
        room.peers.set(senderId, { ...existing, handRaised: Boolean(msg.handRaised) });
      }
      break;
    }
    case "reaction":
    case "caption":
    case "cursor":
      break;
    default:
      return false;
  }

  if (fanout) {
    broadcastToOthers(room, senderId, { kind: "broadcast", payload: outboundMsg });
  }
  return true;
}

export function getRoomSnapshot(roomId: string, requesterUserId?: string) {
  const room = getOrCreateRoom(roomId);
  const pendingRequests =
    requesterUserId && room.hostUserId === requesterUserId
      ? Array.from(room.pendingRequests.values())
          .filter((r) => r.status === "pending")
          .map((r) => ({
            participantId: r.participantId,
            userId: r.userId,
            name: r.name,
            email: r.email,
            picture: r.picture,
            requestedAt: r.requestedAt,
          }))
      : undefined;

  return {
    peers: Array.from(room.peers.values()),
    pdfState: room.pdfState,
    chat: room.chat,
    hostUserId: room.hostUserId,
    pendingRequests,
  };
}
