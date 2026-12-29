import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { forgetVerifiedCache, loadVerified, verifiedListings, verifiedUpdate } from "@/lib/apps/verified/load";

// The verified ScadDesigner entry points at a GitHub file page; Print Vault must read the raw file, never the HTML view.
const RAW = "https://raw.githubusercontent.com/johann-su/ScadDesigner/main/public/print-vault-app.json";
const ADDRESS = "https://tools.example.com/";

function manifest(version: string) {
  return JSON.stringify({
    manifestVersion: 1,
    name: "ScadDesigner",
    description: "Design parametric parts in OpenSCAD.",
    version,
    deploy: "https://github.com/johann-su/ScadDesigner#deploying",
    contract: 1,
    start: { url: "./#save={returnUrl}" },
    permissions: ["create-models"],
  });
}
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

const realFetch = globalThis.fetch;
// Serves one manifest text at the raw URL; anything else is a 404, and `down` makes the forge unreachable.
function serve(body: string | "down") {
  globalThis.fetch = (async (input: string | URL | Request) => {
    if (body === "down") throw new TypeError("fetch failed");
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url !== RAW) return new Response("not found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  }) as typeof fetch;
}
afterEach(() => {
  globalThis.fetch = realFetch;
  forgetVerifiedCache();
});

test("installing a verified app reads its manifest from the repository and places it at the admin's address", async () => {
  const body = manifest("0.2.0");
  serve(body);
  const loaded = await loadVerified(`verified:scad-designer@${ADDRESS}`);
  assert.ok(!("error" in loaded), JSON.stringify(loaded));
  assert.equal(loaded.manifest.startUrlTemplate, `${ADDRESS}#save={returnUrl}`);
  assert.equal(loaded.manifest.verified, true);
  // The digest pins the bytes the admin reviewed.
  assert.equal(loaded.digest, digest(body));
  assert.equal(loaded.location, "https://github.com/johann-su/ScadDesigner/blob/main/public/print-vault-app.json");
});

test("an unreachable repository fails the install with a reason", async () => {
  serve("down");
  assert.ok("error" in (await loadVerified(`verified:scad-designer@${ADDRESS}`)));
});

// Pages show "Update to 0.2.0" from the repository's current file; a forge outage must not break them.
test("an installed verified app reports the version a newer manifest brings, and nothing when the forge is down", async () => {
  const app = { manifestUrl: `verified:scad-designer@${ADDRESS}`, manifestDigest: digest(manifest("0.1.0")) };
  serve(manifest("0.2.0"));
  assert.deepEqual(await verifiedUpdate(app), { version: "0.2.0" });
  forgetVerifiedCache();
  serve(manifest("0.1.0"));
  assert.equal(await verifiedUpdate(app), null);
  forgetVerifiedCache();
  serve("down");
  assert.equal(await verifiedUpdate(app), null);
  // Third-party apps can't know without Check for update.
  assert.equal(await verifiedUpdate({ manifestUrl: "https://x.example/m.json", manifestDigest: "old" }), null);
});

test("the Verified tab describes each app from its current manifest, and still lists it when that can't be read", async () => {
  serve(manifest("0.2.0"));
  const [scad] = await verifiedListings();
  assert.equal(scad.ref, "verified:scad-designer");
  assert.equal(scad.selfHosted, true);
  assert.equal(scad.unavailable, false);
  assert.equal(scad.help, "https://github.com/johann-su/ScadDesigner#deploying");
  forgetVerifiedCache();
  serve("down");
  const [offline] = await verifiedListings();
  assert.equal(offline.name, "ScadDesigner");
  assert.equal(offline.unavailable, true);
});
