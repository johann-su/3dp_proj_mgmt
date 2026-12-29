import { test } from "node:test";
import assert from "node:assert/strict";
import { appCorsHeaders } from "@/lib/apps/cors";

const allowed = ["https://scanruler.com", "http://localhost:5173"];

test("CORS is granted only to the exact origin of a registered app", () => {
  assert.deepEqual(appCorsHeaders("https://scanruler.com", allowed), {
    Vary: "Origin",
    "Access-Control-Allow-Origin": "https://scanruler.com",
  });
  // Look-alike hosts, another scheme or port, opaque origins and no Origin get no grant.
  for (const origin of [
    "https://scanruler.com.evil.example",
    "http://scanruler.com",
    "http://localhost:5174",
    "null",
    null,
  ]) {
    assert.deepEqual(appCorsHeaders(origin, allowed), { Vary: "Origin" }, String(origin));
  }
});

// Never credentials: the token in the URL is the credential, so a cookie must not ride along.
test("the grant never allows credentials", () => {
  const headers = appCorsHeaders("https://scanruler.com", allowed);
  assert.equal("Access-Control-Allow-Credentials" in headers, false);
});
