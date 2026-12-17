"use client";

import React, { useSyncExternalStore } from "react";
import MeetRoom from "@/components/MeetRoom";

const emptySubscribe = () => () => {};

function getRoomIdFromLocation(): string {
  if (typeof window === "undefined") return "";
  const match = window.location.pathname.match(/^\/room\/([^/]+)/);
  if (match && match[1]) {
    return decodeURIComponent(match[1]);
  }
  const q = new URLSearchParams(window.location.search).get("id");
  return q ? q.trim() : "";
}

export default function StaticRoomFallbackPage() {
  const roomId = useSyncExternalStore(
    emptySubscribe,
    getRoomIdFromLocation,
    () => ""
  );

  if (!roomId) {
    return (
      <div className="min-h-screen bg-[#202124] text-white flex items-center justify-center text-sm text-gray-300">
        Loading meeting room...
      </div>
    );
  }

  return <MeetRoom roomId={roomId} />;
}
