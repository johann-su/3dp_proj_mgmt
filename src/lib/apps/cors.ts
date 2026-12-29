// CORS for the two endpoints a registered app calls from its own web page: the tokened file route (`GET {fileUrl}`) and the save-back route (`{returnUrl}`). Pure, so the matching is unit-tested.
//
// Only the exact origin of an enabled app's URL template is let in. There is no wildcard and no Allow-Credentials: the token in the path is the credential, and cookies never ride along. The cookie-authenticated routes (/api/files/<id>, the app itself) never answer with CORS headers at all.

// Headers for a response to `requestOrigin`. `Vary: Origin` goes on every response, granted or not, so a cache can never hand an app a copy stored without the grant, or one origin's copy to another.
export function appCorsHeaders(
  requestOrigin: string | null,
  allowedOrigins: Iterable<string>,
): Record<string, string> {
  const headers: Record<string, string> = { Vary: "Origin" };
  if (requestOrigin && requestOrigin !== "null") {
    for (const origin of allowedOrigins) {
      if (origin === requestOrigin) {
        headers["Access-Control-Allow-Origin"] = requestOrigin;
        break;
      }
    }
  }
  return headers;
}

// The save-back POST carries a raw body (application/octet-stream, or whatever the app sends), which makes the browser preflight it.
export const RETURN_PREFLIGHT_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Methods": "GET, POST",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "600",
};
