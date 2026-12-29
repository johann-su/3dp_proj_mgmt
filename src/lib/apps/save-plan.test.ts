import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedModes, planSave, requiredPermission } from "@/lib/apps/save-plan";

const startGrant = { modelId: null, fileId: null };
const fileGrant = { modelId: "model-1", fileId: "file-1" };

test("the first save from the Apps page creates a model", () => {
  assert.deepEqual(planSave(startGrant, null, "new"), { action: "create" });
  // There is nothing to add to or replace yet.
  assert.equal(planSave(startGrant, null, "add").action, "refuse");
  assert.equal(planSave(startGrant, null, "replace").action, "refuse");
});

// A retry after a dropped connection, or an app that kept the original returnUrl, must not create a second model.
test("a launch creates at most one model; a repeat new points at the first", () => {
  const plan = planSave(startGrant, { modelId: "made-1", fileId: "scad-1" }, "new");
  assert.equal(plan.action, "refuse");
  assert.deepEqual(plan.action === "refuse" && plan.continueWith, {
    modelId: "made-1",
    fileId: "scad-1",
  });
  // While the first save is still being written, a concurrent one is told to retry.
  const racing = planSave(startGrant, { modelId: null }, "new");
  assert.equal(racing.action === "refuse" && racing.continueWith, undefined);
});

// Apps that never switch to the returned returnUrl keep working: the launch record names the model and its latest file.
test("the original start grant saves into the model its launch created", () => {
  const launch = { modelId: "made-1", fileId: "scad-2" };
  assert.deepEqual(planSave(startGrant, launch, "replace"), {
    action: "save",
    modelId: "made-1",
    replaceFileId: "scad-2",
  });
  assert.deepEqual(planSave(startGrant, launch, "add"), {
    action: "save",
    modelId: "made-1",
    replaceFileId: null,
  });
});

test("a grant that names a model saves there, replacing the file it names", () => {
  assert.deepEqual(planSave(fileGrant, null, "replace"), {
    action: "save",
    modelId: "model-1",
    replaceFileId: "file-1",
  });
  // A generated variant's grant carries no file: it can only add.
  assert.equal(planSave({ modelId: "model-1", fileId: null }, null, "replace").action, "refuse");
});

// "Recreate this scan as a separate design": opened from a file, an app may still make one new model.
test("an app opened from a file may create one new model of its own", () => {
  assert.deepEqual(planSave(fileGrant, null, "new"), { action: "create" });
  assert.equal(planSave(fileGrant, { modelId: "made-1", fileId: "x" }, "new").action, "refuse");
});

const ALL = ["open-files", "create-models", "save-versions"] as const;

test("allowedModes reports what a save would accept right now", () => {
  assert.deepEqual(allowedModes(startGrant, null, false, ALL), ["new"]);
  assert.deepEqual(allowedModes(startGrant, { modelId: "made-1", fileId: "f" }, true, ALL), [
    "add",
    "replace",
  ]);
  // The replace target is gone from the model.
  assert.deepEqual(allowedModes(fileGrant, null, false, ALL), ["new", "add"]);
});

// Touching a model that existed before the launch is save-versions; creating, and saving into what this launch created, is create-models.
test("each save needs the permission for what it touches", () => {
  const made = { modelId: "made-1", fileId: "f" };
  assert.equal(requiredPermission(planSave(startGrant, null, "new"), null), "create-models");
  assert.equal(requiredPermission(planSave(startGrant, made, "replace"), made), "create-models");
  assert.equal(requiredPermission(planSave(fileGrant, null, "replace"), null), "save-versions");
  assert.equal(requiredPermission(planSave(fileGrant, null, "add"), null), "save-versions");
  // A refusal writes nothing, so it needs nothing.
  assert.equal(requiredPermission(planSave(startGrant, null, "add"), null), null);
});

// An admin approved the app to open files and create models, but not to change existing ones: from a file it may only make a new model.
test("modes follow the approved permissions", () => {
  assert.deepEqual(allowedModes(fileGrant, null, true, ["open-files", "create-models"]), ["new"]);
  assert.deepEqual(allowedModes(fileGrant, null, true, ["open-files", "save-versions"]), ["add", "replace"]);
  // Its own model stays editable with create-models alone.
  assert.deepEqual(allowedModes(startGrant, { modelId: "made-1", fileId: "f" }, true, ["create-models"]), [
    "add",
    "replace",
  ]);
});
