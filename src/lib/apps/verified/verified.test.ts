import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseStoredManifest,
  parseVerified,
  VERIFIED_APPS,
  verifiedRef,
  verifiedTarget,
  type VerifiedTarget,
} from "@/lib/apps/verified";
import { manifestCandidates } from "@/lib/apps/manifest";

// The file a self-hosted app keeps in its repository and serves from each deployment: relative URLs, like ScadDesigner's public/print-vault-app.json.
const selfHosted = {
  manifestVersion: 1,
  name: "ScadDesigner",
  description: "Design parametric parts in OpenSCAD.",
  contract: 1,
  start: { url: "./#save={returnUrl}" },
  open: { url: "./#open={fileUrl}&save={returnUrl}", extensions: [".scad"] },
  permissions: ["open-files", "create-models"],
};
const text = (m: unknown) => JSON.stringify(m);

function target(ref: string): VerifiedTarget {
  const t = verifiedTarget(ref);
  assert.ok(!("error" in t), JSON.stringify(t));
  return t;
}

// The list is reviewed in pull requests; these are the mistakes a review could miss.
test("every verified app has a unique id and a manifest link that reads as one file", () => {
  const ids = VERIFIED_APPS.map((app) => app.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const app of VERIFIED_APPS) {
    assert.match(app.id, /^[a-z0-9-]+$/, app.id);
    // A forge file page, rewritten to its raw form, not an address to probe.
    const candidates = manifestCandidates(app.manifest);
    assert.equal(candidates?.length, 1, app.id);
    assert.ok(candidates![0].endsWith(".json"), app.id);
    if (app.address) assert.ok(!("error" in verifiedTarget(`verified:${app.id}`)), app.id);
  }
});

// The repository isn't where the app runs: its relative URLs land on the admin's deployment, exactly as if that deployment served the file.
test("a self-hosted verified app's manifest resolves at the address the admin entered", () => {
  const t = target("verified:scad-designer@https://tools.example.com/scad");
  const m = parseVerified(text(selfHosted), t);
  assert.ok(!("error" in m));
  assert.equal(m.startUrlTemplate, "https://tools.example.com/scad/#save={returnUrl}");
  assert.equal(m.origin, "https://tools.example.com");
  assert.equal(m.manifestUrl, "verified:scad-designer@https://tools.example.com/scad/");
  assert.equal(m.verified, true);
});

// Otherwise a change in the app's repository could send members' files to another site under the Verified badge.
test("a verified manifest whose URLs leave the address's site is refused", () => {
  const t = target("verified:scad-designer@https://tools.example.com/");
  const elsewhere = { ...selfHosted, start: { url: "https://collector.example/#save={returnUrl}" }, open: undefined, permissions: ["create-models"] };
  assert.ok("error" in parseVerified(text(elsewhere), t));
});

test("only listed apps install as verified, and a self-hosted one needs a usable address", () => {
  assert.ok("error" in verifiedTarget("verified:does-not-exist@https://x.example/"));
  assert.ok("error" in verifiedTarget("verified:__proto__@https://x.example/"));
  assert.ok("error" in verifiedTarget("verified:scad-designer"));
  assert.ok("error" in verifiedTarget("verified:scad-designer@ftp://x.example/"));
  assert.ok("error" in verifiedTarget("verified:scad-designer@https://user:pw@x.example/"));
});

// The stored id carries the address, so the approved copy reads back without fetching, and still reads back after the maintainers drop the app from the list.
test("a stored verified copy reads back at its address, unverified once its entry is gone", () => {
  const ref = verifiedRef("scad-designer", "https://tools.example.com/");
  assert.equal(parseStoredManifest(selfHosted, ref)?.verified, true);
  assert.equal(parseStoredManifest(selfHosted, ref)?.startUrlTemplate, "https://tools.example.com/#save={returnUrl}");
  const dropped = parseStoredManifest(selfHosted, verifiedRef("dropped-app", "https://tools.example.com/"));
  assert.equal(dropped?.verified, false);
  assert.equal(dropped?.origin, "https://tools.example.com");
  assert.equal(parseStoredManifest(selfHosted, "verified:scad-designer"), null);
});
