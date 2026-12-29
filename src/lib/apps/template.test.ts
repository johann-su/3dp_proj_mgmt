import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appOpensFile,
  APP_PRESETS,
  checkAppConfig,
  checkOpenTemplate,
  checkStartTemplate,
  expandUrlTemplate,
  launchSavesBack,
  parseExtensionList,
  type AppConfigInput,
} from "@/lib/apps/template";

const base: AppConfigInput = { name: "Tool", description: "", startUrl: "", openUrl: "", extensions: ".3mf" };

test("an open URL yields the app's origin and whether it saves back", () => {
  assert.deepEqual(checkOpenTemplate("  https://scanruler.com/?open={fileUrl}  "), {
    ok: true,
    template: "https://scanruler.com/?open={fileUrl}",
    origin: "https://scanruler.com",
    savesBack: false,
  });
  // Save-back is derived from {returnUrl} being handed out, not a separate switch.
  const editor = checkOpenTemplate("http://localhost:5173/#open={fileUrl}&save={returnUrl}");
  assert.equal(editor.ok && editor.origin, "http://localhost:5173");
  assert.equal(editor.ok && editor.savesBack, true);
});

// The open URL exists to hand over a file; an app that only saves belongs in the start URL.
test("an open URL must take {fileUrl}", () => {
  assert.equal(checkOpenTemplate("https://gen.example/?to={returnUrl}").ok, false);
});

// Started from the Apps page there is no file or model, so only {returnUrl} (or nothing: a plain link) may appear.
test("a start URL can only hand out {returnUrl}", () => {
  assert.equal(checkStartTemplate("https://app.trailprint3d.com/").ok, true);
  const editor = checkStartTemplate("https://scad.example/#save={returnUrl}");
  assert.equal(editor.ok && editor.savesBack, true);
  assert.equal(checkStartTemplate("https://scad.example/?f={fileUrl}").ok, false);
  assert.equal(checkStartTemplate("https://scad.example/?t={modelTitle}").ok, false);
});

// The origin is the CORS allowlist entry and the launch actions refuse links that land elsewhere, so no placeholder may decide the host.
test("placeholders in the scheme, host or port are rejected", () => {
  for (const template of [
    "https://{fileName}/?f={fileUrl}",
    "https://example.com{fileId}/?f={fileUrl}",
    "https://example.com:{fileId}/?f={fileUrl}",
    "{fileUrl}",
  ]) {
    assert.equal(checkOpenTemplate(template).ok, false, template);
  }
  assert.equal(checkStartTemplate("https://{returnUrl}/").ok, false);
});

test("templates that would be useless or unsafe are rejected", () => {
  // A typo'd placeholder would silently expand to nothing.
  assert.equal(checkOpenTemplate("https://example.com/?f={fileURL}").ok, false);
  assert.equal(checkOpenTemplate("javascript:alert(1)//{fileUrl}").ok, false);
  assert.equal(checkOpenTemplate("ftp://example.com/{fileUrl}").ok, false);
  assert.equal(checkOpenTemplate("https://user:pw@example.com/?f={fileUrl}").ok, false);
  assert.equal(checkStartTemplate("").ok, false);
});

test("an app needs a start URL, an open URL or both, on one site", () => {
  assert.equal(checkAppConfig(base).ok, false);
  const startOnly = checkAppConfig({ ...base, startUrl: "https://app.trailprint3d.com/" });
  assert.equal(startOnly.ok && startOnly.config.origin, "https://app.trailprint3d.com");
  // Without an open URL nothing offers the app on a file, so the type list is dropped.
  assert.deepEqual(startOnly.ok && startOnly.config.extensions, []);
  assert.equal(startOnly.ok && startOnly.config.urlTemplate, null);
  // Both URLs share the app's single CORS origin.
  assert.equal(
    checkAppConfig({ ...base, startUrl: "https://a.example/", openUrl: "https://b.example/?f={fileUrl}" }).ok,
    false,
  );
  const both = checkAppConfig({
    ...base,
    startUrl: "https://a.example/#save={returnUrl}",
    openUrl: "https://a.example/#open={fileUrl}",
    extensions: "scad 3mf",
  });
  assert.deepEqual(both.ok && both.config.extensions, [".scad", ".3mf"]);
});

test("name and description are trimmed and capped", () => {
  const ok = checkAppConfig({ ...base, name: "  Tool ", description: " Two\n lines ", startUrl: "https://a.example/" });
  assert.equal(ok.ok && ok.config.name, "Tool");
  assert.equal(ok.ok && ok.config.description, "Two lines");
  assert.equal(checkAppConfig({ ...base, name: " ", startUrl: "https://a.example/" }).ok, false);
  assert.equal(
    checkAppConfig({ ...base, description: "x".repeat(281), startUrl: "https://a.example/" }).ok,
    false,
  );
});

// The save-back route re-derives this per request, so removing {returnUrl} from the URL that launched an app voids that launch's grants.
test("launchSavesBack follows the URL the launch came from", () => {
  const app = {
    startUrlTemplate: "https://a.example/#save={returnUrl}",
    urlTemplate: "https://a.example/#open={fileUrl}",
  };
  assert.equal(launchSavesBack(app, "start"), true);
  assert.equal(launchSavesBack(app, "file"), false);
  assert.equal(launchSavesBack({ ...app, startUrlTemplate: null }, "start"), false);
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
    assert.equal(checkAppConfig(preset).ok, true, preset.name);
  }
});
