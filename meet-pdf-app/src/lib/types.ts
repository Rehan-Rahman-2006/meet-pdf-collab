export type AnnotationTool = "pencil" | "highlighter" | "eraser" | "pointer";

export interface AuthUser {
  sub: string;
  email: string;
  name: string;
  picture?: string;
  provider: "google" | "dev";
}

export interface JoinRequest {
  participantId: string;
  userId: string;
  name: string;
  email: string;
  picture?: string;
  requestedAt: number;
}

export interface NormalizedPoint {
  x: number; // 0..1 relative to page width
  y: number; // 0..1 relative to page height
}

export interface PdfStroke {
  id: string;
  docId: string;
  page: number; // 1-indexed
  tool: "pencil" | "highlighter";
  color: string;
  width: number; // normalized relative to page width (e.g. 0.003 for pencil, 0.02 for highlighter)
  points: NormalizedPoint[];
  authorId: string;
  authorName: string;
  createdAt: number;
}

export interface PdfDocumentMeta {
  docId: string;
  fileName: string;
  pageCount: number;
  currentPage: number;
  uploadedById: string;
  uploadedByName: string;
  uploadedAt: number;
}

export interface RoomPdfState {
  doc: PdfDocumentMeta | null;
  strokes: PdfStroke[];
}

export interface ParticipantState {
  id: string;
  userId?: string;
  name: string;
  picture?: string;
  isHost?: boolean;
  isLocal?: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  isSpeaking?: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
}

export interface ReactionBurst {
  id: string;
  senderId: string;
  senderName: string;
  emoji: string;
  timestamp: number;
}

export interface CaptionLine {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
}

export type RoomBroadcastMessage =
  | { type: "pdf-opened"; doc: PdfDocumentMeta }
  | { type: "pdf-closed"; byId: string; byName: string }
  | { type: "pdf-page"; docId: string; page: number; byId: string; byName: string }
  | { type: "stroke-live"; docId: string; stroke: PdfStroke }
  | { type: "stroke-commit"; docId: string; stroke: PdfStroke }
  | { type: "stroke-remove"; docId: string; strokeIds: string[] }
  | { type: "page-clear"; docId: string; page: number; byId: string; byName: string }
  | { type: "chat"; message: ChatMessage }
  | { type: "reaction"; reaction: ReactionBurst }
  | { type: "hand-raise"; participantId: string; handRaised: boolean }
  | { type: "caption"; caption: CaptionLine }
  | { type: "cursor"; participantId: string; participantName: string; page: number; x: number; y: number; color: string; active: boolean };

export type P2PSignalMessage =
  | {
      type: "peer-joined";
      participant: ParticipantState;
    }
  | {
      type: "peer-left";
      participantId: string;
    }
  | {
      type: "peer-state";
      participant: ParticipantState;
    }
  | {
      type: "rtc-offer";
      fromId: string;
      targetId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc-answer";
      fromId: string;
      targetId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc-ice";
      fromId: string;
      targetId: string;
      candidate: RTCIceCandidateInit;
    };

export type ServerSSEEvent =
  | {
      kind: "init";
      peers: ParticipantState[];
      pdfState: RoomPdfState;
      chat: ChatMessage[];
      hostUserId: string | null;
      pendingRequests?: JoinRequest[];
    }
  | { kind: "signal"; payload: P2PSignalMessage }
  | { kind: "broadcast"; payload: RoomBroadcastMessage }
  | { kind: "join-request"; request: JoinRequest }
  | { kind: "join-request-resolved"; participantId: string };
