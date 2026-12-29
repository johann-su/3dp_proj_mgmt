import { test } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import {
  convertStlStream,
  formatCoordinate,
  parseStl,
  StlError,
  stlToThreeMf,
  threeMfNameForStl,
} from "@/lib/stl-to-3mf";
import { normalizeThreeMf } from "@/lib/threemf-normalize";

type Tri = [number, number, number][];

// A 10 × 20 × 30 box from (0,0,0), as 12 facets with outward (counter-clockwise) winding.
function boxFacets(x = 10, y = 20, z = 30): Tri[] {
  const p = (i: number): [number, number, number] => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0];
  const quads = [
    [0, 2, 3, 1], // bottom
    [4, 5, 7, 6], // top
    [0, 1, 5, 4], // front
    [2, 6, 7, 3], // back
    [0, 4, 6, 2], // left
    [1, 3, 7, 5], // right
  ];
  return quads.flatMap(([a, b, c, d]) => [
    [p(a), p(b), p(c)],
    [p(a), p(c), p(d)],
  ]);
}

function binaryStl(facets: Tri[], header = "binary"): Uint8Array {
  const bytes = new Uint8Array(84 + 50 * facets.length);
  bytes.set(new TextEncoder().encode(header.slice(0, 80)));
  const view = new DataView(bytes.buffer);
  view.setUint32(80, facets.length, true);
  facets.forEach((facet, t) => {
    facet.flat().forEach((v, i) => view.setFloat32(84 + t * 50 + 12 + i * 4, v, true));
  });
  return bytes;
}

function asciiStl(facets: Tri[]): Uint8Array {
  const body = facets
    .map(
      (f) =>
        `  facet normal 0 0 0\n    outer loop\n${f.map((v) => `      vertex ${v.join(" ")}`).join("\n")}\n    endloop\n  endfacet`,
    )
    .join("\n");
  return new TextEncoder().encode(`solid part\n${body}\nendsolid part\n`);
}

function modelPart(threeMf: Uint8Array): string {
  return strFromU8(unzipSync(threeMf)["3D/3dmodel.model"]);
}

function vertexValues(xml: string): string[] {
  return [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].flatMap((m) => m.slice(1));
}

test("a binary STL becomes a 3MF package with one millimeter object", async () => {
  const files = unzipSync(await stlToThreeMf(binaryStl(boxFacets()), "bracket.stl"));
  // The three parts every 3MF consumer looks for.
  assert.deepEqual(Object.keys(files).sort(), ["3D/3dmodel.model", "[Content_Types].xml", "_rels/.rels"]);
  assert.match(strFromU8(files["_rels/.rels"]), /Target="\/3D\/3dmodel.model"/);
  const xml = strFromU8(files["3D/3dmodel.model"]);
  assert.match(xml, /<model unit="millimeter"/);
  // Named after the file, so slicers list it by name.
  assert.match(xml, /<object id="1" type="model" name="bracket">/);
});

test("facets sharing corners share vertices, as an indexed mesh should", async () => {
  const mesh = await parseStl(binaryStl(boxFacets()));
  // 36 STL corners, 8 distinct points.
  assert.equal(mesh.vertices.length / 3, 8);
  assert.equal(mesh.triangles.length / 3, 12);
});

test("ASCII and binary STLs of the same mesh convert to the same 3MF", async () => {
  assert.deepEqual(
    await stlToThreeMf(asciiStl(boxFacets()), "box.stl"),
    await stlToThreeMf(binaryStl(boxFacets()), "box.stl"),
  );
});

// SolidWorks and others start binary headers with "solid", so the header alone can't tell the formats apart; the size does.
test("a binary STL whose header says 'solid' is still read as binary", async () => {
  const mesh = await parseStl(binaryStl(boxFacets(), "solid exported by a CAD tool"));
  assert.equal(mesh.triangles.length / 3, 12);
});

// Some exporters write polygons; they are fanned into triangles.
test("an ASCII facet with more than three vertices is fanned into triangles", async () => {
  const quad = new TextEncoder().encode(
    "solid q\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 1 1 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid q\n",
  );
  const mesh = await parseStl(quad);
  assert.equal(mesh.triangles.length / 3, 2);
  assert.deepEqual([...mesh.triangles], [0, 1, 2, 0, 2, 3]);
});

// Duplicate detection hashes the stored bytes: the same STL must always give the same 3MF, whatever the time or the server's timezone (zip timestamps are local time).
test("the same STL converts to identical bytes, in any timezone", async () => {
  const stl = binaryStl(boxFacets());
  const original = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    const west = await stlToThreeMf(stl, "box.stl");
    process.env.TZ = "Asia/Tokyo";
    const east = await stlToThreeMf(stl, "box.stl");
    assert.deepEqual(west, east);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("the build item puts the mesh on the plate the way normalizeThreeMf would", async () => {
  // Modeled around the origin and below z=0, like an Onshape export.
  const shifted = boxFacets().map((f) => f.map(([x, y, z]) => [x - 5, y - 10, z - 15]) as Tri);
  const threeMf = await stlToThreeMf(binaryStl(shifted), "box.stl");
  assert.match(modelPart(threeMf), /<item objectid="1" transform="1 0 0 0 1 0 0 0 1 128 128 15"\/>/);
  // Already millimeters and placed, so the Onshape normalizer has nothing left to do.
  assert.equal(normalizeThreeMf(threeMf), threeMf);
});

test("every coordinate reads back as the exact float32 the STL held", async () => {
  const odd = [0.1, 1 / 3, 123.456789, -0.000001234, 98765.4321, 1e-9].map(Math.fround);
  const facet: Tri = [
    [odd[0], odd[1], odd[2]],
    [odd[3], odd[4], odd[5]],
    [1, 2, 3],
  ];
  const values = vertexValues(modelPart(await stlToThreeMf(binaryStl([facet]), "x.stl")));
  assert.deepEqual(
    values.slice(0, 6).map((v) => Math.fround(Number(v))),
    odd,
  );
  // Plain decimals only: some 3MF consumers reject exponent notation.
  assert.ok(values.every((v) => /^-?\d+(\.\d+)?$/.test(v)), values.join(" "));
});

test("formatCoordinate writes the shortest decimal that round-trips", () => {
  assert.equal(formatCoordinate(Math.fround(0.1)), "0.1");
  assert.equal(formatCoordinate(12.5), "12.5");
  assert.equal(formatCoordinate(-0), "0");
  assert.equal(formatCoordinate(15000000), "15000000");
  assert.equal(formatCoordinate(Math.fround(1e-7)), "0.0000001");
});

// 3MF forbids a triangle naming one vertex twice, and NaN has no place in geometry.
test("degenerate and non-finite facets are dropped", async () => {
  const facets: Tri[] = [
    ...boxFacets(),
    [[1, 1, 1], [1, 1, 1], [2, 2, 2]],
    [[NaN, 0, 0], [1, 0, 0], [0, 1, 0]],
  ];
  assert.equal((await parseStl(binaryStl(facets))).triangles.length / 3, 12);
});

test("bytes that aren't an STL, or an STL with nothing printable, are refused", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(0)]);
  await assert.rejects(parseStl(png), StlError);
  await assert.rejects(parseStl(new TextEncoder().encode("solid empty\nendsolid empty\n")), StlError);
  await assert.rejects(parseStl(binaryStl([[[0, 0, 0], [0, 0, 0], [1, 1, 1]]])), StlError);
});

test("the object name is escaped, and the stored name swaps the extension", async () => {
  assert.match(modelPart(await stlToThreeMf(binaryStl(boxFacets()), 'a<b>&"c".STL')), /name="a&#60;b&#62;&#38;&#34;c&#34;"/);
  assert.equal(threeMfNameForStl("Part.STL"), "Part.3mf");
  assert.equal(threeMfNameForStl("bracket.v2.stl"), "bracket.v2.3mf");
});

function streamOf(bytes: Uint8Array, chunk = 100): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + chunk));
      offset += chunk;
    },
  });
}

test("convertStlStream reads a chunked upload and names the result .3mf", async () => {
  const stl = binaryStl(boxFacets());
  const converted = await convertStlStream("bracket.stl", streamOf(stl));
  assert.equal(converted.filename, "bracket.3mf");
  assert.deepEqual(converted.bytes, await stlToThreeMf(stl, "bracket.stl"));
});

// Conversion buffers the whole mesh, so the cap is enforced on the bytes as they arrive: a Content-Length (the size hint) can be missing or understated.
test("convertStlStream refuses an STL over the cap as too large, whatever the size hint says", async () => {
  const stl = binaryStl(boxFacets());
  const tooLarge = (err: unknown) => err instanceof StlError && err.tooLarge;
  await assert.rejects(convertStlStream("big.stl", streamOf(stl), { maxBytes: stl.length - 1 }), tooLarge);
  await assert.rejects(convertStlStream("big.stl", streamOf(stl), { maxBytes: stl.length - 1, sizeHint: 10 }), tooLarge);
  await assert.rejects(
    convertStlStream("big.stl", streamOf(stl), { maxBytes: stl.length - 1, sizeHint: stl.length }),
    tooLarge,
  );
  // A hint that's too small only costs a regrow.
  const converted = await convertStlStream("ok.stl", streamOf(stl), { sizeHint: 10 });
  assert.equal(converted.filename, "ok.3mf");
});

// Readers that trust the local header (and our own ranged ZIP-tail reads) need the sizes there: no data descriptors, a stored CRC that matches.
test("the archive is a plain zip with sizes and CRCs in its local headers", async () => {
  const threeMf = await stlToThreeMf(binaryStl(boxFacets()), "box.stl");
  const view = new DataView(threeMf.buffer, threeMf.byteOffset, threeMf.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  assert.equal(view.getUint16(6, true) & 0x08, 0, "no data descriptor flag");
  assert.ok(view.getUint32(18, true) > 0, "compressed size in the local header");
  // fflate checks every entry's CRC and size as it unzips.
  assert.equal(Object.keys(unzipSync(threeMf)).length, 3);
});
