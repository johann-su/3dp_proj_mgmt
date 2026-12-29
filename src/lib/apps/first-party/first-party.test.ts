import { test } from "node:test";
import assert from "node:assert/strict";
import {
  firstPartyIds,
  firstPartyRef,
  loadFirstParty,
  needsAddress,
  normalizeAddress,
  parseStoredManifest,
} from "@/lib/apps/first-party";

const ADDRESS = "https://scad.example.com/";

// A shipped manifest gets no third-party warning, so it must meet at least the bar a fetched one does: it validates, and it ends up pointing at a real site.
test("every included manifest validates", () => {
  assert.ok(firstPartyIds().length > 0);
  for (const id of firstPartyIds()) {
    const loaded = loadFirstParty(firstPartyRef(id, needsAddress(id) ? ADDRESS : null));
    assert.ok(!("error" in loaded), `${id}: ${"error" in loaded ? loaded.error : ""}`);
    assert.equal(loaded.manifest.firstParty, true, id);
    assert.ok(!loaded.manifest.origin.endsWith(".invalid"), `${id} points at a placeholder site`);
    assert.match(loaded.digest, /^[0-9a-f]{64}$/);
  }
});

// ScadDesigner is self-hosted: the reviewed manifest is placed at the address the admin runs it at, which becomes part of its id.
test("a self-hosted included app is installed at the admin's address", () => {
  assert.equal(needsAddress("scad-designer"), true);
  const loaded = loadFirstParty(firstPartyRef("scad-designer", "https://tools.example.com/scad"));
  assert.ok(!("error" in loaded));
  assert.equal(loaded.manifest.origin, "https://tools.example.com");
  // "./" means the app's folder, so a missing trailing slash is added.
  assert.equal(loaded.manifest.startUrlTemplate, "https://tools.example.com/scad/#save={returnUrl}");
  assert.equal(loaded.manifest.manifestUrl, "first-party:scad-designer@https://tools.example.com/scad/");
});

test("an included app that needs an address is refused without a valid one", () => {
  assert.ok("error" in loadFirstParty("first-party:scad-designer"));
  assert.ok("error" in loadFirstParty("first-party:scad-designer@ftp://x.example/"));
  assert.ok("error" in loadFirstParty("first-party:scad-designer@https://user:pw@x.example/"));
  assert.equal(normalizeAddress("javascript:alert(1)"), null);
  assert.equal(normalizeAddress(" https://x.example/a?b=1#c "), "https://x.example/a/");
});

test("an unknown id isn't installable", () => {
  assert.ok("error" in loadFirstParty("first-party:does-not-exist"));
  assert.ok("error" in loadFirstParty("first-party:__proto__"));
});

// Check for update compares the stored copy with the shipped one at the same address; both must parse the same way.
test("a stored first-party copy reads back at its address", () => {
  const ref = firstPartyRef("scad-designer", ADDRESS);
  const loaded = loadFirstParty(ref);
  assert.ok(!("error" in loaded));
  const stored = parseStoredManifest(loaded.raw, loaded.manifest.manifestUrl);
  assert.equal(stored?.firstParty, true);
  assert.equal(stored?.origin, "https://scad.example.com");
  assert.deepEqual(stored?.extensions, loaded.manifest.extensions);
});
