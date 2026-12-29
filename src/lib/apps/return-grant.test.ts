import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RETURN_GRANT_TTL_SECONDS,
  signReturnGrant,
  verifyReturnGrant,
  type ReturnGrant,
} from "@/lib/apps/return-grant";

const key = Buffer.alloc(32, 9);
const now = Date.UTC(2026, 11, 21, 9);
const grant: Omit<ReturnGrant, "exp"> = {
  appId: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  launchId: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a",
  kind: "file",
  modelId: "0b5e7d3a-8d0e-4b9e-9a51-2f6f0c1d2e3f",
  fileId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  userId: "user-1",
};

test("a grant verifies back to its claims until it expires", () => {
  const { token, expiresAt } = signReturnGrant(grant, key, now);
  assert.equal(expiresAt.getTime(), now + RETURN_GRANT_TTL_SECONDS * 1000);
  assert.deepEqual(verifyReturnGrant(token, key, now), {
    ...grant,
    exp: now / 1000 + RETURN_GRANT_TTL_SECONDS,
  });
  assert.equal(verifyReturnGrant(token, key, expiresAt.getTime()), null);
});

// From the Apps page there is no model yet: the first save creates one.
test("a start grant carries no model or file", () => {
  const { token } = signReturnGrant({ ...grant, kind: "start", modelId: null, fileId: null }, key, now);
  const verified = verifyReturnGrant(token, key, now);
  assert.equal(verified?.kind, "start");
  assert.equal(verified?.modelId, null);
  assert.equal(verified?.fileId, null);
});

// The token is the app's whole credential: it must not be retargetable to another model by editing the payload.
test("a tampered or foreign-keyed grant is rejected", () => {
  const { token } = signReturnGrant(grant, key, now);
  const [payload, sig] = token.split(".");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  claims.m = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const forged = `${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${sig}`;
  assert.equal(verifyReturnGrant(forged, key, now), null);
  assert.equal(verifyReturnGrant(token, Buffer.alloc(32, 1), now), null);
  assert.equal(verifyReturnGrant("not-a-grant", key, now), null);
});

// Re-issuing after a save (aimed at the new file) keeps the launch and the original expiry, so saving can't keep a grant alive forever.
test("a re-issued grant keeps the expiry it is given", () => {
  const first = signReturnGrant(grant, key, now);
  const exp = first.expiresAt.getTime() / 1000;
  const later = now + 3600_000;
  const next = signReturnGrant({ ...grant, fileId: "new-file", exp }, key, later);
  assert.equal(next.expiresAt.getTime(), first.expiresAt.getTime());
  assert.equal(verifyReturnGrant(next.token, key, later)?.launchId, grant.launchId);
});
