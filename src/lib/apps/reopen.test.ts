import { test } from "node:test";
import assert from "node:assert/strict";
import { fileToReopen } from "@/lib/apps/reopen";

const files = [
  { id: "render", filename: "preview.png", kind: "image", position: 0 },
  { id: "stl", filename: "bracket.stl", kind: "model", position: 1 },
  { id: "first-scad", filename: "base.scad", kind: "model", position: 2 },
  { id: "saved", filename: "bracket.scad", kind: "model", position: 3 },
];

// What the app saved last is what it made, so that's what it gets back, even when another file it could open comes first.
test("an app reopens the file it saved last", () => {
  assert.equal(fileToReopen(files, "saved", [".scad"]), "saved");
});

// The saved file can be replaced or removed in the catalog since (the reference is nulled), or be a type the app no longer opens.
test("without that file, the model's first file the app opens stands in", () => {
  assert.equal(fileToReopen(files, null, [".scad"]), "first-scad");
  assert.equal(fileToReopen(files, "saved", [".stl"]), "stl");
});

test("a model with nothing the app opens has nothing to reopen", () => {
  assert.equal(fileToReopen(files, "saved", [".3mf"]), null);
  // Images aren't model files, whatever their extension.
  assert.equal(fileToReopen(files, null, [".png"]), null);
});
