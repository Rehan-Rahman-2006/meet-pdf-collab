# Meet PDF Collab

Google Meet–style video meetings paired with real-time shared PDF viewing and multi-user drawing, highlighting, erasing, Undo/Redo, and annotated PDF export—built for both **Windows Desktop (`.exe`)** and **Android (`APK`)**.

---

## Features

- **Google-Authenticated Meetings & Waiting Room Gate:** Host-only Admit/Deny entry controls (same security model as Google Meet), plus instant local loopback mode for standalone meetings.
- **HD Video, Audio & Screen Sharing (`Present now`):** WebRTC P2P + optional LiveKit SFU support across Desktop Chromium and native Android (`libjingle_peerconnection_so`).
- **Collaborative PDF Stage (`Share PDF` beside `Present now`):**
  - Upload PDFs cleanly (`%PDF` magic-byte verified, 50 MB limit, cross-room IDOR protection).
  - Everyone in the meeting can draw simultaneously with **Pencil**, **Highlighter**, **Eraser**, **Colors**, **Stroke Widths**, **Undo/Redo**, **Zoom**, **Page Sync**, and **Export Annotated PDF**.
- **In-Call Chat, People Panel, Reactions, Hand Raise & Live Captions.**
- **Hardened & QA Audited (`v2.0.0`):**
  - Exact loopback `Host` header validation (`localhost` / `127.0.0.1`), `CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`.
  - Win32 Job Object teardown on Windows (`Meet-PDF-Collab.exe`) + automatic `%LOCALAPPDATA%` cache pruning + `--uninstall` cleanup.
  - Non-debuggable release-signed Android APK (`Meet-PDF-Collab-v2.0.0.apk`) with Keystore AES-256-GCM encrypted cookies and persisted `LocalMeetServer` HMAC secrets.

---

## Repository Structure

```text
├── meet-pdf-app/        # Next.js 16.5.2 web app + C# WinForms Windows EXE launcher
│   ├── src/             # App Router pages, API routes, WebRTC & PDF.js components
│   ├── launcher/        # Win32 Job Object launcher (Meet-PDF-Collab.exe)
│   └── scripts/         # Packaging script (scripts/build-exe.ps1)
├── MeetPdfMobile/       # Native Kotlin + Jetpack Compose + WebRTC Android app (v2.0.0)
│   └── app/             # LocalMeetServer, SecureCookieStore, NativePdfStage, WebRTC
└── .github/workflows/   # CI checks for Next.js and Android
```

---

## Quick Start

### 1. Pre-built Downloads
Download ready-to-run installers from **[GitHub Releases (`v2.0.0`)](https://github.com/Rehan-Rahman-2006/meet-pdf-collab/releases)**:
- **Windows:** `Meet-PDF-Collab.exe` (double-click to launch locally on `http://localhost:3000`)
- **Android:** `Meet-PDF-Collab-v2.0.0.apk` (Android 8.0+ / API 26+)

### 2. Run Web App Locally
```bash
cd meet-pdf-app
npm install
npm test
npm run dev
```

### 3. Build Windows `.exe`
```powershell
cd meet-pdf-app
npm run build
powershell -ExecutionPolicy Bypass -File scripts/build-exe.ps1
```

### 4. Build Android APK
```bash
cd MeetPdfMobile
./gradlew assembleDebug
```
*(To build a signed release APK, configure `MeetPdfMobile/release-keystore.jks` via environment variables `MEETPDF_KEYSTORE_PASS`, `MEETPDF_KEY_ALIAS`, and `MEETPDF_KEY_PASS`.)*
