"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Captions,
  Check,
  Copy,
  FileUp,
  Hand,
  Info,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  Pencil,
  PhoneOff,
  MoreVertical,
  Smile,
  Users,
  Video,
  VideoOff,
} from "lucide-react";
import type { SidePanelTab } from "./SidePanels";

interface ControlBarProps {
  roomId: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  pdfActive: boolean;
  handRaised: boolean;
  captionsEnabled: boolean;
  participantCount: number;
  unreadChatCount: number;
  activeSidePanel: SidePanelTab;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onToggleScreenShare: () => void;
  onSelectPdfFile: (file: File) => void;
  onTogglePdfView: () => void;
  onToggleHand: () => void;
  onToggleCaptions: () => void;
  onSendReaction: (emoji: string) => void;
  onToggleSidePanel: (tab: Exclude<SidePanelTab, null>) => void;
  onLeave: () => void;
  isUploadingPdf?: boolean;
}

const REACTIONS = ["👍", "❤️", "😂", "🎉", "👏", "😮"];

export default function ControlBar({
  roomId,
  audioEnabled,
  videoEnabled,
  screenSharing,
  pdfActive,
  handRaised,
  captionsEnabled,
  participantCount,
  unreadChatCount,
  activeSidePanel,
  onToggleAudio,
  onToggleVideo,
  onToggleScreenShare,
  onSelectPdfFile,
  onTogglePdfView,
  onToggleHand,
  onToggleCaptions,
  onSendReaction,
  onToggleSidePanel,
  onLeave,
  isUploadingPdf = false,
}: ControlBarProps) {
  const [timeText, setTimeText] = useState("");
  const [showReactions, setShowReactions] = useState(false);
  const [showMobileMore, setShowMobileMore] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const updateClock = () => {
      setTimeText(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 15000);
    return () => clearInterval(timer);
  }, []);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/room/${encodeURIComponent(roomId)}`
      );
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore
    }
  };

  return (
    <footer className="relative w-full px-3 sm:px-5 py-3 bg-[#202124] flex items-center justify-between gap-2 select-none">
      {/* Left: Time + Meeting Code */}
      <div className="hidden md:flex items-center gap-2.5 text-sm text-gray-200 min-w-[180px]">
        <span className="font-medium tabular-nums">{timeText}</span>
        <span className="text-gray-500">|</span>
        <button
          onClick={copyCode}
          className="flex items-center gap-1.5 text-gray-200 hover:text-white transition font-medium"
          title="Copy meeting link"
          aria-label="Copy meeting link"
        >
          <span>{roomId}</span>
          {copiedCode ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
              <Check className="w-3.5 h-3.5" />
              Copied
            </span>
          ) : (
            <Copy className="w-3.5 h-3.5 text-gray-400" />
          )}
        </button>
      </div>

      {/* Center: Primary Google Meet Controls + Present Screen + PDF & Pencil beside it */}
      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-2.5 mx-auto">
        {/* Mic */}
        <button
          onClick={onToggleAudio}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
            audioEnabled
              ? "bg-[#3c4043] hover:bg-[#4a4e52] text-white"
              : "bg-[#ea4335] hover:bg-[#f25c50] text-white"
          }`}
          title={audioEnabled ? "Turn off microphone" : "Turn on microphone"}
          aria-label={audioEnabled ? "Turn off microphone" : "Turn on microphone"}
        >
          {audioEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
        </button>

        {/* Camera */}
        <button
          onClick={onToggleVideo}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
            videoEnabled
              ? "bg-[#3c4043] hover:bg-[#4a4e52] text-white"
              : "bg-[#ea4335] hover:bg-[#f25c50] text-white"
          }`}
          title={videoEnabled ? "Turn off camera" : "Turn on camera"}
          aria-label={videoEnabled ? "Turn off camera" : "Turn on camera"}
        >
          {videoEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
        </button>

        {/* Captions */}
        <button
          onClick={onToggleCaptions}
          className={`hidden sm:flex w-11 h-11 rounded-full items-center justify-center transition ${
            captionsEnabled
              ? "bg-[#8ab4f8] text-[#202124]"
              : "bg-[#3c4043] hover:bg-[#4a4e52] text-white"
          }`}
          title="Turn on/off live captions"
          aria-label={captionsEnabled ? "Turn off live captions" : "Turn on live captions"}
        >
          <Captions className="w-5 h-5" />
        </button>

        {/* Reactions */}
        <div className="relative">
          <button
            onClick={() => setShowReactions((s) => !s)}
            className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
              showReactions
                ? "bg-[#8ab4f8] text-[#202124]"
                : "bg-[#3c4043] hover:bg-[#4a4e52] text-white"
            }`}
            title="Send a reaction"
            aria-label="Send a reaction"
          >
            <Smile className="w-5 h-5" />
          </button>
          {showReactions && (
            <div className="absolute bottom-14 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-[#292b2f] border border-white/15 rounded-full px-2.5 py-1.5 shadow-2xl z-40">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  onClick={() => {
                    onSendReaction(emoji);
                    setShowReactions(false);
                  }}
                  className="text-xl hover:scale-125 transition p-1"
                  aria-label={`Send ${emoji} reaction`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Raise hand */}
        <button
          onClick={onToggleHand}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
            handRaised
              ? "bg-[#fde047] text-[#202124]"
              : "bg-[#3c4043] hover:bg-[#4a4e52] text-white"
          }`}
          title={handRaised ? "Lower hand" : "Raise hand"}
          aria-label={handRaised ? "Lower hand" : "Raise hand"}
        >
          <Hand className="w-5 h-5" />
        </button>

        {/* Present your screen */}
        <button
          onClick={onToggleScreenShare}
          className={`h-11 px-3.5 rounded-full flex items-center gap-2 transition font-medium text-xs sm:text-sm ${
            screenSharing
              ? "bg-[#8ab4f8] text-[#202124]"
              : "bg-[#3c4043] hover:bg-[#4a4e52] text-white"
          }`}
          title={screenSharing ? "Stop presenting screen" : "Present your screen"}
          aria-label={screenSharing ? "Stop presenting screen" : "Present now"}
        >
          {screenSharing ? (
            <MonitorOff className="w-5 h-5" />
          ) : (
            <MonitorUp className="w-5 h-5" />
          )}
          <span className="hidden lg:inline">
            {screenSharing ? "Stop presenting" : "Present now"}
          </span>
        </button>

        {/* PDF Upload & Collaborative Pencil — RIGHT BESIDE Present your screen */}
        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          aria-label="Upload PDF file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onSelectPdfFile(file);
            e.target.value = "";
          }}
        />
        <button
          onClick={() => {
            if (pdfActive) {
              onTogglePdfView();
            } else {
              pdfInputRef.current?.click();
            }
          }}
          disabled={isUploadingPdf}
          className={`h-11 px-3.5 rounded-full flex items-center gap-2 transition font-medium text-xs sm:text-sm border ${
            pdfActive
              ? "bg-[#8ab4f8] text-[#202124] border-[#8ab4f8]"
              : "bg-[#2f3b4c] hover:bg-[#3a4a60] text-[#a8c7fa] border-[#8ab4f8]/30"
          }`}
          title={
            pdfActive
              ? "Focus / upload shared PDF"
              : "Upload a PDF so everyone can view & draw with Pencil"
          }
          aria-label={
            pdfActive
              ? "Focus or toggle shared PDF view"
              : "Share PDF and draw with Pencil"
          }
        >
          {pdfActive ? (
            <Pencil className="w-4 h-4" />
          ) : (
            <FileUp className="w-4 h-4" />
          )}
          <span className="hidden sm:inline">
            {isUploadingPdf
              ? "Uploading..."
              : pdfActive
              ? "PDF & Pencil"
              : "Share PDF"}
          </span>
          {!pdfActive && <Pencil className="w-3.5 h-3.5 opacity-80" />}
        </button>

        {/* Leave Call */}
        <button
          onClick={onLeave}
          className="h-11 px-5 rounded-full bg-[#ea4335] hover:bg-[#f25c50] text-white flex items-center justify-center transition ml-1"
          title="Leave call"
          aria-label="Leave call"
        >
          <PhoneOff className="w-5 h-5" />
        </button>
      </div>

      {/* Right: Info, People, Chat + Mobile More */}
      <div className="flex items-center justify-end gap-1.5 sm:min-w-[180px]">
        <div className="relative sm:hidden">
          <button
            onClick={() => setShowMobileMore((v) => !v)}
            className="w-10 h-10 rounded-full flex items-center justify-center text-gray-200 hover:bg-white/10 transition"
            title="More options"
            aria-label="More meeting options"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
          {showMobileMore && (
            <div className="absolute bottom-12 right-0 w-48 bg-[#292b2f] border border-white/15 rounded-xl p-1.5 shadow-2xl z-40 space-y-1 text-xs">
              <button
                onClick={() => {
                  onToggleCaptions();
                  setShowMobileMore(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-gray-200 hover:bg-white/10"
              >
                <Captions className="w-4 h-4" />
                <span>{captionsEnabled ? "Captions off" : "Live captions"}</span>
              </button>
              <button
                onClick={() => {
                  onToggleSidePanel("info");
                  setShowMobileMore(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-gray-200 hover:bg-white/10"
              >
                <Info className="w-4 h-4" />
                <span>Meeting details</span>
              </button>
              <button
                onClick={() => {
                  copyCode();
                  setShowMobileMore(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-gray-200 hover:bg-white/10"
              >
                <Copy className="w-4 h-4" />
                <span>{copiedCode ? "Link copied!" : "Copy meeting link"}</span>
              </button>
            </div>
          )}
        </div>

        <button
          onClick={() => onToggleSidePanel("info")}
          className={`hidden sm:flex w-10 h-10 rounded-full items-center justify-center transition ${
            activeSidePanel === "info"
              ? "bg-[#8ab4f8]/20 text-[#8ab4f8]"
              : "text-gray-200 hover:bg-white/10"
          }`}
          title="Meeting details"
          aria-label="Meeting details"
        >
          <Info className="w-5 h-5" />
        </button>

        <button
          onClick={() => onToggleSidePanel("people")}
          className={`relative w-10 h-10 rounded-full flex items-center justify-center transition ${
            activeSidePanel === "people"
              ? "bg-[#8ab4f8]/20 text-[#8ab4f8]"
              : "text-gray-200 hover:bg-white/10"
          }`}
          title="Show everyone"
          aria-label={`Show everyone (${participantCount} participant${participantCount === 1 ? "" : "s"})`}
        >
          <Users className="w-5 h-5" />
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#5f6368] text-[10px] font-semibold text-white flex items-center justify-center">
            {participantCount}
          </span>
        </button>

        <button
          onClick={() => onToggleSidePanel("chat")}
          className={`relative w-10 h-10 rounded-full flex items-center justify-center transition ${
            activeSidePanel === "chat"
              ? "bg-[#8ab4f8]/20 text-[#8ab4f8]"
              : "text-gray-200 hover:bg-white/10"
          }`}
          title="Chat with everyone"
          aria-label="Chat with everyone"
        >
          <MessageSquare className="w-5 h-5" />
          {unreadChatCount > 0 && activeSidePanel !== "chat" && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#8ab4f8] text-[#202124] text-[10px] font-bold flex items-center justify-center">
              {unreadChatCount}
            </span>
          )}
        </button>
      </div>
    </footer>
  );
}
