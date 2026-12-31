import { test } from "node:test";
import assert from "node:assert/strict";
import { appendPage, mergeRefreshedFirstPage } from "@/lib/infinite-list";

const key = (id: string) => id;

// The background-import case: the user is on the first page, a model lands, the header indicator refreshes the route and the new model must show without a reload.
test("a refreshed first page replaces an unextended list, new arrival included", () => {
  const merged = mergeRefreshedFirstPage(
    { items: ["a", "b", "c"], cursor: "after-c" },
    "after-c",
    { items: ["new", "a", "b"], cursor: "after-b" },
    key,
  );
  // "c" was pushed off the first page; the fresh cursor brings it back with the next page.
  assert.deepEqual(merged, { items: ["new", "a", "b"], cursor: "after-b" });
});

// A single-page list has a null cursor both before and after; that still counts as "nothing loaded past the first page".
test("a single-page list takes the fresh page, even when it now has a next page", () => {
  const merged = mergeRefreshedFirstPage(
    { items: ["a"], cursor: null },
    null,
    { items: ["new", "a"], cursor: "after-a" },
    key,
  );
  assert.deepEqual(merged, { items: ["new", "a"], cursor: "after-a" });
});

// Scrolled pages must survive a refresh: dropping them would yank the user back to page one.
test("pages loaded past the first stay, under the fresh first page, with their cursor", () => {
  const merged = mergeRefreshedFirstPage(
    { items: ["a", "b", "c", "d"], cursor: "after-d" },
    "after-b",
    { items: ["new", "a"], cursor: "after-a" },
    key,
  );
  assert.deepEqual(merged, { items: ["new", "a", "b", "c", "d"], cursor: "after-d" });
});

// An item that moved up (e.g. "recently updated" sort) must not be listed twice, which would also be a duplicate React key.
test("an item the fresh first page now holds leaves the loaded tail", () => {
  const merged = mergeRefreshedFirstPage(
    { items: ["a", "b", "c", "d"], cursor: null },
    "after-b",
    { items: ["d", "a"], cursor: "after-a" },
    key,
  );
  assert.deepEqual(merged, { items: ["d", "a", "b", "c"], cursor: null });
});

// A page that was loading while a refresh moved one of its items into the first page must not add it again.
test("appendPage skips items the list already shows", () => {
  assert.deepEqual(appendPage(["x", "a"], ["b", "x", "c"], key), ["x", "a", "b", "c"]);
});
