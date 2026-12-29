import { test } from "node:test";
import assert from "node:assert/strict";
import { derivePermissions, grantedPermissions, launchCanSave } from "@/lib/apps/permissions";

// Manually added apps keep what their URLs always allowed, so a form-added app behaves as before permissions existed.
test("a manual app's permissions follow from its URLs", () => {
  assert.deepEqual(derivePermissions({ startUrlTemplate: "https://a.example/", urlTemplate: null }), []);
  assert.deepEqual(
    derivePermissions({ startUrlTemplate: "https://a.example/#save={returnUrl}", urlTemplate: null }),
    ["create-models"],
  );
  assert.deepEqual(
    derivePermissions({ startUrlTemplate: null, urlTemplate: "https://a.example/?open={fileUrl}" }),
    ["open-files"],
  );
  assert.deepEqual(
    derivePermissions({ startUrlTemplate: null, urlTemplate: "https://a.example/#open={fileUrl}&save={returnUrl}" }),
    ["open-files", "create-models", "save-versions"],
  );
});

// A stored name the catalog doesn't enforce (a typo, or one reserved for later) must not count as granted.
test("only known, available permissions are read from storage", () => {
  assert.deepEqual(grantedPermissions(["open-files", "read-catalog", "delete-everything"]), ["open-files"]);
  assert.deepEqual(grantedPermissions(null), []);
});

test("a launch gets a save link only if it can make its first save", () => {
  assert.equal(launchCanSave("start", ["create-models"]), true);
  assert.equal(launchCanSave("start", ["save-versions"]), false);
  assert.equal(launchCanSave("file", ["save-versions"]), true);
  assert.equal(launchCanSave("file", ["open-files"]), false);
});
