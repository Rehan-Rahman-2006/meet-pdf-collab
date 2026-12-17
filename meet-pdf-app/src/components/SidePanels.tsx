"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Crown,
  Hand,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  UserPlus,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import type { ChatMessage, JoinRequest, ParticipantState } from "@/lib/types";

export type SidePanelTab = "people" | "chat" | "info" | null;

interface SidePanelsProps {
  activeTab: SidePanelTab;
  onClose: () => void;
  roomId: string;
  transportMode: "livekit" | "local-p2p";
  participants: ParticipantState[];
  messages: ChatMessage[];
  localUserId: string;
  isHost: boolean;
  pendingRequests: JoinRequest[];
  onAdmitDeny: (participantId: string, action: "admit" | "deny") => void;
  onSendMessage: (text: string) => void;
}

export default function SidePanels({
  activeTab,
  onClose,
  roomId,
  transportMode,
  participants,
  messages,
  localUserId,
  isHost,
  pendingRequests,
  onAdmitDeny,
  onSendMessage,
}: SidePanelsProps) {
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, activeTab]);

  if (!activeTab) return null;

  const meetingUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/room/${encodeURIComponent(roomId)}`
      : `/room/${roomId}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(meetingUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft("");
  };

  const title =
    activeTab === "people"
      ? `People (${participants.length})`
      : activeTab === "chat"
      ? "In-call messages"
      : "Meeting details";

  return (
    <aside className="w-full sm:w-80 lg:w-[340px] shrink-0 h-full bg-[#202124] border border-white/10 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
        <h2 className="text-base font-medium text-white">{title}</h2>
        <button
          onClick={onClose}
          className="p-1.5 rounded-full text-gray-300 hover:bg-white/10 transition"
          title="Close panel"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* People Panel */}
      {activeTab === "people" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {isHost ? (
            <button
              onClick={handleCopy}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#8ab4f8]/15 hover:bg-[#8ab4f8]/25 text-[#8ab4f8] text-xs font-medium border border-[#8ab4f8]/25 transition cursor-pointer"
            >
              {copied ? <Check className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
              <span>{copied ? "Invite link copied!" : "Add people (copy invite link)"}</span>
            </button>
          ) : (
            <div className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-[11px] text-gray-400">
              Only the meeting creator can admit new participants.
            </div>
          )}

          {/* Host Waiting Room Requests */}
          {isHost && pendingRequests.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
                  Waiting to join ({pendingRequests.length})
                </span>
                {pendingRequests.length > 1 && (
                  <button
                    onClick={() =>
                      pendingRequests.forEach((r) => onAdmitDeny(r.participantId, "admit"))
                    }
                    className="text-[11px] text-[#8ab4f8] hover:underline cursor-pointer"
                  >
                    Admit all
                  </button>
                )}
              </div>

              {pendingRequests.map((req) => (
                <div
                  key={req.participantId}
                  className="p-3 rounded-xl bg-[#2b2d31] border border-amber-400/25 space-y-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-[#1a73e8] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                      {req.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">
                        {req.name}
                      </p>
                      <p className="text-[11px] text-gray-400 truncate">
                        {req.email}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 justify-end">
                    <button
                      onClick={() => onAdmitDeny(req.participantId, "deny")}
                      className="px-3 py-1 rounded-lg text-xs font-medium text-gray-300 hover:bg-white/10 transition cursor-pointer"
                    >
                      Deny
                    </button>
                    <button
                      onClick={() => onAdmitDeny(req.participantId, "admit")}
                      className="px-3 py-1 rounded-lg text-xs font-medium bg-[#8ab4f8] text-[#202124] hover:bg-[#a8c7fa] transition cursor-pointer"
                    >
                      Admit
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="text-[11px] uppercase tracking-wider text-gray-400 pt-1">
            In this meeting
          </div>

          <div className="space-y-2">
            {participants.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white/5 border border-white/5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[#1a73e8] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                    {p.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-medium text-white truncate">
                        {p.name} {p.id === localUserId ? "(You)" : ""}
                      </p>
                      {p.isHost && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-medium shrink-0">
                          <Crown className="w-2.5 h-2.5" /> Host
                        </span>
                      )}
                    </div>
                    {p.handRaised && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#fde047]">
                        <Hand className="w-3 h-3" /> Hand raised
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {p.audioEnabled ? (
                    <Mic className="w-4 h-4 text-gray-300" />
                  ) : (
                    <MicOff className="w-4 h-4 text-red-400" />
                  )}
                  {p.videoEnabled ? (
                    <Video className="w-4 h-4 text-gray-300" />
                  ) : (
                    <VideoOff className="w-4 h-4 text-gray-500" />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Chat Panel */}
      {activeTab === "chat" && (
        <>
          <div className="px-4 py-2 bg-white/5 border-b border-white/5 text-[11px] text-gray-400">
            Messages can only be seen by people in the call.
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <div className="text-center text-xs text-gray-400 py-10">
                No messages yet. Say hello to everyone!
              </div>
            ) : (
              messages.map((m) => {
                const isMe = m.senderId === localUserId;
                return (
                  <div key={m.id} className="space-y-1">
                    <div className="flex items-baseline gap-2">
                      <span className="text-xs font-semibold text-white">
                        {isMe ? "You" : m.senderName}
                      </span>
                      <span className="text-[10px] text-gray-500">
                        {new Date(m.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <p className="text-sm text-gray-200 bg-white/5 rounded-xl px-3 py-2 break-words">
                      {m.text}
                    </p>
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          <form
            onSubmit={handleSend}
            className="p-3 border-t border-white/10 flex items-center gap-2"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Send a message to everyone"
              className="flex-1 bg-[#2b2d31] text-sm text-white placeholder-gray-400 rounded-full px-4 py-2.5 border border-white/10 focus:outline-none focus:border-[#8ab4f8]"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              className="p-2.5 rounded-full bg-[#8ab4f8] text-[#202124] hover:bg-[#a8c7fa] disabled:opacity-40 transition"
              title="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </>
      )}

      {/* Info Panel */}
      {activeTab === "info" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div>
            <div className="text-xs text-gray-400 mb-1">Joining info</div>
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2">
              <p className="text-xs text-gray-300 break-all">{meetingUrl}</p>
              <button
                onClick={handleCopy}
                className="flex items-center gap-1.5 text-xs font-medium text-[#8ab4f8] hover:underline"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? "Copied!" : "Copy joining info"}</span>
              </button>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-white">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>
                Transport:{" "}
                {transportMode === "livekit"
                  ? "LiveKit SFU (Production)"
                  : "Local WebRTC P2P + Sync"}
              </span>
            </div>
            <p className="text-xs text-gray-400 leading-relaxed">
              {transportMode === "livekit"
                ? "Connected via LiveKit SFU with DataChannel sync for real-time PDF annotations."
                : "Running in Local P2P WebRTC mode. To connect people across different networks over the internet, host this app over HTTPS and configure LiveKit SFU in .env.local."}
            </p>
          </div>
        </div>
      )}
    </aside>
  );
}
