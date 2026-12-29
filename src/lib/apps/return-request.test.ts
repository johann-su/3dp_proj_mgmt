import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReturnRequest, returnFilename } from "@/lib/apps/return-request";

const parse = (query: string) => parseReturnRequest(new URLSearchParams(query));

test("a save defaults to adding the file, with its kind taken from the extension", () => {
  assert.deepEqual(parse("filename=part.3mf"), {
    ok: true,
    request: { filename: "part.3mf", kind: "model", mode: "add", title: null },
  });
  // Apps may return more than meshes: a render for the gallery, a drawing as PDF.
  assert.deepEqual(parse("filename=render.png"), {
    ok: true,
    request: { filename: "render.png", kind: "image", mode: "add", title: null },
  });
});

// A model needs a model file, and only a model file has a slot a result can take over.
test("new and replace are for model files only", () => {
  assert.equal(parse("filename=part.step&mode=replace").ok, true);
  assert.equal(parse("filename=box.scad&mode=new").ok, true);
  assert.equal(parse("filename=render.png&mode=replace").ok, false);
  assert.equal(parse("filename=render.png&mode=new").ok, false);
  assert.equal(parse("filename=part.3mf&mode=overwrite").ok, false);
});

test("a new model's title is cleaned up and capped", () => {
  const parsed = parse(`filename=t.3mf&mode=new&title=${encodeURIComponent("  Ridge\n  walk ")}`);
  assert.equal(parsed.ok && parsed.request.title, "Ridge walk");
  const long = parse(`filename=t.3mf&mode=new&title=${"x".repeat(500)}`);
  assert.equal(long.ok && long.request.title?.length, 200);
  // Blank means "use the filename".
  const blank = parse("filename=t.3mf&mode=new&title=%20");
  assert.equal(blank.ok && blank.request.title, null);
});

// An app that only exports STL can save back: the file is accepted as a model and stored as the .3mf it is converted to.
test("an .stl is accepted as a model file, for any mode", () => {
  const parsed = parse("filename=mesh.stl&mode=replace");
  assert.equal(parsed.ok && parsed.request.kind, "model");
});

test("a type the catalog can't take, or no name at all, is refused", () => {
  assert.equal(parse("filename=mesh.obj").ok, false);
  assert.equal(parse("filename=").ok, false);
  assert.equal(parse("").ok, false);
});

// The name comes from the app (and its user), so it can't carry a path or control characters into storage keys, Content-Disposition or the UI.
test("returnFilename keeps only a clean last path segment", () => {
  assert.equal(returnFilename("../../etc/passwd.3mf"), "passwd.3mf");
  assert.equal(returnFilename("C:\\Users\\me\\part.scad"), "part.scad");
  assert.equal(returnFilename("part\r\n.3mf"), "part.3mf");
  assert.equal(returnFilename(".."), null);
  assert.equal(returnFilename("dir/"), null);
});
