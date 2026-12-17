"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Room, RoomEvent, Track, type RemoteParticipant } from "livekit-client";
import {
  ArrowLeft,
  Clock,
  FileText,
  Mic,
  MicOff,
  Pencil,
  ShieldAlert,
  Sparkles,
  UserCheck,
  Video,
  VideoOff,
} from "lucide-react";
import ControlBar from "./ControlBar";
import GoogleAuthGate from "./GoogleAuthGate";
import PdfStage from "./PdfStage";
import SidePanels, { type SidePanelTab } from "./SidePanels";
import VideoTile from "./VideoTile";
import type {
  AuthUser,
  CaptionLine,
  ChatMessage,
  JoinRequest,
  ParticipantState,
  PdfDocumentMeta,
  PdfStroke,
  ReactionBurst,
  RoomBroadcastMessage,
  RoomPdfState,
  ServerSSEEvent,
} from "@/lib/types";

interface MeetRoomProps {
  roomId: string;
}

interface RemoteCursor {
  participantId: string;
  participantName: string;
  page: number;
  x: number;
  y: number;
  color: string;
  updatedAt: number;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

function getOrCreateParticipantId(): string {
  if (typeof window === "undefined") return "guest-ssr";
  const key = "meet-pdf-participant-id";
  let existing = sessionStorage.getItem(key);
  if (!existing) {
    existing = `user-${crypto.randomUUID().slice(0, 12)}`;
    sessionStorage.setItem(key, existing);
  }
  return existing;
}

async function acquireBestEffortMedia(): Promise<MediaStream | null> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return null;
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch {
    // Fallback independently if either camera or microphone is missing/blocked
    const combined = new MediaStream();
    try {
      const vid = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      vid.getVideoTracks().forEach((t) => combined.addTrack(t));
    } catch {
      // No camera available
    }
    try {
      const aud = await navigator.mediaDevices.getUserMedia({ audio: true });
      aud.getAudioTracks().forEach((t) => combined.addTrack(t));
    } catch {
      // No mic available
    }
    return combined.getTracks().length > 0 ? combined : null;
  }
}

export default function MeetRoom({ roomId }: MeetRoomProps) {
  const router = useRouter();
  const [participantId, setParticipantId] = useState<string>(() =>
    getOrCreateParticipantId()
  );

  // Google Auth State
  const [authLoading, setAuthLoading] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [devLoginAllowed, setDevLoginAllowed] = useState(false);
  const [authError] = useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("authError")
  );

  // Room Role / Admission State
  const [isHost, setIsHost] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false);
  const [admissionState, setAdmissionState] = useState<
    "idle" | "waiting" | "denied" | "admitted"
  >("idle");
  const [hasLeftCall, setHasLeftCall] = useState(false);
  const [pendingRequests, setPendingRequests] = useState<JoinRequest[]>([]);
  const [displayName, setDisplayName] = useState<string>("Guest");
  const [sessionToken, setSessionToken] = useState<string>("");

  // Pre-join lobby state
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);

  // Active call state
  const [transportMode, setTransportMode] = useState<"livekit" | "local-p2p">(
    "local-p2p"
  );
  const [screenSharing, setScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [activeSidePanel, setActiveSidePanel] = useState<SidePanelTab>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);

  // Participants & streams
  const [peers, setPeers] = useState<Record<string, ParticipantState>>({});
  const [peerStreams, setPeerStreams] = useState<Record<string, MediaStream>>({});
  const [peerScreenStreams, setPeerScreenStreams] = useState<
    Record<string, MediaStream>
  >({});
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(
    null
  );

  // Chat, Reactions, Captions
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [reactions, setReactions] = useState<ReactionBurst[]>([]);
  const [captions, setCaptions] = useState<CaptionLine[]>([]);

  // Collaborative PDF State
  const [pdfState, setPdfState] = useState<RoomPdfState>({
    doc: null,
    strokes: [],
  });
  const [liveStrokes, setLiveStrokes] = useState<Record<string, PdfStroke>>({});
  const [remoteCursors, setRemoteCursors] = useState<
    Record<string, RemoteCursor>
  >({});
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [pdfMinimized, setPdfMinimized] = useState(false);
  const [uiToast, setUiToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setUiToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setUiToast(null), 3500);
  }, []);

  // Refs for connections
  const livekitRoomRef = useRef<Room | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const screenSendersRef = useRef<Map<string, RTCRtpSender[]>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const localScreenRef = useRef<MediaStream | null>(null);
  const participantIdRef = useRef<string>(participantId);
  const sessionTokenRef = useRef<string>("");
  const activeSidePanelRef = useRef<SidePanelTab>(null);
  const transportModeRef = useRef<"livekit" | "local-p2p">("local-p2p");
  const audioEnabledRef = useRef(audioEnabled);
  const videoEnabledRef = useRef(videoEnabled);
  const screenSharingRef = useRef(screenSharing);
  const handRaisedRef = useRef(handRaised);
  const displayNameRef = useRef(displayName);
  const waitingPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    activeSidePanelRef.current = activeSidePanel;
  }, [activeSidePanel]);

  useEffect(() => {
    sessionTokenRef.current = sessionToken;
  }, [sessionToken]);

  useEffect(() => {
    transportModeRef.current = transportMode;
  }, [transportMode]);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
  }, [audioEnabled]);

  useEffect(() => {
    videoEnabledRef.current = videoEnabled;
  }, [videoEnabled]);

  useEffect(() => {
    screenSharingRef.current = screenSharing;
  }, [screenSharing]);

  useEffect(() => {
    handRaisedRef.current = handRaised;
  }, [handRaised]);

  useEffect(() => {
    displayNameRef.current = displayName;
  }, [displayName]);

  // Check Google Sign-In status & room access preview
  const refreshAuthAndPreview = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me");
      const data = (await res.json()) as {
        user: AuthUser | null;
        googleConfigured: boolean;
        devLoginAllowed: boolean;
      };
      setAuthUser(data.user);
      setGoogleConfigured(data.googleConfigured);
      setDevLoginAllowed(data.devLoginAllowed);

      if (data.user) {
        setDisplayName(data.user.name);
        const previewRes = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/session`
        );
        if (previewRes.ok) {
          const preview = (await previewRes.json()) as {
            isHost: boolean;
            needsApproval: boolean;
            denied: boolean;
          };
          setIsHost(preview.isHost);
          setNeedsApproval(preview.needsApproval);
          if (preview.denied) {
            setAdmissionState("denied");
          }
        }
      }
    } catch {
      // Handled by UI state
    } finally {
      setAuthLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then(
        async (data: {
          user: AuthUser | null;
          googleConfigured: boolean;
          devLoginAllowed: boolean;
        }) => {
          if (cancelled) return;
          setAuthUser(data.user);
          setGoogleConfigured(data.googleConfigured);
          setDevLoginAllowed(data.devLoginAllowed);

          if (data.user) {
            setDisplayName(data.user.name);
            const previewRes = await fetch(
              `/api/rooms/${encodeURIComponent(roomId)}/session`
            );
            if (!cancelled && previewRes.ok) {
              const preview = (await previewRes.json()) as {
                isHost: boolean;
                needsApproval: boolean;
                denied: boolean;
              };
              setIsHost(preview.isHost);
              setNeedsApproval(preview.needsApproval);
              if (preview.denied) {
                setAdmissionState("denied");
              }
            }
          }
        }
      )
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  // Prune stale remote cursors older than 4 seconds outside render
  useEffect(() => {
    if (Object.keys(remoteCursors).length === 0) return;
    const timer = setInterval(() => {
      const cutoff = Date.now() - 4000;
      setRemoteCursors((prev) => {
        let changed = false;
        const next: Record<string, RemoteCursor> = {};
        for (const [id, cursor] of Object.entries(prev)) {
          if (cursor.updatedAt >= cutoff) {
            next[id] = cursor;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [remoteCursors]);

  // Pre-join camera/mic preview — NEVER stop tracks if handed off to active call!
  useEffect(() => {
    if (!authUser || joined || hasLeftCall) return;
    let cancelled = false;
    let activeStream: MediaStream | null = null;

    async function initPreview() {
      const stream = await acquireBestEffortMedia();
      if (cancelled) {
        if (stream && localStreamRef.current !== stream) {
          stream.getTracks().forEach((t) => t.stop());
        }
        return;
      }

      if (!stream) {
        setAudioEnabled(false);
        setVideoEnabled(false);
        setMediaNotice(
          "No camera/mic detected or permission denied — you can still join, chat, and draw on PDFs."
        );
        return;
      }

      activeStream = stream;
      const hasVid = stream.getVideoTracks().length > 0;
      const hasAud = stream.getAudioTracks().length > 0;

      if (!hasVid) setVideoEnabled(false);
      if (!hasAud) setAudioEnabled(false);

      stream.getAudioTracks().forEach((t) => (t.enabled = audioEnabledRef.current));
      stream.getVideoTracks().forEach((t) => (t.enabled = videoEnabledRef.current));

      setPreviewStream(stream);
      if (!hasVid) {
        setMediaNotice("Microphone ready, no camera detected.");
      } else {
        setMediaNotice(null);
      }
    }

    initPreview();
    return () => {
      cancelled = true;
      // Only stop preview tracks if they were NOT handed off to localStreamRef
      if (activeStream && localStreamRef.current !== activeStream) {
        activeStream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [authUser, joined, hasLeftCall]);

  // Sync preview track enable state
  useEffect(() => {
    if (!joined && previewStream) {
      previewStream.getAudioTracks().forEach((t) => (t.enabled = audioEnabled));
      previewStream.getVideoTracks().forEach((t) => (t.enabled = videoEnabled));
    }
  }, [joined, previewStream, audioEnabled, videoEnabled]);

  // Apply incoming broadcast message to local UI state
  const handleIncomingBroadcast = useCallback((msg: RoomBroadcastMessage) => {
    switch (msg.type) {
      case "pdf-opened":
        setPdfState((prev) => ({
          doc: msg.doc,
          strokes: prev.doc?.docId === msg.doc.docId ? prev.strokes : [],
        }));
        setLiveStrokes({});
        setPdfMinimized(false);
        break;
      case "pdf-closed":
        setPdfState({ doc: null, strokes: [] });
        setLiveStrokes({});
        setRemoteCursors({});
        setPdfMinimized(false);
        break;
      case "pdf-page":
        setPdfState((prev) => {
          if (!prev.doc || prev.doc.docId !== msg.docId) return prev;
          return {
            ...prev,
            doc: { ...prev.doc, currentPage: msg.page },
          };
        });
        break;
      case "stroke-live":
        setLiveStrokes((prev) => ({
          ...prev,
          [msg.stroke.id]: msg.stroke,
        }));
        break;
      case "stroke-commit":
        setLiveStrokes((prev) => {
          const next = { ...prev };
          delete next[msg.stroke.id];
          return next;
        });
        setPdfState((prev) => {
          if (!prev.doc || prev.doc.docId !== msg.docId) return prev;
          if (prev.strokes.some((s) => s.id === msg.stroke.id)) return prev;
          return {
            ...prev,
            strokes: [...prev.strokes, msg.stroke],
          };
        });
        break;
      case "stroke-remove":
        setPdfState((prev) => {
          if (!prev.doc || prev.doc.docId !== msg.docId) return prev;
          const removeSet = new Set(msg.strokeIds);
          return {
            ...prev,
            strokes: prev.strokes.filter((s) => !removeSet.has(s.id)),
          };
        });
        break;
      case "page-clear":
        setPdfState((prev) => {
          if (!prev.doc || prev.doc.docId !== msg.docId) return prev;
          return {
            ...prev,
            strokes: prev.strokes.filter((s) => s.page !== msg.page),
          };
        });
        break;
      case "chat":
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.message.id)) return prev;
          return [...prev, msg.message];
        });
        if (activeSidePanelRef.current !== "chat") {
          setUnreadChat((c) => c + 1);
        }
        break;
      case "reaction":
        setReactions((prev) => [...prev, msg.reaction]);
        setTimeout(() => {
          setReactions((prev) => prev.filter((r) => r.id !== msg.reaction.id));
        }, 3200);
        break;
      case "hand-raise":
        setPeers((prev) => {
          const existing = prev[msg.participantId];
          if (!existing) return prev;
          return {
            ...prev,
            [msg.participantId]: { ...existing, handRaised: msg.handRaised },
          };
        });
        break;
      case "caption":
        setCaptions((prev) => [...prev.slice(-3), msg.caption]);
        setTimeout(() => {
          setCaptions((prev) => prev.filter((c) => c.id !== msg.caption.id));
        }, 6500);
        break;
      case "cursor":
        setRemoteCursors((prev) => ({
          ...prev,
          [msg.participantId]: {
            participantId: msg.participantId,
            participantName: msg.participantName,
            page: msg.page,
            x: msg.x,
            y: msg.y,
            color: msg.color,
            updatedAt: Date.now(),
          },
        }));
        break;
    }
  }, []);

  // Broadcast helper across LiveKit DataChannel and/or Server Sync
  const sendBroadcast = useCallback(
    async (msg: RoomBroadcastMessage) => {
      const isStateful =
        msg.type === "pdf-opened" ||
        msg.type === "pdf-closed" ||
        msg.type === "pdf-page" ||
        msg.type === "stroke-commit" ||
        msg.type === "stroke-remove" ||
        msg.type === "page-clear" ||
        msg.type === "chat" ||
        msg.type === "hand-raise";

      if (transportModeRef.current === "livekit" && livekitRoomRef.current) {
        const room = livekitRoomRef.current;
        const reliable = msg.type !== "stroke-live" && msg.type !== "cursor";
        try {
          const encoded = new TextEncoder().encode(JSON.stringify(msg));
          await room.localParticipant.publishData(encoded, { reliable });
        } catch (err) {
          console.warn("LiveKit publishData failed:", err);
        }

        if (isStateful) {
          fetch(`/api/rooms/${encodeURIComponent(roomId)}/sync`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-meet-session": sessionTokenRef.current,
            },
            body: JSON.stringify({
              senderId: participantIdRef.current,
              broadcast: msg,
              fanout: false,
            }),
          }).catch(() => {});
        }
        return;
      }

      fetch(`/api/rooms/${encodeURIComponent(roomId)}/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-meet-session": sessionTokenRef.current,
        },
        body: JSON.stringify({
          senderId: participantIdRef.current,
          broadcast: msg,
          fanout: true,
        }),
      }).catch(() => {});
    },
    [roomId]
  );

  const sendSignal = useCallback(
    async (signal: Record<string, unknown>, activePid?: string) => {
      await fetch(`/api/rooms/${encodeURIComponent(roomId)}/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-meet-session": sessionTokenRef.current,
        },
        body: JSON.stringify({
          senderId: activePid ?? participantIdRef.current,
          signal,
        }),
      });
    },
    [roomId]
  );

  const getOrCreatePeerConnection = useCallback(
    (remoteId: string) => {
      let pc = peerConnectionsRef.current.get(remoteId);
      if (pc) return pc;

      pc = new RTCPeerConnection(ICE_SERVERS);
      peerConnectionsRef.current.set(remoteId, pc);

      const camStream = localStreamRef.current;
      if (camStream) {
        for (const track of camStream.getTracks()) {
          pc.addTrack(track, camStream);
        }
      }

      const scrStream = localScreenRef.current;
      if (scrStream) {
        const added: RTCRtpSender[] = [];
        for (const track of scrStream.getTracks()) {
          added.push(pc.addTrack(track, scrStream));
        }
        screenSendersRef.current.set(remoteId, added);
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          const curPid = participantIdRef.current;
          sendSignal(
            {
              type: "rtc-ice",
              fromId: curPid,
              targetId: remoteId,
              candidate: e.candidate.toJSON(),
            },
            curPid
          ).catch(() => {});
        }
      };

      const seenStreamIds: string[] = [];
      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (!stream) return;

        if (!seenStreamIds.includes(stream.id)) {
          seenStreamIds.push(stream.id);
        }

        const isSecondStream = seenStreamIds.indexOf(stream.id) > 0;
        if (isSecondStream) {
          setPeerScreenStreams((prev) => ({ ...prev, [remoteId]: stream }));
          stream.onremovetrack = () => {
            if (stream.getTracks().length === 0) {
              setPeerScreenStreams((prev) => {
                const next = { ...prev };
                delete next[remoteId];
                return next;
              });
            }
          };
        } else {
          setPeerStreams((prev) => ({ ...prev, [remoteId]: stream }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc?.connectionState === "failed" || pc?.connectionState === "closed") {
          peerConnectionsRef.current.delete(remoteId);
        }
      };

      return pc;
    },
    [sendSignal]
  );

  const syncLiveKitParticipants = useCallback((room: Room, hostUid?: string | null) => {
    const nextPeers: Record<string, ParticipantState> = {};
    const nextStreams: Record<string, MediaStream> = {};
    const nextScreenStreams: Record<string, MediaStream> = {};

    const attachParticipant = (p: RemoteParticipant) => {
      const camPub = p.getTrackPublication(Track.Source.Camera);
      const micPub = p.getTrackPublication(Track.Source.Microphone);
      const screenPub = p.getTrackPublication(Track.Source.ScreenShare);

      nextPeers[p.identity] = {
        id: p.identity,
        name: p.name || p.identity,
        isHost: hostUid ? p.identity === hostUid : false,
        audioEnabled: micPub ? !micPub.isMuted : false,
        videoEnabled: camPub ? !camPub.isMuted : false,
        screenSharing: Boolean(screenPub && !screenPub.isMuted),
        handRaised: false,
        isSpeaking: p.isSpeaking,
      };

      const mediaTracks: MediaStreamTrack[] = [];
      if (camPub?.track?.mediaStreamTrack) {
        mediaTracks.push(camPub.track.mediaStreamTrack);
      }
      if (micPub?.track?.mediaStreamTrack) {
        mediaTracks.push(micPub.track.mediaStreamTrack);
      }
      if (mediaTracks.length > 0) {
        nextStreams[p.identity] = new MediaStream(mediaTracks);
      }

      if (screenPub?.track?.mediaStreamTrack) {
        nextScreenStreams[p.identity] = new MediaStream([
          screenPub.track.mediaStreamTrack,
        ]);
      }
    };

    room.remoteParticipants.forEach((rp) => attachParticipant(rp));
    setPeers((prev) => {
      const merged: Record<string, ParticipantState> = {};
      for (const [id, p] of Object.entries(nextPeers)) {
        merged[id] = {
          ...p,
          isHost: prev[id]?.isHost ?? p.isHost,
          handRaised: prev[id]?.handRaised ?? false,
        };
      }
      return merged;
    });
    setPeerStreams(nextStreams);
    setPeerScreenStreams(nextScreenStreams);
  }, []);

  const enterAdmittedSession = useCallback(
    async (
      activePid: string,
      token: string,
      hostFlag: boolean,
      cleanName: string
    ) => {
      sessionTokenRef.current = token;
      setSessionToken(token);
      setIsHost(hostFlag);
      setAdmissionState("admitted");

      const res = await fetch("/api/livekit/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-meet-session": token,
        },
        body: JSON.stringify({
          roomId,
          participantId: activePid,
          participantName: cleanName,
        }),
      });
      const data = await res.json();

      if (data.mode === "livekit" && data.token && data.url) {
        setTransportMode("livekit");
        transportModeRef.current = "livekit";

        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
        });
        livekitRoomRef.current = room;

        room.on(RoomEvent.ParticipantConnected, () => syncLiveKitParticipants(room));
        room.on(RoomEvent.ParticipantDisconnected, () => syncLiveKitParticipants(room));
        room.on(RoomEvent.TrackSubscribed, () => syncLiveKitParticipants(room));
        room.on(RoomEvent.TrackUnsubscribed, () => syncLiveKitParticipants(room));
        room.on(RoomEvent.TrackMuted, () => syncLiveKitParticipants(room));
        room.on(RoomEvent.TrackUnmuted, () => syncLiveKitParticipants(room));
        room.on(RoomEvent.ActiveSpeakersChanged, () => syncLiveKitParticipants(room));
        room.on(RoomEvent.DataReceived, (payload) => {
          try {
            const parsed = JSON.parse(
              new TextDecoder().decode(payload)
            ) as RoomBroadcastMessage;
            handleIncomingBroadcast(parsed);
          } catch {
            // Ignore malformed message
          }
        });

        await room.connect(data.url, data.token);
        if (audioEnabledRef.current) {
          await room.localParticipant.setMicrophoneEnabled(true).catch(() => {});
        }
        if (videoEnabledRef.current) {
          await room.localParticipant.setCameraEnabled(true).catch(() => {});
        }

        const snapRes = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/sync`, {
          headers: { "x-meet-session": token },
        });
        if (snapRes.ok) {
          const snap = await snapRes.json();
          if (snap.pdfState) setPdfState(snap.pdfState);
          if (snap.chat) setMessages(snap.chat);
          if (snap.pendingRequests) setPendingRequests(snap.pendingRequests);
        }

        syncLiveKitParticipants(room);
        setJoined(true);
        setJoining(false);
        return;
      }

      // Built-in Local P2P + SSE Sync mode
      setTransportMode("local-p2p");
      transportModeRef.current = "local-p2p";

      const sseUrl = `/api/rooms/${encodeURIComponent(
        roomId
      )}/events?participantId=${encodeURIComponent(
        activePid
      )}&sessionToken=${encodeURIComponent(token)}&audio=${audioEnabledRef.current}&video=${videoEnabledRef.current}`;

      const es = new EventSource(sseUrl);
      eventSourceRef.current = es;

      es.onerror = () => {
        if (es.readyState === EventSource.OPEN) {
          fetch(`/api/rooms/${encodeURIComponent(roomId)}/sync`, {
            headers: { "x-meet-session": token },
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((snap) => {
              if (snap?.pdfState) setPdfState(snap.pdfState);
              if (snap?.chat) setMessages(snap.chat);
              if (snap?.pendingRequests) setPendingRequests(snap.pendingRequests);
            })
            .catch(() => {});
        }
      };

      es.onmessage = async (event) => {
        try {
          const parsed = JSON.parse(event.data) as ServerSSEEvent;
          if (parsed.kind === "init") {
            const nextPeers: Record<string, ParticipantState> = {};
            for (const p of parsed.peers) {
              if (p.id !== activePid) {
                nextPeers[p.id] = p;
                if (activePid < p.id) {
                  const pc = getOrCreatePeerConnection(p.id);
                  const offer = await pc.createOffer();
                  await pc.setLocalDescription(offer);
                  await sendSignal(
                    {
                      type: "rtc-offer",
                      fromId: activePid,
                      targetId: p.id,
                      sdp: offer,
                    },
                    activePid
                  );
                }
              }
            }
            setPeers(nextPeers);
            setPdfState(parsed.pdfState);
            setMessages(parsed.chat);
            if (parsed.pendingRequests) {
              setPendingRequests(parsed.pendingRequests);
            }
          } else if (parsed.kind === "join-request") {
            setPendingRequests((prev) => {
              if (prev.some((r) => r.participantId === parsed.request.participantId)) {
                return prev;
              }
              return [...prev, parsed.request];
            });
          } else if (parsed.kind === "join-request-resolved") {
            setPendingRequests((prev) =>
              prev.filter((r) => r.participantId !== parsed.participantId)
            );
          } else if (parsed.kind === "signal") {
            const sig = parsed.payload;
            if (sig.type === "peer-joined") {
              if (sig.participant.id === activePid) return;
              setPeers((prev) => ({
                ...prev,
                [sig.participant.id]: sig.participant,
              }));
              if (activePid < sig.participant.id) {
                const pc = getOrCreatePeerConnection(sig.participant.id);
                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                await sendSignal(
                  {
                    type: "rtc-offer",
                    fromId: activePid,
                    targetId: sig.participant.id,
                    sdp: offer,
                  },
                  activePid
                );
              }
            } else if (sig.type === "peer-left") {
              peerConnectionsRef.current.get(sig.participantId)?.close();
              peerConnectionsRef.current.delete(sig.participantId);
              setPeers((prev) => {
                const next = { ...prev };
                delete next[sig.participantId];
                return next;
              });
              setPeerStreams((prev) => {
                const next = { ...prev };
                delete next[sig.participantId];
                return next;
              });
              setPeerScreenStreams((prev) => {
                const next = { ...prev };
                delete next[sig.participantId];
                return next;
              });
            } else if (sig.type === "peer-state") {
              if (sig.participant.id === activePid) return;
              setPeers((prev) => ({
                ...prev,
                [sig.participant.id]: sig.participant,
              }));
              if (!sig.participant.screenSharing) {
                setPeerScreenStreams((prev) => {
                  const next = { ...prev };
                  delete next[sig.participant.id];
                  return next;
                });
              }
            } else if (sig.type === "rtc-offer") {
              const pc = getOrCreatePeerConnection(sig.fromId);
              await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await sendSignal(
                {
                  type: "rtc-answer",
                  fromId: activePid,
                  targetId: sig.fromId,
                  sdp: answer,
                },
                activePid
              );
            } else if (sig.type === "rtc-answer") {
              const pc = peerConnectionsRef.current.get(sig.fromId);
              if (pc) {
                await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
              }
            } else if (sig.type === "rtc-ice") {
              const pc = peerConnectionsRef.current.get(sig.fromId);
              if (pc && sig.candidate) {
                await pc.addIceCandidate(new RTCIceCandidate(sig.candidate)).catch(() => {});
              }
            }
          } else if (parsed.kind === "broadcast") {
            handleIncomingBroadcast(parsed.payload);
          }
        } catch (err) {
          console.error("Failed to handle SSE message:", err);
        }
      };

      setJoined(true);
      setJoining(false);
    },
    [roomId, getOrCreatePeerConnection, handleIncomingBroadcast, sendSignal, syncLiveKitParticipants]
  );

  // Poll pending requests for Host when running in LiveKit SFU mode
  useEffect(() => {
    if (!joined || !isHost || transportMode !== "livekit" || !sessionToken) return;
    const timer = setInterval(() => {
      fetch(`/api/rooms/${encodeURIComponent(roomId)}/sync`, {
        headers: { "x-meet-session": sessionToken },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((snap) => {
          if (snap?.pendingRequests) {
            setPendingRequests(snap.pendingRequests);
          }
        })
        .catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [joined, isHost, transportMode, sessionToken, roomId]);

  const stopWaitingPoll = useCallback(() => {
    if (waitingPollRef.current) {
      clearInterval(waitingPollRef.current);
      waitingPollRef.current = null;
    }
  }, []);

  // Join / Ask to Join handler
  const handleJoin = async () => {
    if (!authUser) return;
    const cleanName = authUser.name.trim() || "Guest";
    setDisplayName(cleanName);
    setHasLeftCall(false);
    setJoining(true);
    setJoinError(null);

    // Acquire or hand off local media stream BEFORE changing joined state
    let stream: MediaStream | null = previewStream;
    if (!stream) {
      stream = await acquireBestEffortMedia();
    }

    if (stream) {
      const hasVid = stream.getVideoTracks().length > 0;
      const hasAud = stream.getAudioTracks().length > 0;
      if (!hasVid) setVideoEnabled(false);
      if (!hasAud) setAudioEnabled(false);

      stream.getAudioTracks().forEach((t) => (t.enabled = hasAud && audioEnabled));
      stream.getVideoTracks().forEach((t) => (t.enabled = hasVid && videoEnabled));
      localStreamRef.current = stream;
      setLocalStream(stream);
      setPreviewStream(null);
    }

    try {
      let activePid = participantIdRef.current;
      let sessionRes = await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/session`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ participantId: activePid }),
        }
      );

      if (sessionRes.status === 409) {
        activePid = `user-${crypto.randomUUID().slice(0, 12)}`;
        sessionStorage.setItem("meet-pdf-participant-id", activePid);
        participantIdRef.current = activePid;
        setParticipantId(activePid);
        sessionRes = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/session`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ participantId: activePid }),
          }
        );
      }

      if (!sessionRes.ok) {
        const errData = await sessionRes.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to establish room session");
      }

      const entry = (await sessionRes.json()) as
        | { status: "admitted"; sessionToken: string; isHost: boolean }
        | { status: "pending"; requestToken: string }
        | { status: "denied" };

      if (entry.status === "denied") {
        setAdmissionState("denied");
        setJoining(false);
        return;
      }

      if (entry.status === "pending") {
        setAdmissionState("waiting");
        setJoining(false);
        stopWaitingPoll();

        waitingPollRef.current = setInterval(async () => {
          try {
            const pollRes = await fetch(
              `/api/rooms/${encodeURIComponent(
                roomId
              )}/session?participantId=${encodeURIComponent(
                activePid
              )}&requestToken=${encodeURIComponent(entry.requestToken)}`
            );
            if (!pollRes.ok) return;
            const statusData = (await pollRes.json()) as
              | { status: "pending" }
              | { status: "admitted"; sessionToken: string; isHost: boolean }
              | { status: "denied" };

            if (statusData.status === "admitted") {
              stopWaitingPoll();
              await enterAdmittedSession(
                activePid,
                statusData.sessionToken,
                statusData.isHost,
                cleanName
              );
            } else if (statusData.status === "denied") {
              stopWaitingPoll();
              setAdmissionState("denied");
            }
          } catch {
            // Retry on next poll tick
          }
        }, 1500);
        return;
      }

      await enterAdmittedSession(
        activePid,
        entry.sessionToken,
        entry.isHost,
        cleanName
      );
    } catch (err) {
      console.error("Join failed:", err);
      setJoinError(
        err instanceof Error ? err.message : "Could not join the meeting."
      );
      setJoining(false);
    }
  };

  // Host Admit / Deny action
  const handleAdmitDeny = async (
    targetParticipantId: string,
    action: "admit" | "deny"
  ) => {
    setPendingRequests((prev) =>
      prev.filter((r) => r.participantId !== targetParticipantId)
    );
    await fetch(`/api/rooms/${encodeURIComponent(roomId)}/admit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-meet-session": sessionTokenRef.current,
      },
      body: JSON.stringify({ participantId: targetParticipantId, action }),
    }).catch(() => {});
  };

  const cleanupConnections = useCallback(() => {
    stopWaitingPoll();
    livekitRoomRef.current?.disconnect();
    livekitRoomRef.current = null;
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    peerConnectionsRef.current.forEach((pc) => pc.close());
    peerConnectionsRef.current.clear();
    screenSendersRef.current.clear();
    sessionTokenRef.current = "";
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    localScreenRef.current?.getTracks().forEach((t) => t.stop());
    localScreenRef.current = null;
  }, [stopWaitingPoll]);

  useEffect(() => {
    return () => {
      cleanupConnections();
    };
  }, [cleanupConnections]);

  const handleLeave = () => {
    cleanupConnections();
    setLocalStream(null);
    setLocalScreenStream(null);
    setPeers({});
    setPeerStreams({});
    setPeerScreenStreams({});
    setPendingRequests([]);
    setScreenSharing(false);
    setJoined(false);
    setAdmissionState("idle");
    setHasLeftCall(true);
  };

  const syncLocalPeerState = useCallback(
    (overrides?: Partial<ParticipantState>) => {
      if (transportModeRef.current !== "local-p2p") return;
      const curPid = participantIdRef.current;
      sendSignal(
        {
          type: "peer-state",
          participant: {
            id: curPid,
            name: displayNameRef.current,
            audioEnabled: overrides?.audioEnabled ?? audioEnabledRef.current,
            videoEnabled: overrides?.videoEnabled ?? videoEnabledRef.current,
            screenSharing: overrides?.screenSharing ?? screenSharingRef.current,
            handRaised: overrides?.handRaised ?? handRaisedRef.current,
          },
        },
        curPid
      ).catch(() => {});
    },
    [sendSignal]
  );

  // Helper to attach/renegotiate a newly acquired camera or mic track mid-call
  const attachNewLocalTrack = async (newTrack: MediaStreamTrack) => {
    const existing = localStreamRef.current;
    const updatedStream = existing
      ? new MediaStream([
          ...existing.getTracks().filter((t) => t.kind !== newTrack.kind),
          newTrack,
        ])
      : new MediaStream([newTrack]);

    localStreamRef.current = updatedStream;
    setLocalStream(updatedStream);

    if (transportModeRef.current === "local-p2p") {
      const curPid = participantIdRef.current;
      for (const [remoteId, pc] of peerConnectionsRef.current.entries()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === newTrack.kind);
        if (sender) {
          await sender.replaceTrack(newTrack).catch(() => {});
        } else {
          pc.addTrack(newTrack, updatedStream);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendSignal(
            { type: "rtc-offer", fromId: curPid, targetId: remoteId, sdp: offer },
            curPid
          );
        }
      }
    }
  };

  const handleToggleAudio = async () => {
    const next = !audioEnabled;
    if (transportMode === "livekit" && livekitRoomRef.current) {
      setAudioEnabled(next);
      await livekitRoomRef.current.localParticipant
        .setMicrophoneEnabled(next)
        .catch(() => {});
      return;
    }

    const stream = localStreamRef.current;
    const liveAud = stream?.getAudioTracks().filter((t) => t.readyState === "live") ?? [];

    if (next && liveAud.length === 0) {
      try {
        const fresh = await navigator.mediaDevices.getUserMedia({ audio: true });
        const track = fresh.getAudioTracks()[0];
        if (track) {
          await attachNewLocalTrack(track);
          setAudioEnabled(true);
          syncLocalPeerState({ audioEnabled: true });
          return;
        }
      } catch {
        setMediaNotice("Microphone permission denied or no microphone detected.");
        setAudioEnabled(false);
        return;
      }
    }

    setAudioEnabled(next);
    liveAud.forEach((t) => (t.enabled = next));
    syncLocalPeerState({ audioEnabled: next });
  };

  const handleToggleVideo = async () => {
    const next = !videoEnabled;
    if (transportMode === "livekit" && livekitRoomRef.current) {
      setVideoEnabled(next);
      await livekitRoomRef.current.localParticipant
        .setCameraEnabled(next)
        .catch(() => {});
      return;
    }

    const stream = localStreamRef.current;
    const liveVid = stream?.getVideoTracks().filter((t) => t.readyState === "live") ?? [];

    if (next && liveVid.length === 0) {
      try {
        const fresh = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        const track = fresh.getVideoTracks()[0];
        if (track) {
          await attachNewLocalTrack(track);
          setVideoEnabled(true);
          syncLocalPeerState({ videoEnabled: true });
          return;
        }
      } catch {
        setMediaNotice("Camera permission denied or no camera detected.");
        setVideoEnabled(false);
        return;
      }
    }

    setVideoEnabled(next);
    liveVid.forEach((t) => (t.enabled = next));
    syncLocalPeerState({ videoEnabled: next });
  };

  const handleToggleScreenShare = async () => {
    if (transportMode === "livekit" && livekitRoomRef.current) {
      const next = !screenSharing;
      try {
        await livekitRoomRef.current.localParticipant.setScreenShareEnabled(next);
        setScreenSharing(next);
      } catch {
        setScreenSharing(false);
      }
      return;
    }

    const stopLocalP2PScreenShare = async () => {
      localScreenRef.current?.getTracks().forEach((t) => t.stop());
      localScreenRef.current = null;
      setLocalScreenStream(null);
      setScreenSharing(false);
      syncLocalPeerState({ screenSharing: false });

      const curPid = participantIdRef.current;
      for (const [remoteId, pc] of peerConnectionsRef.current.entries()) {
        const senders = screenSendersRef.current.get(remoteId) ?? [];
        for (const sender of senders) {
          try {
            pc.removeTrack(sender);
          } catch {
            // Ignore already removed sender
          }
        }
        screenSendersRef.current.delete(remoteId);
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendSignal(
            {
              type: "rtc-offer",
              fromId: curPid,
              targetId: remoteId,
              sdp: offer,
            },
            curPid
          );
        } catch {
          // Ignore closed peer
        }
      }
    };

    if (screenSharing) {
      await stopLocalP2PScreenShare();
      return;
    }

    try {
      const scr = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      localScreenRef.current = scr;
      setLocalScreenStream(scr);
      setScreenSharing(true);
      syncLocalPeerState({ screenSharing: true });

      const curPid = participantIdRef.current;
      for (const [remoteId, pc] of peerConnectionsRef.current.entries()) {
        const added: RTCRtpSender[] = [];
        for (const track of scr.getTracks()) {
          added.push(pc.addTrack(track, scr));
        }
        screenSendersRef.current.set(remoteId, added);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await sendSignal(
          {
            type: "rtc-offer",
            fromId: curPid,
            targetId: remoteId,
            sdp: offer,
          },
          curPid
        );
      }

      scr.getVideoTracks()[0]?.addEventListener("ended", () => {
        stopLocalP2PScreenShare().catch(() => {});
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "AbortError") {
        showToast("Screen sharing was canceled or permission denied.");
      } else {
        showToast("Screen sharing is unavailable in this browser.");
      }
    }
  };

  const handleToggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    sendBroadcast({
      type: "hand-raise",
      participantId,
      handRaised: next,
    });
    syncLocalPeerState({ handRaised: next });
  };

  const handleSendReaction = (emoji: string) => {
    const reaction: ReactionBurst = {
      id: crypto.randomUUID(),
      senderId: participantId,
      senderName: displayName,
      emoji,
      timestamp: Date.now(),
    };
    handleIncomingBroadcast({ type: "reaction", reaction });
    sendBroadcast({ type: "reaction", reaction });
  };

  const handleSendChat = (text: string) => {
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      senderId: participantId,
      senderName: displayName,
      text,
      timestamp: Date.now(),
    };
    handleIncomingBroadcast({ type: "chat", message });
    sendBroadcast({ type: "chat", message });
  };

  useEffect(() => {
    if (!joined || !captionsEnabled) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = "en-US";

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      const last = event.results[event.results.length - 1];
      if (last && last[0]?.transcript) {
        const caption: CaptionLine = {
          id: crypto.randomUUID(),
          senderId: participantIdRef.current,
          senderName: displayNameRef.current,
          text: last[0].transcript.trim(),
          timestamp: Date.now(),
        };
        handleIncomingBroadcast({ type: "caption", caption });
        sendBroadcast({ type: "caption", caption });
      }
    };

    try {
      recognition.start();
    } catch {
      // Ignore already started
    }

    return () => {
      try {
        recognition.stop();
      } catch {
        // Ignore
      }
    };
  }, [joined, captionsEnabled, handleIncomingBroadcast, sendBroadcast]);

  const handleSelectPdfFile = async (file: File) => {
    try {
      setIsUploadingPdf(true);
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/pdf", {
        method: "POST",
        headers: {
          "x-meet-room": roomId,
          "x-meet-session": sessionTokenRef.current,
        },
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to upload PDF");
        return;
      }

      const uploaded = (await res.json()) as { docId: string; fileName: string };

      let pageCount = 1;
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const loaded = await pdfjs.getDocument({
          url: `/api/pdf/${encodeURIComponent(uploaded.docId)}`,
          httpHeaders: {
            "x-meet-room": roomId,
            "x-meet-session": sessionTokenRef.current,
          },
        }).promise;
        pageCount = loaded.numPages || 1;
      } catch {
        pageCount = 1;
      }

      const doc: PdfDocumentMeta = {
        docId: uploaded.docId,
        fileName: uploaded.fileName,
        pageCount,
        currentPage: 1,
        uploadedById: participantId,
        uploadedByName: displayName,
        uploadedAt: Date.now(),
      };

      const msg: RoomBroadcastMessage = { type: "pdf-opened", doc };
      handleIncomingBroadcast(msg);
      await sendBroadcast(msg);
    } catch (err) {
      console.error("PDF upload error:", err);
      alert("Could not upload PDF.");
    } finally {
      setIsUploadingPdf(false);
    }
  };

  const handlePageChange = (page: number) => {
    if (!pdfState.doc) return;
    const msg: RoomBroadcastMessage = {
      type: "pdf-page",
      docId: pdfState.doc.docId,
      page,
      byId: participantId,
      byName: displayName,
    };
    handleIncomingBroadcast(msg);
    sendBroadcast(msg);
  };

  const handleStrokeLive = (stroke: PdfStroke) => {
    if (!pdfState.doc) return;
    sendBroadcast({
      type: "stroke-live",
      docId: pdfState.doc.docId,
      stroke,
    });
  };

  const handleStrokeCommit = (stroke: PdfStroke) => {
    if (!pdfState.doc) return;
    const msg: RoomBroadcastMessage = {
      type: "stroke-commit",
      docId: pdfState.doc.docId,
      stroke,
    };
    handleIncomingBroadcast(msg);
    sendBroadcast(msg);
  };

  const handleStrokeRemove = (strokeIds: string[]) => {
    if (!pdfState.doc || strokeIds.length === 0) return;
    const msg: RoomBroadcastMessage = {
      type: "stroke-remove",
      docId: pdfState.doc.docId,
      strokeIds,
    };
    handleIncomingBroadcast(msg);
    sendBroadcast(msg);
  };

  const handlePageClear = (page: number) => {
    if (!pdfState.doc) return;
    const msg: RoomBroadcastMessage = {
      type: "page-clear",
      docId: pdfState.doc.docId,
      page,
      byId: participantId,
      byName: displayName,
    };
    handleIncomingBroadcast(msg);
    sendBroadcast(msg);
  };

  const handleClosePdf = () => {
    const msg: RoomBroadcastMessage = {
      type: "pdf-closed",
      byId: participantId,
      byName: displayName,
    };
    handleIncomingBroadcast(msg);
    sendBroadcast(msg);
  };

  const handleCursorMove = (
    page: number,
    x: number,
    y: number,
    color: string,
    active: boolean
  ) => {
    sendBroadcast({
      type: "cursor",
      participantId,
      participantName: displayName,
      page,
      x,
      y,
      color,
      active,
    });
  };

  const localParticipant: ParticipantState = {
    id: participantId,
    userId: authUser?.sub,
    name: displayName,
    picture: authUser?.picture,
    isHost,
    isLocal: true,
    audioEnabled,
    videoEnabled,
    screenSharing,
    handRaised,
  };

  const allParticipants: ParticipantState[] = [
    localParticipant,
    ...Object.values(peers),
  ];

  let activeScreenEntry: { participant: ParticipantState; stream: MediaStream } | null = null;
  if (localScreenStream) {
    activeScreenEntry = {
      participant: localParticipant,
      stream: localScreenStream,
    };
  } else {
    for (const [pid, s] of Object.entries(peerScreenStreams)) {
      const p = peers[pid];
      if (p) {
        activeScreenEntry = { participant: p, stream: s };
        break;
      }
    }
  }

  const showPdfStage = Boolean(pdfState.doc && !pdfMinimized);

  // ======================================
  // 1. LOADING / GOOGLE SIGN-IN REQUIRED
  // ======================================
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#202124] text-white flex items-center justify-center">
        <div className="text-sm text-gray-300">Checking Google Sign-In...</div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="min-h-screen bg-[#111215] text-white flex flex-col items-center justify-center p-4">
        <GoogleAuthGate
          nextPath={`/room/${encodeURIComponent(roomId)}`}
          googleConfigured={googleConfigured}
          devLoginAllowed={devLoginAllowed}
          authError={authError}
          onBack={() => router.push("/")}
          onDevLoggedIn={() => refreshAuthAndPreview()}
        />
      </div>
    );
  }

  // ======================================
  // 2. POST-CALL "YOU LEFT" SCREEN
  // ======================================
  if (hasLeftCall) {
    return (
      <div className="min-h-screen bg-[#202124] text-white flex flex-col items-center justify-center p-6 text-center space-y-6">
        <h1 className="text-3xl font-normal">You left the meeting</h1>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={() => setHasLeftCall(false)}
            className="px-6 py-2.5 rounded-full border border-white/20 text-[#8ab4f8] hover:bg-white/5 text-sm font-medium transition cursor-pointer"
          >
            Rejoin
          </button>
          <button
            onClick={() => router.push("/")}
            className="px-6 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1b66c9] text-white text-sm font-medium transition cursor-pointer"
          >
            Return to home screen
          </button>
        </div>
      </div>
    );
  }

  // ======================================
  // 3. WAITING FOR HOST ADMISSION / DENIED
  // ======================================
  if (!joined && (admissionState === "waiting" || admissionState === "denied")) {
    return (
      <div className="min-h-screen bg-[#202124] text-white flex flex-col">
        <header className="px-6 py-4 flex items-center justify-between border-b border-white/10">
          <button
            onClick={() => {
              stopWaitingPoll();
              setAdmissionState("idle");
              router.push("/");
            }}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-sm text-gray-200 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <div className="text-xs sm:text-sm text-gray-300 bg-white/5 px-3 py-1.5 rounded-full border border-white/10">
            Room: <span className="font-mono text-white">{roomId}</span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#17181b] border border-white/10 rounded-3xl p-8 text-center space-y-5 shadow-2xl">
            {admissionState === "waiting" ? (
              <>
                <div className="w-14 h-14 mx-auto rounded-full bg-[#1a73e8]/20 border border-[#8ab4f8]/30 flex items-center justify-center">
                  <Clock className="w-7 h-7 text-[#8ab4f8] animate-pulse" />
                </div>
                <h2 className="text-2xl font-normal">Asking to be let in...</h2>
                <p className="text-sm text-gray-400">
                  Signed in as <strong className="text-white">{authUser.email}</strong>.
                  You&apos;ll join as soon as the meeting creator admits you.
                </p>
                <button
                  onClick={() => {
                    stopWaitingPoll();
                    setAdmissionState("idle");
                  }}
                  className="px-5 py-2.5 rounded-full border border-white/15 text-sm text-gray-200 hover:bg-white/10 transition cursor-pointer"
                >
                  Cancel request
                </button>
              </>
            ) : (
              <>
                <div className="w-14 h-14 mx-auto rounded-full bg-red-500/20 border border-red-500/30 flex items-center justify-center">
                  <ShieldAlert className="w-7 h-7 text-red-400" />
                </div>
                <h2 className="text-2xl font-normal">You can&apos;t join this call</h2>
                <p className="text-sm text-gray-400">
                  The meeting creator denied entry to this call.
                </p>
                <button
                  onClick={() => router.push("/")}
                  className="px-6 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1b66c9] text-white text-sm font-medium transition cursor-pointer"
                >
                  Return to home screen
                </button>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  // ======================================
  // 4. PRE-JOIN LOBBY (GREEN ROOM)
  // ======================================
  if (!joined) {
    const localPreviewParticipant: ParticipantState = {
      id: participantId,
      name: authUser.name || displayName,
      isHost,
      isLocal: true,
      audioEnabled,
      videoEnabled,
      screenSharing: false,
      handRaised: false,
    };

    return (
      <div className="min-h-screen bg-[#202124] text-white flex flex-col">
        <header className="px-6 py-4 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push("/")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-sm text-gray-200 border border-white/10 transition cursor-pointer"
              title="Back to home screen"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#1a73e8] to-[#34a853] flex items-center justify-center shadow-lg">
              <Pencil className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="text-lg font-medium tracking-tight">Meet</span>
              <span className="text-lg font-light text-gray-300 ml-1.5">
                PDF Collab
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline text-xs text-gray-400">
              {authUser.email}
            </span>
            <div className="text-xs sm:text-sm text-gray-300 bg-white/5 px-3 py-1.5 rounded-full border border-white/10">
              Room: <span className="font-mono text-white">{roomId}</span>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* Left: Video Preview */}
            <div className="lg:col-span-7 space-y-4">
              <div className="relative aspect-video rounded-2xl overflow-hidden bg-[#17181b] border border-white/10 shadow-2xl">
                <VideoTile
                  participant={localPreviewParticipant}
                  stream={previewStream}
                />

                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-3 z-10">
                  <button
                    onClick={() => setAudioEnabled((v) => !v)}
                    className={`w-12 h-12 rounded-full flex items-center justify-center border transition shadow-lg cursor-pointer ${
                      audioEnabled
                        ? "bg-[#202124]/80 hover:bg-[#3c4043] border-white/25 text-white"
                        : "bg-[#ea4335] border-[#ea4335] text-white"
                    }`}
                    title={audioEnabled ? "Mute mic" : "Unmute mic"}
                  >
                    {audioEnabled ? (
                      <Mic className="w-5 h-5" />
                    ) : (
                      <MicOff className="w-5 h-5" />
                    )}
                  </button>
                  <button
                    onClick={() => setVideoEnabled((v) => !v)}
                    className={`w-12 h-12 rounded-full flex items-center justify-center border transition shadow-lg cursor-pointer ${
                      videoEnabled
                        ? "bg-[#202124]/80 hover:bg-[#3c4043] border-white/25 text-white"
                        : "bg-[#ea4335] border-[#ea4335] text-white"
                    }`}
                    title={videoEnabled ? "Turn off camera" : "Turn on camera"}
                  >
                    {videoEnabled ? (
                      <Video className="w-5 h-5" />
                    ) : (
                      <VideoOff className="w-5 h-5" />
                    )}
                  </button>
                </div>
              </div>

              {mediaNotice && (
                <p className="text-xs text-amber-300/90 text-center">{mediaNotice}</p>
              )}
            </div>

            {/* Right: Google Identity & Join */}
            <div className="lg:col-span-5 flex flex-col items-center lg:items-start text-center lg:text-left space-y-5">
              <div className="space-y-2">
                <h1 className="text-2xl sm:text-3xl font-normal text-white">
                  {needsApproval ? "Ready to ask to join?" : "Ready to join?"}
                </h1>
                <p className="text-sm text-gray-400">
                  {needsApproval
                    ? "The meeting creator must admit you before you enter."
                    : "You are the meeting creator (Host). Only you can admit other people."}
                </p>
              </div>

              <div className="w-full max-w-sm p-3.5 rounded-2xl bg-[#2b2d31] border border-white/10 text-left space-y-0.5">
                <div className="text-[11px] text-gray-400">Signed in as</div>
                <div className="text-sm font-medium text-white">
                  {authUser.name}
                </div>
                <div className="text-xs text-gray-400">{authUser.email}</div>
              </div>

              {joinError && <p className="text-sm text-red-400">{joinError}</p>}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  onClick={handleJoin}
                  disabled={joining}
                  className="px-8 py-3 rounded-full bg-[#1a73e8] hover:bg-[#1b66c9] text-white font-medium shadow-lg shadow-[#1a73e8]/30 transition disabled:opacity-60 cursor-pointer"
                >
                  {joining
                    ? "Connecting..."
                    : needsApproval
                    ? "Ask to join"
                    : "Join now"}
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs text-gray-400 pt-2">
                <Sparkles className="w-4 h-4 text-[#8ab4f8]" />
                <span>
                  Click <strong className="text-gray-200">Share PDF</strong> beside
                  Present now once inside to draw together.
                </span>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ======================================
  // 5. ACTIVE MEETING ROOM
  // ======================================
  const gridColsClass =
    allParticipants.length <= 1
      ? "grid-cols-1 max-w-4xl mx-auto"
      : allParticipants.length === 2
      ? "grid-cols-1 md:grid-cols-2"
      : allParticipants.length <= 4
      ? "grid-cols-1 sm:grid-cols-2"
      : "grid-cols-2 lg:grid-cols-3";

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#202124] text-white flex flex-col">
      {/* Minimized PDF notification banner */}
      {pdfState.doc && pdfMinimized && (
        <div className="px-4 py-2 bg-[#1a73e8]/20 border-b border-[#8ab4f8]/30 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-[#a8c7fa]">
            <FileText className="w-4 h-4" />
            <span>
              <strong>{pdfState.doc.uploadedByName}</strong> shared{" "}
              <strong>{pdfState.doc.fileName}</strong>
            </span>
          </div>
          <button
            onClick={() => setPdfMinimized(false)}
            className="px-3 py-1 rounded-full bg-[#8ab4f8] text-[#202124] font-medium hover:bg-[#a8c7fa] transition"
          >
            Open PDF & Pencil
          </button>
        </div>
      )}

      {/* Host Floating Admission Card (Google Meet style) */}
      {isHost && pendingRequests.length > 0 && (
        <div className="fixed top-4 right-4 z-50 w-80 bg-[#292b2f] border border-white/15 rounded-2xl p-4 shadow-2xl space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[#8ab4f8]">
            <UserCheck className="w-4 h-4" />
            <span>
              {pendingRequests.length === 1
                ? "Someone wants to join this call"
                : `${pendingRequests.length} people want to join`}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-[#1a73e8] text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {pendingRequests[0].name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-white truncate">
                {pendingRequests[0].name}
              </div>
              <div className="text-xs text-gray-400 truncate">
                {pendingRequests[0].email}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={() =>
                handleAdmitDeny(pendingRequests[0].participantId, "deny")
              }
              className="px-3.5 py-1.5 rounded-full text-xs font-medium text-gray-300 hover:bg-white/10 transition cursor-pointer"
            >
              Deny
            </button>
            <button
              onClick={() =>
                handleAdmitDeny(pendingRequests[0].participantId, "admit")
              }
              className="px-4 py-1.5 rounded-full text-xs font-medium bg-[#8ab4f8] text-[#202124] hover:bg-[#a8c7fa] transition cursor-pointer"
            >
              Admit
            </button>
          </div>
        </div>
      )}

      {/* Main Stage + Filmstrip + Side Panel */}
      <div className="relative flex-1 min-h-0 flex gap-3 p-3 sm:p-4 overflow-hidden">
        {showPdfStage && pdfState.doc ? (
          <>
            <div className="flex-1 min-w-0 h-full">
              <PdfStage
                key={pdfState.doc.docId}
                roomId={roomId}
                sessionToken={sessionToken}
                doc={pdfState.doc}
                strokes={pdfState.strokes}
                liveStrokes={liveStrokes}
                remoteCursors={remoteCursors}
                localUserId={participantId}
                localUserName={displayName}
                onPageChange={handlePageChange}
                onStrokeLive={handleStrokeLive}
                onStrokeCommit={handleStrokeCommit}
                onStrokeRemove={handleStrokeRemove}
                onPageClear={handlePageClear}
                onUploadNewPdf={handleSelectPdfFile}
                onClosePdf={handleClosePdf}
                onCursorMove={handleCursorMove}
                isUploading={isUploadingPdf}
              />
            </div>

            <div className="hidden lg:flex flex-col gap-2.5 w-60 xl:w-64 shrink-0 overflow-y-auto pr-0.5">
              {activeScreenEntry && (
                <VideoTile
                  participant={activeScreenEntry.participant}
                  stream={activeScreenEntry.stream}
                  isScreenShare
                  compact
                />
              )}
              {allParticipants.map((p) => (
                <VideoTile
                  key={p.id}
                  participant={p}
                  stream={p.isLocal ? localStream : peerStreams[p.id] ?? null}
                  compact
                />
              ))}
            </div>
          </>
        ) : activeScreenEntry ? (
          <>
            <div className="flex-1 min-w-0 h-full">
              <VideoTile
                participant={activeScreenEntry.participant}
                stream={activeScreenEntry.stream}
                isScreenShare
              />
            </div>

            <div className="hidden md:flex flex-col gap-2.5 w-56 lg:w-64 shrink-0 overflow-y-auto">
              {allParticipants.map((p) => (
                <VideoTile
                  key={p.id}
                  participant={p}
                  stream={p.isLocal ? localStream : peerStreams[p.id] ?? null}
                  compact
                />
              ))}
            </div>
          </>
        ) : (
          <div
            className={`flex-1 min-w-0 h-full grid gap-3 auto-rows-fr ${gridColsClass}`}
          >
            {allParticipants
              .slice()
              .sort((a, b) => (a.id === pinnedId ? -1 : b.id === pinnedId ? 1 : 0))
              .map((p) => (
                <VideoTile
                  key={p.id}
                  participant={p}
                  stream={p.isLocal ? localStream : peerStreams[p.id] ?? null}
                  pinned={pinnedId === p.id}
                  onTogglePin={() =>
                    setPinnedId((prev) => (prev === p.id ? null : p.id))
                  }
                />
              ))}
          </div>
        )}

        <SidePanels
          activeTab={activeSidePanel}
          onClose={() => setActiveSidePanel(null)}
          roomId={roomId}
          transportMode={transportMode}
          participants={allParticipants}
          messages={messages}
          localUserId={participantId}
          isHost={isHost}
          pendingRequests={pendingRequests}
          onAdmitDeny={handleAdmitDeny}
          onSendMessage={handleSendChat}
        />

        {/* Floating Emoji Reactions */}
        <div className="pointer-events-none absolute bottom-6 left-8 flex flex-col gap-2 z-30">
          {reactions.map((r) => (
            <div
              key={r.id}
              className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/70 backdrop-blur border border-white/10 shadow-lg animate-bounce"
            >
              <span className="text-2xl">{r.emoji}</span>
              <span className="text-xs text-gray-200">{r.senderName}</span>
            </div>
          ))}
        </div>

        {/* Live Captions Bar */}
        {captionsEnabled && captions.length > 0 && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 max-w-2xl w-[90%] bg-black/80 backdrop-blur px-4 py-2.5 rounded-xl border border-white/10 text-center space-y-1 z-30">
            {captions.slice(-2).map((c) => (
              <p key={c.id} className="text-sm text-white">
                <span className="font-semibold text-[#8ab4f8] mr-1.5">
                  {c.senderName}:
                </span>
                {c.text}
              </p>
            ))}
          </div>
        )}

        {/* Action Toast */}
        {uiToast && (
          <div
            role="status"
            aria-live="polite"
            className="absolute bottom-4 right-4 max-w-sm px-4 py-2.5 rounded-xl bg-[#292b2f]/95 border border-white/15 text-xs text-gray-100 shadow-2xl z-40"
          >
            {uiToast}
          </div>
        )}
      </div>

      {/* Bottom Google Meet Control Bar */}
      <ControlBar
        roomId={roomId}
        audioEnabled={audioEnabled}
        videoEnabled={videoEnabled}
        screenSharing={screenSharing}
        pdfActive={Boolean(pdfState.doc)}
        handRaised={handRaised}
        captionsEnabled={captionsEnabled}
        participantCount={allParticipants.length}
        unreadChatCount={unreadChat}
        activeSidePanel={activeSidePanel}
        onToggleAudio={handleToggleAudio}
        onToggleVideo={handleToggleVideo}
        onToggleScreenShare={handleToggleScreenShare}
        onSelectPdfFile={handleSelectPdfFile}
        onTogglePdfView={() => setPdfMinimized((m) => !m)}
        onToggleHand={handleToggleHand}
        onToggleCaptions={() => setCaptionsEnabled((c) => !c)}
        onSendReaction={handleSendReaction}
        onToggleSidePanel={(tab) => {
          setActiveSidePanel((prev) => {
            const next = prev === tab ? null : tab;
            if (next === "chat") setUnreadChat(0);
            return next;
          });
        }}
        onLeave={handleLeave}
        isUploadingPdf={isUploadingPdf}
      />
    </div>
  );
}
