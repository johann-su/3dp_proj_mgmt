// The credential behind an app's `{returnUrl}` (`/api/apps/return/<grant>`): permission to save into the catalog as the member who launched the app, for a few hours. It is minted per launch, on click (src/app/apps/actions.ts for the Apps page, src/app/models/app-actions.ts for a file), and is the only thing the app ever holds. There is no API key or session. A leaked grant reaches the one model it points at, or creates at most one model per launch, until it expires; every save is versioned and revertable.
//
// It is stateless, like the upload handles (src/lib/api/upload-token.ts), with the same format: base64url(JSON claims) "." base64url(HMAC-SHA256), under its own key derived from the shared secret. There is no table to clean up. A grant is withdrawn by disabling the app or removing `{returnUrl}` from its template, and the route re-checks both on every request, along with the user, the model and the file.
//
// The claims are not secret, only unforgeable: the app may decode them, but it should use GET on the grant URL instead.

import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";

// Long enough for an editing session in the app (open the file, work on it over a morning, save a few times), short enough that one found in the app host's logs is soon worthless.
export const RETURN_GRANT_TTL_SECONDS = 12 * 3600;

export type LaunchKind = "start" | "file";

export type ReturnGrant = {
  appId: string;
  // One per click. A launch creates at most one model (see src/lib/apps/save-plan.ts); the id survives grant re-issues, so every save of the session counts as the same launch.
  launchId: string;
  // Which of the app's URLs handed the grant out, so removing `{returnUrl}` from that URL voids it (launchSavesBack).
  kind: LaunchKind;
  // The model saves go into. Null for a launch from the Apps page until its first save creates one: the app then gets a re-issued grant that names it.
  modelId: string | null;
  // The file the app was opened with, which is what a "replace" save swaps out. Null when there is nothing to replace: a generated OpenSCAD variant can only be added to, never overwritten.
  fileId: string | null;
  // Whom the saves are attributed to: the member who clicked "Open in …".
  userId: string;
  // Expiry, epoch seconds.
  exp: number;
};

// Short keys: the grant travels in a URL, inside another URL's query string.
type Claims = {
  a: string;
  l: string;
  k: "s" | "f";
  m: string | null;
  f: string | null;
  u: string;
  e: number;
};

function mac(payload: string, key: Buffer): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

// `grant.exp` is only passed when re-issuing a grant after a save (pointing it at the file just saved): the new grant keeps the old expiry, so saving can't stretch a grant, or a leaked one, past the 12 hours it started with.
export function signReturnGrant(
  grant: Omit<ReturnGrant, "exp"> & { exp?: number },
  key: Buffer,
  nowMs = Date.now(),
): { token: string; expiresAt: Date } {
  const exp = grant.exp ?? Math.floor(nowMs / 1000) + RETURN_GRANT_TTL_SECONDS;
  const claims: Claims = {
    a: grant.appId,
    l: grant.launchId,
    k: grant.kind === "start" ? "s" : "f",
    m: grant.modelId,
    f: grant.fileId,
    u: grant.userId,
    e: exp,
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return { token: `${payload}.${mac(payload, key)}`, expiresAt: new Date(exp * 1000) };
}

// The grant, or null when the token is malformed, tampered with or expired.
export function verifyReturnGrant(
  token: string,
  key: Buffer,
  nowMs = Date.now(),
): ReturnGrant | null {
  if (token.length > 1024) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(mac(payload, key));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let claims: Partial<Claims>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (
    typeof claims.a !== "string" ||
    typeof claims.l !== "string" ||
    (claims.k !== "s" && claims.k !== "f") ||
    (claims.m !== null && typeof claims.m !== "string") ||
    (claims.f !== null && typeof claims.f !== "string") ||
    typeof claims.u !== "string" ||
    typeof claims.e !== "number" ||
    claims.e * 1000 <= nowMs
  ) {
    return null;
  }
  return {
    appId: claims.a,
    launchId: claims.l,
    kind: claims.k === "s" ? "start" : "file",
    modelId: claims.m ?? null,
    fileId: claims.f ?? null,
    userId: claims.u,
    exp: claims.e,
  };
}

let cachedKey: Buffer | null = null;

// Derived lazily, so importing this module never throws on an instance without a secret.
export function returnGrantKey(): Buffer {
  if (cachedKey) return cachedKey;
  const secret =
    process.env.FILE_TOKEN_SECRET?.trim() || process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) throw new Error("Cannot sign app return grants: set BETTER_AUTH_SECRET");
  cachedKey = scryptSync(secret, "stl-proj-mgmt/app-return-grant", 32);
  return cachedKey;
}
