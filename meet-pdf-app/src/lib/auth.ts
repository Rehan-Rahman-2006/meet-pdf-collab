import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";
import type { AuthUser } from "./types";

export const AUTH_COOKIE_NAME = "meet_auth";
export const OAUTH_STATE_COOKIE = "meet_oauth_state";
const AUTH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface AuthTokenPayload extends AuthUser {
  exp: number;
}

const globalAuth = globalThis as unknown as {
  __meetAuthSecret?: string;
};

function getAuthSecret(): string {
  const envSecret = process.env.AUTH_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (globalAuth.__meetAuthSecret) {
    return globalAuth.__meetAuthSecret;
  }

  const secretDir = path.join(process.cwd(), ".data");
  const secretFile = path.join(secretDir, "auth-secret.txt");
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, "utf8").trim();
      if (existing.length >= 32) {
        globalAuth.__meetAuthSecret = existing;
        return existing;
      }
    }
    fs.mkdirSync(secretDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretFile, generated, "utf8");
    globalAuth.__meetAuthSecret = generated;
    return generated;
  } catch {
    const ephemeral = crypto.randomBytes(32).toString("hex");
    globalAuth.__meetAuthSecret = ephemeral;
    return ephemeral;
  }
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
}

export function isLocalDevLoginAllowed(request?: NextRequest): boolean {
  if (isGoogleOAuthConfigured()) return false;
  if (process.env.ALLOW_LOCAL_DEV_LOGIN === "true") return true;
  if (!request) return false;
  const rawHost = (
    request.headers.get("host") ??
    request.nextUrl.hostname ??
    ""
  )
    .trim()
    .toLowerCase();
  const hostname = rawHost.startsWith("[")
    ? rawHost.slice(0, rawHost.indexOf("]") + 1)
    : rawHost.split(":")[0];
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]"
  );
}

export function signAuthUser(user: AuthUser): string {
  const payload: AuthTokenPayload = {
    ...user,
    exp: Date.now() + AUTH_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyAuthCookieValue(
  rawValue: string | undefined | null
): AuthUser | null {
  if (!rawValue) return null;
  const parts = rawValue.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as AuthTokenPayload;
    if (!parsed || typeof parsed.sub !== "string" || !parsed.email || !parsed.name) {
      return null;
    }
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
      return null;
    }
    return {
      sub: parsed.sub,
      email: parsed.email,
      name: parsed.name,
      picture: parsed.picture,
      provider: parsed.provider,
    };
  } catch {
    return null;
  }
}

export function getAuthUserFromRequest(request: NextRequest): AuthUser | null {
  const cookieVal = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  return verifyAuthCookieValue(cookieVal);
}

export function buildGoogleAuthUrl(
  redirectUri: string,
  state: string
): string | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) return null;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function sanitizeNextPath(nextPath: string | null | undefined): string {
  if (!nextPath) return "/";
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  return trimmed;
}
