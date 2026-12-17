"use client";

import React, { useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, Lock, LogIn, ShieldCheck } from "lucide-react";
import type { AuthUser } from "@/lib/types";

interface GoogleAuthGateProps {
  nextPath: string;
  googleConfigured: boolean;
  devLoginAllowed: boolean;
  authError?: string | null;
  onBack?: () => void;
  onDevLoggedIn?: (user: AuthUser) => void;
}

export default function GoogleAuthGate({
  nextPath,
  googleConfigured,
  devLoginAllowed,
  authError,
  onBack,
  onDevLoggedIn,
}: GoogleAuthGateProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  const handleLocalLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg("Please enter your name to sign in.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/dev", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), email: email.trim() }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || "Sign-in failed");
        return;
      }
      const data = (await res.json()) as { user: AuthUser };
      onDevLoggedIn?.(data.user);
    } catch {
      setErrorMsg("Network error while signing in");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-md bg-[#202124] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
      {onBack && (
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-300 hover:text-white transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to home</span>
        </button>
      )}

      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl bg-[#1a73e8]/20 border border-[#8ab4f8]/30 flex items-center justify-center">
          <Lock className="w-5 h-5 text-[#8ab4f8]" />
        </div>
        <div>
          <h2 className="text-xl font-medium text-white">Sign in to Meet</h2>
          <p className="text-xs text-gray-400">
            Required before creating or joining a meeting
          </p>
        </div>
      </div>

      {authError && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-200">
          {authError === "google_not_configured"
            ? "Google OAuth credentials are not configured in .env.local yet. Use local sign-in below or add your Google OAuth keys."
            : "Google sign-in could not be completed. Please try again."}
        </div>
      )}

      {/* Primary Sign-In Button: Real Google OAuth when configured, or setup toggle */}
      {googleConfigured ? (
        <a
          href={`/api/auth/google?next=${encodeURIComponent(nextPath)}`}
          className="w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-xl bg-white hover:bg-gray-100 text-[#202124] font-medium text-sm shadow transition"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          <span>Continue with Google</span>
        </a>
      ) : (
        <>
          {devLoginAllowed && (
            <form onSubmit={handleLocalLogin} className="space-y-3">
              <div className="space-y-2">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-label="Your full name"
                  placeholder="Your full name (e.g. Alex)"
                  className="w-full px-4 py-3 rounded-xl bg-[#2b2d31] border border-white/15 text-sm text-white placeholder-gray-400 focus:outline-none focus:border-[#8ab4f8]"
                />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-label="Your Gmail or email (optional)"
                  placeholder="Your Gmail / email (optional)"
                  className="w-full px-4 py-3 rounded-xl bg-[#2b2d31] border border-white/15 text-sm text-white placeholder-gray-400 focus:outline-none focus:border-[#8ab4f8]"
                />
              </div>

              {errorMsg && <p className="text-xs text-red-400">{errorMsg}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#1a73e8] hover:bg-[#1b66c9] text-white text-sm font-medium shadow-lg shadow-[#1a73e8]/25 transition cursor-pointer disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                <span>{submitting ? "Signing in..." : "Sign in / Log in"}</span>
              </button>
            </form>
          )}

          <div className="pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => setShowSetupGuide((v) => !v)}
              className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-gray-200 transition cursor-pointer"
            >
              <span>Enable real Google OAuth Sign-In (.env.local setup)</span>
              {showSetupGuide ? (
                <ChevronUp className="w-4 h-4 text-gray-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-gray-400" />
              )}
            </button>

            {showSetupGuide && (
              <div className="mt-2.5 space-y-2 p-4 rounded-2xl bg-[#17181b] border border-white/10 text-xs text-gray-300 leading-relaxed">
                <ol className="list-decimal list-inside space-y-1.5 text-gray-400">
                  <li>
                    Open Google Cloud Console →{" "}
                    <strong>APIs &amp; Services → Credentials</strong> and create an{" "}
                    <strong>OAuth 2.0 Client ID (Web application)</strong>.
                  </li>
                  <li>
                    Add authorized redirect URI:{" "}
                    <code className="text-[#8ab4f8] bg-white/5 px-1.5 py-0.5 rounded break-all">
                      http://localhost:3000/api/auth/google/callback
                    </code>
                  </li>
                  <li>
                    Save <code className="text-gray-200">GOOGLE_CLIENT_ID</code> and{" "}
                    <code className="text-gray-200">GOOGLE_CLIENT_SECRET</code> into{" "}
                    <code className="text-gray-200">.env.local</code> (next to the{" "}
                    <code className="text-gray-200">.exe</code> or in{" "}
                    <code className="text-gray-200">meet-pdf-app/</code>) and restart.
                  </li>
                </ol>
              </div>
            )}
          </div>
        </>
      )}

      <div className="flex items-center gap-2 text-[11px] text-gray-400">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
        <span>
          Only the meeting creator can admit participants into a call.
        </span>
      </div>
    </div>
  );
}
