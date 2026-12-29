import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeDataUrl, findIconLinks, svgIsSelfContained } from "@/lib/apps/icon";

const page = "https://scad.example.com/tools/";

// The server picks the best picture a page declares: SVG scales to any tile, then the biggest raster; ICO can't be rasterized.
test("findIconLinks orders a page's icons best first and skips ICO", () => {
  const html = `<head>
    <link rel="icon" href="/favicon.ico" type="image/x-icon">
    <link rel="icon" type="image/png" sizes="32x32" href="icon-32.png">
    <link rel="apple-touch-icon" href="/apple.png">
    <link rel="icon" type="image/svg+xml" href="/logo.svg">
    <link rel="stylesheet" href="/app.css">
  </head>`;
  assert.deepEqual(findIconLinks(html, page), [
    "https://scad.example.com/logo.svg",
    "https://scad.example.com/apple.png",
    "https://scad.example.com/tools/icon-32.png",
  ]);
});

// ScadDesigner's own favicon is an inline SVG: no second request needed.
test("an inline data: icon is kept as it is", () => {
  const html = `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" />`;
  assert.equal(findIconLinks(html, page)[0]?.startsWith("data:image/svg+xml,"), true);
});

test("only http(s) and data: icons are followed", () => {
  assert.deepEqual(findIconLinks(`<link rel="icon" href="javascript:alert(1)">`, page), []);
  assert.deepEqual(findIconLinks(`<link rel="icon" href="file:///etc/passwd">`, page), []);
});

test("data URLs decode in both base64 and plain form", () => {
  assert.equal(decodeDataUrl("data:image/svg+xml;base64,PHN2Zy8+")?.type, "image/svg+xml");
  assert.equal(Buffer.from(decodeDataUrl("data:image/svg+xml,%3Csvg%2F%3E")!.bytes).toString(), "<svg/>");
  assert.equal(decodeDataUrl("data:text/html,<b>"), null);
});

// SVGs are rendered on the server, so one that reaches outside itself (a local file, a remote image or stylesheet, a script) is refused.
test("an SVG that references anything outside itself is refused", () => {
  assert.equal(svgIsSelfContained('<svg><path d="M0 0"/><use href="#a"/></svg>'), true);
  assert.equal(svgIsSelfContained('<svg><image href="file:///etc/passwd"/></svg>'), false);
  assert.equal(svgIsSelfContained('<svg><image xlink:href="https://tracker.example/p.png"/></svg>'), false);
  assert.equal(svgIsSelfContained('<svg><style>@import "https://x.example/a.css";</style></svg>'), false);
  assert.equal(svgIsSelfContained('<svg><rect style="fill:url(https://x.example/#g)"/></svg>'), false);
  assert.equal(svgIsSelfContained("<svg><script>alert(1)</script></svg>"), false);
});
