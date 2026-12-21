import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appOpensFile,
  APP_PRESETS,
  checkUrlTemplate,
  expandUrlTemplate,
  parseExtensionList,
} from "@/lib/apps/template";

test("a valid template yields the app's origin and whether it saves back", () => {
  const readOnly = checkUrlTemplate("  https://scanruler.com/?open={fileUrl}  ");
  assert.deepEqual(readOnly, {
    ok: true,
    template: "https://scanruler.com/?open={fileUrl}",
    origin: "https://scanruler.com",
    savesBack: false,
  });
  // Save-back is derived from {returnUrl} being handed out, not a separate switch.
  const editor = checkUrlTemplate("http://localhost:5173/#open={fileUrl}&save={returnUrl}");
  assert.equal(editor.ok && editor.origin, "http://localhost:5173");
  assert.equal(editor.ok && editor.savesBack, true);
  // A generator that only saves (no file to open) is allowed.
  assert.equal(checkUrlTemplate("https://gen.example/?to={returnUrl}").ok, true);
});

// The origin is the CORS allowlist entry and the launch action refuses links that land elsewhere, so no placeholder may decide the host.
test("placeholders in the scheme, host or port are rejected", () => {
  for (const template of [
    "https://{fileName}/?f={fileUrl}",
    "https://example.com{fileId}/?f={fileUrl}",
    "https://example.com:{fileId}/?f={fileUrl}",
    "{fileUrl}",
  ]) {
    assert.equal(checkUrlTemplate(template).ok, false, template);
  }
});

test("templates that would be useless or unsafe are rejected", () => {
  // No way to hand over the file or take one back.
  assert.equal(checkUrlTemplate("https://example.com/?m={modelId}").ok, false);
  // A typo'd placeholder would silently expand to nothing.
  assert.equal(checkUrlTemplate("https://example.com/?f={fileURL}").ok, false);
  assert.equal(checkUrlTemplate("javascript:alert(1)//{fileUrl}").ok, false);
  assert.equal(checkUrlTemplate("ftp://example.com/{fileUrl}").ok, false);
  assert.equal(checkUrlTemplate("https://user:pw@example.com/?f={fileUrl}").ok, false);
  assert.equal(checkUrlTemplate("").ok, false);
});

test("expansion URL-encodes values, so the file URL round-trips through a query param", () => {
  const fileUrl = "https://vault.example.com/api/files/abc/123.sig/Bracket v2&x.3mf";
  const link = new URL(
    expandUrlTemplate("https://scanruler.com/?open={fileUrl}&workspace=mesh", { fileUrl }),
  );
  assert.equal(link.origin, "https://scanruler.com");
  assert.equal(link.searchParams.get("open"), fileUrl);
  assert.equal(link.searchParams.get("workspace"), "mesh");
});

// A model title is user text; it must not be able to smuggle in a second expansion (e.g. a grant).
test("expansion is a single pass and leaves missing values empty", () => {
  const out = expandUrlTemplate("https://a.example/?t={modelTitle}&r={returnUrl}", {
    modelTitle: "{returnUrl}",
  });
  assert.equal(out, "https://a.example/?t=%7BreturnUrl%7D&r=");
});

test("parseExtensionList normalizes free-form input to model extensions", () => {
  assert.deepEqual(parseExtensionList(".3MF, step;stp  .step"), {
    ok: true,
    extensions: [".3mf", ".step", ".stp"],
  });
  // Only model files have an "Open in" menu.
  assert.equal(parseExtensionList(".png").ok, false);
  assert.equal(parseExtensionList(" , ").ok, false);
});

test("appOpensFile matches on the extension, case-insensitively", () => {
  assert.equal(appOpensFile([".3mf", ".step"], "Part.STEP"), true);
  assert.equal(appOpensFile([".3mf"], "box.scad"), false);
});

test("every preset passes the checks the settings form applies", () => {
  for (const preset of APP_PRESETS) {
    assert.equal(checkUrlTemplate(preset.urlTemplate).ok, true, preset.name);
    assert.equal(parseExtensionList(preset.extensions.join(",")).ok, true, preset.name);
  }
});
