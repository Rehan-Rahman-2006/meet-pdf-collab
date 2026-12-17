"use client";

import React, { useEffect, useRef, useState } from "react";
import { Crown, Hand, Mic, MicOff, MonitorUp, Pin } from "lucide-react";
import type { ParticipantState } from "@/lib/types";

interface VideoTileProps {
  participant: ParticipantState;
  stream: MediaStream | null;
  isScreenShare?: boolean;
  compact?: boolean;
  pinned?: boolean;
  onTogglePin?: () => void;
}

const AVATAR_COLORS = [
  "#1a73e8",
  "#d93025",
  "#188038",
  "#e37400",
  "#8430ce",
  "#007b83",
];

function pickAvatarColor(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function checkStreamHasLiveVideo(stream: MediaStream | null): boolean {
  if (!stream) return false;
  return stream
    .getVideoTracks()
    .some((t) => t.readyState === "live" && t.enabled);
}

export default function VideoTile({
  participant,
  stream,
  isScreenShare = false,
  compact = false,
  pinned = false,
  onTogglePin,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [, setTrackSignal] = useState(0);

  // Subscribe to track/stream lifecycle events so camera updates never get stale
  useEffect(() => {
    if (!stream) return;
    const bump = () => setTrackSignal((v) => v + 1);

    const tracks = stream.getTracks();
    tracks.forEach((t) => {
      t.addEventListener("ended", bump);
      t.addEventListener("mute", bump);
      t.addEventListener("unmute", bump);
    });
    stream.addEventListener("addtrack", bump);
    stream.addEventListener("removetrack", bump);

    return () => {
      tracks.forEach((t) => {
        t.removeEventListener("ended", bump);
        t.removeEventListener("mute", bump);
        t.removeEventListener("unmute", bump);
      });
      stream.removeEventListener("addtrack", bump);
      stream.removeEventListener("removetrack", bump);
    };
  }, [stream]);

  const hasLiveVideo = checkStreamHasLiveVideo(stream);
  const showVideo = isScreenShare
    ? Boolean(stream && stream.getVideoTracks().some((t) => t.readyState === "live"))
    : participant.videoEnabled && hasLiveVideo;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.play().catch(() => {
        // Autoplay handled by muted/user gesture
      });
    } else {
      el.srcObject = null;
    }
  }, [stream, showVideo]);

  const avatarBg = pickAvatarColor(participant.id || participant.name);

  return (
    <div
      className={`group relative overflow-hidden rounded-2xl bg-[#292b2f] border transition-all flex items-center justify-center ${
        participant.isSpeaking
          ? "border-[#8ab4f8] ring-2 ring-[#8ab4f8]/50"
          : "border-white/10"
      } ${compact ? "aspect-video min-h-[120px]" : "w-full h-full min-h-[180px]"}`}
    >
      {/* Hidden or visible media element (still plays remote audio when video is off) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={participant.isLocal || isScreenShare}
        className={`w-full h-full ${
          isScreenShare ? "object-contain bg-black" : "object-cover"
        } ${participant.isLocal && !isScreenShare ? "-scale-x-100" : ""} ${
          showVideo ? "opacity-100" : "opacity-0 absolute inset-0 pointer-events-none"
        }`}
      />

      {/* Avatar fallback when camera is off */}
      {!showVideo && (
        <div className="flex flex-col items-center justify-center gap-2 select-none">
          <div
            className={`rounded-full flex items-center justify-center font-semibold text-white shadow-lg ${
              compact ? "w-12 h-12 text-base" : "w-20 h-20 text-2xl"
            }`}
            style={{ backgroundColor: avatarBg }}
          >
            {getInitials(participant.name)}
          </div>
        </div>
      )}

      {/* Top-left: Hand Raised or Screen Share badge */}
      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
        {participant.handRaised && !isScreenShare && (
          <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-[#fde047] text-[#202124] text-xs font-medium shadow">
            <Hand className="w-3.5 h-3.5" />
            {!compact && <span>Raised hand</span>}
          </div>
        )}
        {isScreenShare && (
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#202124]/85 backdrop-blur text-white text-xs font-medium border border-white/15">
            <MonitorUp className="w-3.5 h-3.5 text-[#8ab4f8]" />
            <span>{participant.name} is presenting</span>
          </div>
        )}
      </div>

      {/* Top-right: Mic status + Pin */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
        {onTogglePin && (
          <button
            onClick={onTogglePin}
            className={`p-1.5 rounded-full backdrop-blur transition ${
              pinned
                ? "bg-[#8ab4f8] text-[#202124]"
                : "bg-black/50 text-white opacity-0 group-hover:opacity-100 hover:bg-black/75"
            }`}
            title={pinned ? "Unpin tile" : "Pin tile"}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
        )}
        {!isScreenShare && (
          <div
            className={`p-1.5 rounded-full backdrop-blur ${
              participant.audioEnabled
                ? "bg-black/45 text-white"
                : "bg-[#ea4335]/90 text-white"
            }`}
            title={participant.audioEnabled ? "Mic on" : "Muted"}
          >
            {participant.audioEnabled ? (
              <Mic className="w-3.5 h-3.5" />
            ) : (
              <MicOff className="w-3.5 h-3.5" />
            )}
          </div>
        )}
      </div>

      {/* Bottom-left: Participant Name + Host badge */}
      {!isScreenShare && (
        <div className="absolute bottom-2.5 left-2.5 max-w-[85%] flex items-center gap-1.5">
          <div className="px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-sm text-white text-xs font-medium truncate flex items-center gap-1.5">
            {participant.isHost && (
              <Crown className="w-3 h-3 text-amber-300 shrink-0" />
            )}
            <span className="truncate">
              {participant.name} {participant.isLocal ? "(You)" : ""}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
