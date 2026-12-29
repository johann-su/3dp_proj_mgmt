import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvedPermissions,
  diffManifests,
  manifestChanges,
  manifestCandidates,
  parseManifest,
  type ParsedManifest,
} from "@/lib/apps/manifest";

const scad = {
  manifestVersion: 1,
  name: "ScadDesigner",
  description: "Design parts in OpenSCAD.",
  contract: 1,
  start: { url: "./#save={returnUrl}" },
  open: { url: "./#open={fileUrl}&save={returnUrl}", extensions: [".scad", ".3mf"] },
  permissions: ["open-files", "create-models"],
  optionalPermissions: ["save-versions"],
  license: "AGPL-3.0",
  source: "https://github.com/example/scad-designer",
};

function parse(manifest: unknown, url = "https://scad.example.com/print-vault-app.json") {
  return parseManifest(JSON.stringify(manifest), url);
}

function parsed(manifest: unknown, url?: string): ParsedManifest {
  const result = parse(manifest, url);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

test("a pasted app address is looked up next to the app, then in .well-known", () => {
  assert.deepEqual(manifestCandidates("https://tools.example.com/scad/"), [
    "https://tools.example.com/scad/print-vault-app.json",
    "https://tools.example.com/.well-known/print-vault-app.json",
  ]);
  // The app's page itself (not a folder) is looked up in its folder.
  assert.deepEqual(manifestCandidates("https://scad.example.com/index.html?x=1#y"), [
    "https://scad.example.com/print-vault-app.json",
    "https://scad.example.com/.well-known/print-vault-app.json",
  ]);
  // A .json address is the manifest itself, whatever it's called and wherever it is hosted.
  assert.deepEqual(manifestCandidates("https://a.example/apps/scad.json"), ["https://a.example/apps/scad.json"]);
  // A forge's file page is HTML; its raw twin is the file. Self-hosted GitLab and Gitea/Forgejo keep their host.
  assert.deepEqual(manifestCandidates("https://github.com/you/scad/blob/main/dist/manifest.json"), [
    "https://raw.githubusercontent.com/you/scad/main/dist/manifest.json",
  ]);
  assert.deepEqual(manifestCandidates("https://git.example.org/group/sub/scad/-/blob/v2/manifest.json"), [
    "https://git.example.org/group/sub/scad/-/raw/v2/manifest.json",
  ]);
  assert.deepEqual(manifestCandidates("https://codeberg.org/you/scad/src/branch/main/manifest.json"), [
    "https://codeberg.org/you/scad/raw/branch/main/manifest.json",
  ]);
  // Already-raw links are left alone.
  assert.deepEqual(manifestCandidates("https://gitlab.com/you/scad/-/raw/main/manifest.json"), [
    "https://gitlab.com/you/scad/-/raw/main/manifest.json",
  ]);
  assert.equal(manifestCandidates("ftp://a.example/"), null);
  assert.equal(manifestCandidates("https://user:pw@a.example/"), null);
});

// Relative URLs are what let a self-hosted copy describe itself: the same file works at any address, root or subpath.
test("URLs resolve against the manifest's own address, placeholders intact", () => {
  const m = parsed(scad, "http://localhost:5173/tools/print-vault-app.json");
  assert.equal(m.origin, "http://localhost:5173");
  assert.equal(m.startUrlTemplate, "http://localhost:5173/tools/#save={returnUrl}");
  assert.equal(m.urlTemplate, "http://localhost:5173/tools/#open={fileUrl}&save={returnUrl}");
  // Braces in a path survive, though URL parsing would percent-encode them.
  const inPath = parsed({ ...scad, start: undefined, permissions: ["open-files"], optionalPermissions: [], open: { url: "view/{fileName}?f={fileUrl}", extensions: [".3mf"] } });
  assert.equal(inPath.urlTemplate, "https://scad.example.com/view/{fileName}?f={fileUrl}");
  assert.deepEqual(m.required, ["open-files", "create-models"]);
  assert.deepEqual(m.optional, ["save-versions"]);
  assert.equal(m.license, "AGPL-3.0");
});

// Like a Jellyfin repository manifest on GitHub: the file is hosted in one place and describes an app on another, and the review must say it wasn't published by the app's site.
test("a manifest hosted elsewhere points at the app's site and is marked as third-party", () => {
  const m = parsed(
    {
      ...scad,
      start: { url: "https://scad.example.com/#save={returnUrl}" },
      open: { url: "https://scad.example.com/#open={fileUrl}&save={returnUrl}", extensions: [".scad"] },
    },
    "https://raw.githubusercontent.com/you/scad/main/print-vault-app.json",
  );
  assert.equal(m.origin, "https://scad.example.com");
  assert.equal(m.publishedBySite, false);
  // Relative URLs stay on the manifest's site, which then is the app's own.
  assert.equal(parsed(scad).publishedBySite, true);
});

// One app, one site: its two URLs share the single origin that gets CORS.
test("a manifest can't split an app across two sites", () => {
  const result = parse({ ...scad, start: { url: "https://other.example/#save={returnUrl}" } });
  assert.equal(result.ok, false);
});

test("what the manifest asks for must match what its URLs do", () => {
  // An open URL needs open-files, required.
  assert.equal(parse({ ...scad, permissions: ["create-models"], optionalPermissions: ["open-files", "save-versions"] }).ok, false);
  // Handing out {returnUrl} from the start URL needs create-models.
  assert.equal(parse({ ...scad, permissions: ["open-files"], optionalPermissions: ["save-versions"] }).ok, false);
  // A permission nothing uses would have the admin approve something that does nothing.
  assert.equal(parse({ ...scad, open: { url: "./?open={fileUrl}", extensions: [".scad"] } }).ok, false);
  assert.equal(parse({ ...scad, permissions: ["open-files", "create-models", "teleport"] }).ok, false);
  assert.equal(parse({ ...scad, permissions: ["open-files", "create-models", "save-versions"] }).ok, false);
});

test("a permission this catalog doesn't offer blocks install when required, and is listed when optional", () => {
  assert.equal(parse({ ...scad, permissions: [...scad.permissions, "read-catalog"] }).ok, false);
  const m = parsed({ ...scad, optionalPermissions: ["save-versions", "read-catalog"] });
  assert.deepEqual(m.optional, ["save-versions"]);
  assert.deepEqual(m.unavailable, ["read-catalog"]);
});

test("an app that saves must name the save-back version it speaks", () => {
  assert.equal(parse({ ...scad, contract: undefined }).ok, false);
  assert.equal(parse({ ...scad, contract: 2 }).ok, false);
  // A plain link has nothing to speak.
  assert.equal(parse({ manifestVersion: 1, name: "Trail", start: { url: "https://scad.example.com/" } }).ok, true);
});

// The icon rides along like the URLs: relative to the manifest, or inline so an app the server can't reach still has one.
test("a manifest's icon resolves like its URLs or stays inline", () => {
  assert.equal(parsed({ ...scad, icon: "./icon.svg" }).icon, "https://scad.example.com/icon.svg");
  assert.equal(parsed({ ...scad, icon: "data:image/svg+xml;base64,PHN2Zy8+" }).icon, "data:image/svg+xml;base64,PHN2Zy8+");
  assert.equal(parsed(scad).icon, null);
  assert.equal(parse({ ...scad, icon: "javascript:alert(1)" }).ok, false);
  assert.equal(parse({ ...scad, icon: 42 }).ok, false);
  // A new icon is shown on update, but doesn't widen access.
  const diff = diffManifests(parsed(scad), ["open-files", "create-models"], parsed({ ...scad, icon: "./new.png" }));
  assert.deepEqual(diff.wider, []);
  assert.ok(diff.other.includes("Icon changed"));
});

// Where an admin (or member) gets help: a README on a forge, or docs the app serves, relative like its URLs.
test("a manifest's documentation link resolves like its URLs", () => {
  assert.equal(parsed({ ...scad, docs: "https://github.com/you/scad#readme" }).docs, "https://github.com/you/scad#readme");
  assert.equal(parsed({ ...scad, docs: "./docs/" }, "http://192.168.1.20:8080/print-vault-app.json").docs, "http://192.168.1.20:8080/docs/");
  assert.equal(parsed(scad).docs, null);
  assert.equal(parse({ ...scad, docs: "javascript:alert(1)" }).ok, false);
  // A placeholder means nothing in a plain link.
  assert.equal(parse({ ...scad, docs: "./help?f={fileUrl}" }).ok, false);
  const diff = diffManifests(parsed(scad), ["open-files", "create-models"], parsed({ ...scad, docs: "./help/" }));
  assert.deepEqual(diff.wider, []);
  assert.ok(diff.other.includes("Documentation link changed"));
});

// A self-hosted app's admin needs to know how to run it before installing it does anything.
test("a manifest's deployment guide is a plain link like docs", () => {
  assert.equal(parsed({ ...scad, deploy: "https://github.com/you/scad#deploying" }).deploy, "https://github.com/you/scad#deploying");
  assert.equal(parsed(scad).deploy, null);
  assert.equal(parse({ ...scad, deploy: "ftp://x.example/" }).ok, false);
});

test("other manifest versions are refused, unknown fields ignored", () => {
  assert.equal(parse({ ...scad, manifestVersion: 2 }).ok, false);
  assert.equal(parse({ ...scad, icons: [{ src: "x.png" }], futureThing: true }).ok, true);
  assert.equal(parseManifest("{not json", "https://scad.example.com/m.json").ok, false);
});

// The admin's choice of optional permissions can't smuggle in anything the manifest didn't offer.
test("approved permissions are the required ones plus the optional ones ticked", () => {
  const m = parsed(scad);
  assert.deepEqual(approvedPermissions(m, []), ["open-files", "create-models"]);
  assert.deepEqual(approvedPermissions(m, ["save-versions", "read-catalog", "anything"]), [
    "open-files",
    "create-models",
    "save-versions",
  ]);
});

// An update can't widen access unnoticed: more permissions or file types need approval; wording and URLs on the same site are shown but don't.
test("an update separates what widens access from what doesn't", () => {
  const before = parsed(scad);
  const after = parsed({
    ...scad,
    description: "Now with sections.",
    permissions: ["open-files", "create-models", "save-versions"],
    optionalPermissions: [],
    open: { url: "./?file={fileUrl}&save={returnUrl}", extensions: [".scad", ".3mf", ".step"] },
  });
  const diff = diffManifests(before, ["open-files", "create-models"], after);
  assert.equal(diff.wider.length, 2);
  assert.ok(diff.wider.some((line) => line.includes("save-versions")));
  assert.ok(diff.wider.some((line) => line.includes(".step")));
  assert.ok(diff.other.includes("Description changed"));
  assert.ok(diff.other.includes("Open-a-file URL changed"));
  // Moving to another site sends files and the save link somewhere new.
  const moved = parsed(
    { ...scad, start: { url: "https://new.example/#save={returnUrl}" }, open: { url: "https://new.example/#open={fileUrl}&save={returnUrl}", extensions: [".scad", ".3mf"] } },
    "https://raw.githubusercontent.com/you/scad/main/print-vault-app.json",
  );
  assert.ok(diffManifests(before, ["open-files", "create-models"], moved).wider.some((l) => l.includes("new.example")));
  // Nothing changed: nothing to approve.
  assert.deepEqual(diffManifests(before, ["open-files", "create-models"], before), { wider: [], other: [] });
});

// The update review shows old and new values, with what widens access first: that's the list an admin decides on.
test("manifestChanges lists old and new values, widening ones first", () => {
  const before = parsed(scad);
  const after = parsed({
    ...scad,
    license: "GPL-3.0",
    docs: "https://example.com/docs",
    permissions: ["open-files", "create-models", "save-versions"],
    optionalPermissions: [],
  });
  const changes = manifestChanges(before, ["open-files", "create-models"], after);
  assert.deepEqual(changes[0], { kind: "permission", permission: "save-versions", change: "required", widens: true });
  assert.ok(
    changes.some((c) => c.kind === "field" && c.field === "license" && c.before === "AGPL-3.0" && c.after === "GPL-3.0" && !c.widens),
  );
  assert.ok(changes.some((c) => c.kind === "field" && c.field === "docs" && c.before === null && c.after === "https://example.com/docs"));
  assert.deepEqual(manifestChanges(before, ["open-files", "create-models"], before), []);
});

// The version is only shown (facts table, "From version 0.1.0 to 0.2.0"), never compared, so any short release token passes; prose or a non-string is refused so it can't smuggle text into the UI.
test("version is an optional short token, shown in the update's changes", () => {
  assert.equal(parsed(scad).version, null);
  assert.equal(parsed({ ...scad, version: "2026.12.1" }).version, "2026.12.1");
  assert.equal(parsed({ ...scad, version: "1.4.0-beta.2+build.7" }).version, "1.4.0-beta.2+build.7");
  assert.equal(parse({ ...scad, version: "the latest one" }).ok, false);
  assert.equal(parse({ ...scad, version: 2 }).ok, false);
  const changes = manifestChanges(parsed({ ...scad, version: "0.1.0" }), ["open-files", "create-models"], parsed({ ...scad, version: "0.2.0" }));
  assert.deepEqual(changes, [{ kind: "field", field: "version", before: "0.1.0", after: "0.2.0", widens: false }]);
});
