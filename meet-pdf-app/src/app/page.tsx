"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  FileText,
  Highlighter,
  Keyboard,
  LogOut,
  MonitorUp,
  Pencil,
  Users,
  Video,
} from "lucide-react";
import GoogleAuthGate from "@/components/GoogleAuthGate";
import type { AuthUser } from "@/lib/types";

function generateMeetCode(): string {
  const seg = (len: number) => {
    const chars = "abcdefghijkmnpqrstuvwxyz23456789";
    let out = "";
    for (let i = 0; i < len; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  };
  return `${seg(3)}-${seg(4)}-${seg(3)}`;
}

function parseRoomInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    if (trimmed.includes("/room/")) {
      const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
      const parts = url.pathname.split("/room/");
      if (parts[1]) return parts[1].replace(/\/+$/, "");
    }
  } catch {
    // Fallback to raw slug validation
  }
  return trimmed;
}

const VALID_ROOM_CODE_RE = /^[a-zA-Z0-9_-]{3,64}$/;

export default function HomePage() {
  const router = useRouter();
  const [roomInput, setRoomInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [devLoginAllowed, setDevLoginAllowed] = useState(false);
  const [authError] = useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("authError")
  );

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then(
        (d: {
          user: AuthUser | null;
          googleConfigured: boolean;
          devLoginAllowed: boolean;
        }) => {
          setAuthUser(d.user);
          setGoogleConfigured(d.googleConfigured);
          setDevLoginAllowed(d.devLoginAllowed);
        }
      )
      .catch(() => {})
      .finally(() => setAuthLoading(false));
  }, []);

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setAuthUser(null);
  };

  const handleNewMeeting = () => {
    const code = generateMeetCode();
    router.push(`/room/${code}`);
  };

  const handleJoinMeeting = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseRoomInput(roomInput);
    if (!VALID_ROOM_CODE_RE.test(parsed)) {
      setError(
        "Enter a valid meeting code (3–64 letters, numbers, dashes, or underscores) or meeting link."
      );
      return;
    }
    setError(null);
    router.push(`/room/${encodeURIComponent(parsed)}`);
  };

  return (
    <div className="min-h-screen bg-[#111215] text-white flex flex-col">
      {/* Top Navbar */}
      <header className="px-6 py-4 flex items-center justify-between border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#1a73e8] to-[#34a853] flex items-center justify-center shadow-lg">
            <Video className="w-5 h-5 text-white" />
          </div>
          <div className="text-lg tracking-tight">
            <span className="font-semibold text-white">Meet</span>
            <span className="font-light text-gray-300 ml-1.5">PDF Collab</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {authUser ? (
            <div className="flex items-center gap-2.5 bg-white/5 border border-white/10 rounded-full pl-3 pr-2 py-1">
              <div className="text-right hidden sm:block">
                <div className="text-xs font-medium text-white leading-tight">
                  {authUser.name}
                </div>
                <div className="text-[10px] text-gray-400 leading-tight">
                  {authUser.email}
                </div>
              </div>
              <button
                onClick={handleLogout}
                className="p-1.5 rounded-full text-gray-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="hidden sm:flex items-center gap-2 text-xs text-gray-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>Google Sign-In Protected</span>
            </div>
          )}
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-6xl w-full grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          {/* Left: Actions or Google Sign-In Gate */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-4">
              <h1 className="text-3xl sm:text-5xl font-normal leading-tight tracking-tight">
                Video meetings with{" "}
                <span className="text-[#8ab4f8]">live PDF drawing</span> for everyone
              </h1>
              <p className="text-base sm:text-lg text-gray-400 leading-relaxed">
                Google-authenticated meetings where only the meeting creator can admit
                participants—with HD video, screen sharing, chat, and a{" "}
                <strong className="text-gray-200 font-medium">Share PDF</strong> button
                right beside <strong className="text-gray-200 font-medium">Present now</strong>.
              </p>
            </div>

            {authLoading ? (
              <div className="py-6 text-sm text-gray-400">
                Checking Google sign-in status...
              </div>
            ) : !authUser ? (
              <GoogleAuthGate
                nextPath="/"
                googleConfigured={googleConfigured}
                devLoginAllowed={devLoginAllowed}
                authError={authError}
                onDevLoggedIn={(user) => setAuthUser(user)}
              />
            ) : (
              <>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
                  <button
                    onClick={handleNewMeeting}
                    className="flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl bg-[#1a73e8] hover:bg-[#1b66c9] text-white font-medium shadow-lg shadow-[#1a73e8]/25 transition cursor-pointer"
                  >
                    <Video className="w-5 h-5" />
                    <span>New meeting</span>
                  </button>

                  <form
                    onSubmit={handleJoinMeeting}
                    className="flex items-center gap-2 flex-1 max-w-md"
                  >
                    <div className="relative flex-1">
                      <Keyboard className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={roomInput}
                        onChange={(e) => {
                          setRoomInput(e.target.value);
                          if (error) setError(null);
                        }}
                        aria-label="Enter a meeting code or link"
                        placeholder="Enter a code or link"
                        className="w-full pl-10 pr-4 py-3.5 rounded-xl bg-[#202124] border border-white/15 text-sm text-white placeholder-gray-400 focus:outline-none focus:border-[#8ab4f8]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!roomInput.trim()}
                      className="px-4 py-3.5 rounded-xl text-sm font-medium text-[#8ab4f8] hover:bg-[#8ab4f8]/10 disabled:opacity-40 transition cursor-pointer"
                    >
                      Join
                    </button>
                  </form>
                </div>

                {error && <p className="text-sm text-red-400">{error}</p>}
              </>
            )}

            <div className="pt-4 border-t border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-gray-400">
              <div className="flex items-start gap-2.5">
                <MonitorUp className="w-4 h-4 text-[#8ab4f8] shrink-0 mt-0.5" />
                <span>Present screen & switch seamlessly to shared PDFs</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Pencil className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Admitted participants draw, highlight & erase live</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Users className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>Host-only Admit/Deny gate just like Google Meet</span>
              </div>
            </div>
          </div>

          {/* Right: Visual Feature Preview Card */}
          <div className="lg:col-span-6">
            <div className="rounded-3xl bg-[#202124] border border-white/10 p-5 shadow-2xl space-y-4">
              <div className="flex items-center justify-between text-xs text-gray-400">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#ea4335]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#fbbc04]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#34a853]" />
                </span>
                <span className="font-mono text-gray-300">meet / pdf-collab</span>
              </div>

              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-8 rounded-2xl bg-[#17181b] border border-white/10 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs text-gray-200">
                      <FileText className="w-3.5 h-3.5 text-[#8ab4f8]" />
                      <span>Architecture_Spec.pdf</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="p-1 rounded bg-[#8ab4f8] text-[#202124]">
                        <Pencil className="w-3 h-3" />
                      </span>
                      <span className="p-1 rounded bg-[#fde047] text-[#202124]">
                        <Highlighter className="w-3 h-3" />
                      </span>
                    </div>
                  </div>
                  <div className="h-44 rounded-xl bg-white p-4 relative overflow-hidden">
                    <div className="h-3 w-2/3 bg-gray-200 rounded mb-2" />
                    <div className="h-2.5 w-full bg-gray-100 rounded mb-1.5" />
                    <div className="h-2.5 w-5/6 bg-gray-100 rounded mb-3" />
                    <div className="h-4 w-3/4 bg-yellow-300/60 rounded mb-2" />
                    <div className="h-2.5 w-4/5 bg-gray-100 rounded" />
                    <svg
                      viewBox="0 0 200 100"
                      className="absolute inset-0 w-full h-full pointer-events-none"
                    >
                      <path
                        d="M 35 65 Q 80 35, 130 58 T 175 40"
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth="3"
                        strokeLinecap="round"
                      />
                    </svg>
                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-blue-600 text-[10px] text-white">
                      Alex drawing...
                    </span>
                  </div>
                </div>

                <div className="col-span-4 space-y-2.5">
                  <div className="aspect-video rounded-xl bg-[#2b2d31] border border-[#8ab4f8]/40 flex items-center justify-center relative">
                    <div className="w-8 h-8 rounded-full bg-[#1a73e8] flex items-center justify-center text-xs font-semibold">
                      YO
                    </div>
                    <span className="absolute bottom-1.5 left-2 text-[10px] text-gray-200">
                      You (Host)
                    </span>
                  </div>
                  <div className="aspect-video rounded-xl bg-[#2b2d31] border border-white/10 flex items-center justify-center relative">
                    <div className="w-8 h-8 rounded-full bg-[#188038] flex items-center justify-center text-xs font-semibold">
                      AL
                    </div>
                    <span className="absolute bottom-1.5 left-2 text-[10px] text-gray-200">
                      Alex
                    </span>
                  </div>
                  <div className="aspect-video rounded-xl bg-[#2b2d31] border border-white/10 flex items-center justify-center relative">
                    <div className="w-8 h-8 rounded-full bg-[#e37400] flex items-center justify-center text-xs font-semibold">
                      SA
                    </div>
                    <span className="absolute bottom-1.5 left-2 text-[10px] text-gray-200">
                      Sara
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-center gap-2 pt-1">
                <div className="px-3 py-1.5 rounded-full bg-[#3c4043] text-[11px] text-gray-200 flex items-center gap-1.5">
                  <MonitorUp className="w-3.5 h-3.5" />
                  <span>Present now</span>
                </div>
                <div className="px-3 py-1.5 rounded-full bg-[#8ab4f8] text-[#202124] text-[11px] font-semibold flex items-center gap-1.5 ring-2 ring-[#8ab4f8]/30">
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Share PDF</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
