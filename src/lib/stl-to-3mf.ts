// Wraps an STL mesh in a plain 3MF, so STL files can be added (uploads, the REST API, app save-back, Printables imports) while the catalog keeps storing only 3MF. The result is the same kind of file an Onshape import produces: geometry with no slicer settings, which desktop slicers and the estimate service open as is.
//
// Contracts worth knowing:
// - **Millimeters.** STL has no unit; every slicer reads it as millimeters, so the 3MF says millimeter. An STL exported in inches comes out 25.4× too small, exactly as it would in a slicer. No guessing.
// - **On the plate.** Like normalizeThreeMf does for Onshape exports, the build item is moved so the mesh's XY center sits at TARGET_CENTER_MM and its lowest point at z=0. The vertices themselves stay as the STL had them; only the item's transform moves.
// - **Deterministic.** The same STL bytes always give the same 3MF bytes (a fixed zip timestamp, vertices numbered in first-seen order, fflate pinned in the lockfile), because duplicate detection compares SHA-256 hashes of the stored file.
// - **Lossless geometry.** Coordinates are float32 in a binary STL (and in every slicer); each is written as the shortest decimal that reads back as the same float32. Vertices shared between facets are merged on their exact bits.
// - **Bounded and polite.** Large STLs are common (sculpted miniatures run to hundreds of MB), and this runs in the web server. The model XML is compressed as it is written, so it never exists whole, and the work yields to the event loop between batches so other requests keep being served.
//
// Pure (fflate only, no I/O), so it is unit-tested; stageIncoming in @/lib/storage wires it to uploads.

import { Deflate, deflateSync } from "fflate";
import { TARGET_CENTER_MM } from "@/lib/threemf-normalize";

export const STL_EXTENSION = ".stl";

// Largest STL converted. Other model files stream to storage, but an STL is held whole while its vertices are merged. Measured on a 230 MB, 4.8-million-triangle STL: 8 s, about 390 MB on top of the STL itself, and no stall of the event loop longer than a quarter second. 256 MB matches the slicer service's own body limit.
export const MAX_STL_BYTES = 256 * 1024 * 1024;

// Why an STL was refused, worded to follow the file's name ("part.stl: not a readable STL file"). `tooLarge` lets a route answer 413 rather than 400.
export class StlError extends Error {
  constructor(
    message: string,
    readonly tooLarge = false,
  ) {
    super(message);
  }
}

// `bracket.stl` → `bracket.3mf`: the name a converted file is stored under.
export function threeMfNameForStl(filename: string): string {
  return filename.replace(/\.stl$/i, "") + ".3mf";
}

export function isStlFilename(filename: string): boolean {
  return filename.toLowerCase().endsWith(STL_EXTENSION);
}

// How much work runs between two yields to the event loop.
const BATCH = 1 << 17;
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export type StlMesh = {
  // x, y, z per vertex, each vertex once.
  vertices: Float32Array;
  // Three vertex indices per triangle, in the STL's winding order.
  triangles: Uint32Array;
};

// Reads a binary or ASCII STL into an indexed mesh. Facets with a non-finite coordinate or with two corners at the same point are dropped (3MF forbids a triangle from naming one vertex twice). Throws StlError when the bytes aren't an STL or hold no usable facet.
export async function parseStl(bytes: Uint8Array): Promise<StlMesh> {
  const builder = new MeshBuilder();
  if (looksBinary(bytes)) await readBinary(bytes, builder);
  else if (looksAscii(bytes)) await readAscii(bytes, builder);
  else throw new StlError("not a readable STL file");
  const mesh = builder.finish();
  if (mesh.triangles.length === 0) throw new StlError("the STL holds no triangles");
  return mesh;
}

// A binary STL is an 80-byte header, a little-endian triangle count and 50 bytes per triangle. The header may itself start with "solid" (SolidWorks writes that), so the size decides first; trailing padding after the last triangle is tolerated unless the file reads as ASCII.
function looksBinary(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 84) return false;
  const count = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
  const expected = 84 + 50 * count;
  if (expected === bytes.byteLength) return true;
  return count > 0 && expected < bytes.byteLength && !looksAscii(bytes);
}

function looksAscii(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 256)).trimStart().toLowerCase().startsWith("solid");
}

async function readBinary(bytes: Uint8Array, builder: MeshBuilder) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  builder.reserve(count);
  const corner = new Float32Array(9);
  for (let t = 0; t < count; t++) {
    if (t % BATCH === BATCH - 1) await yieldToEventLoop();
    // 12 bytes of normal (ignored: slicers derive it from the winding), then three corners, then a 2-byte attribute.
    const base = 84 + t * 50 + 12;
    for (let i = 0; i < 9; i++) corner[i] = view.getFloat32(base + i * 4, true);
    builder.addTriangle(corner);
  }
}

// ASCII facets are `facet normal … outer loop vertex x y z ×3 endloop endfacet`. A loop with more than three vertices (non-standard, but some exporters write polygons) is fanned into triangles. A facet ends at `endloop` or `endfacet`, whichever comes, so a writer that leaves out the loop keywords still reads.
async function readAscii(bytes: Uint8Array, builder: MeshBuilder) {
  const text = new TextDecoder("latin1").decode(bytes);
  const corner = new Float32Array(9);
  const loop: number[] = [];
  const flush = () => {
    for (let i = 2; i * 3 < loop.length; i++) {
      corner.set(loop.slice(0, 3), 0);
      corner.set(loop.slice((i - 1) * 3, i * 3), 3);
      corner.set(loop.slice(i * 3, i * 3 + 3), 6);
      builder.addTriangle(corner);
    }
    loop.length = 0;
  };
  let seen = 0;
  for (const m of text.matchAll(/\b(vertex|endloop|endfacet)\b(?:[ \t]+(\S+)[ \t]+(\S+)[ \t]+(\S+))?/gi)) {
    if (++seen % BATCH === 0) await yieldToEventLoop();
    if (m[1].toLowerCase() !== "vertex") {
      flush();
      continue;
    }
    if (m[2] === undefined) continue;
    loop.push(Number(m[2]), Number(m[3]), Number(m[4]));
  }
  flush();
}

// Merges vertices on their exact float32 bits (with -0 folded into 0) through an open-addressing hash table, so a mesh with millions of facets doesn't go through millions of string keys.
class MeshBuilder {
  private coords = new Float32Array(3 * 1024);
  private bits = new Uint32Array(this.coords.buffer);
  private count = 0;
  private table = new Int32Array(2048).fill(-1);
  private tris = new Uint32Array(3 * 1024);
  private triCount = 0;
  private scratch = new Float32Array(3);
  private scratchBits = new Uint32Array(this.scratch.buffer);

  reserve(triangles: number) {
    // Closed meshes have about half as many vertices as triangles; the arrays still grow past that if needed.
    this.grow(Math.max(1024, Math.ceil(triangles / 2)), Math.max(1024, triangles));
  }

  addTriangle(c: Float32Array) {
    for (let i = 0; i < 9; i++) if (!Number.isFinite(c[i])) return;
    const a = this.vertex(c[0], c[1], c[2]);
    const b = this.vertex(c[3], c[4], c[5]);
    const d = this.vertex(c[6], c[7], c[8]);
    if (a === b || b === d || a === d) return;
    if (this.triCount * 3 + 3 > this.tris.length) this.grow(0, this.triCount * 2);
    this.tris[this.triCount * 3] = a;
    this.tris[this.triCount * 3 + 1] = b;
    this.tris[this.triCount * 3 + 2] = d;
    this.triCount++;
  }

  finish(): StlMesh {
    return {
      vertices: this.coords.slice(0, this.count * 3),
      triangles: this.tris.slice(0, this.triCount * 3),
    };
  }

  private vertex(x: number, y: number, z: number): number {
    const s = this.scratch;
    s[0] = x === 0 ? 0 : x;
    s[1] = y === 0 ? 0 : y;
    s[2] = z === 0 ? 0 : z;
    const [bx, by, bz] = this.scratchBits;
    const mask = this.table.length - 1;
    let slot = hash(bx, by, bz) & mask;
    for (;;) {
      const index = this.table[slot];
      if (index === -1) break;
      if (this.bits[index * 3] === bx && this.bits[index * 3 + 1] === by && this.bits[index * 3 + 2] === bz) {
        return index;
      }
      slot = (slot + 1) & mask;
    }
    if (this.count * 3 + 3 > this.coords.length) {
      this.grow(this.count * 2, 0);
      return this.vertex(x, y, z);
    }
    const index = this.count++;
    this.bits[index * 3] = bx;
    this.bits[index * 3 + 1] = by;
    this.bits[index * 3 + 2] = bz;
    this.table[slot] = index;
    return index;
  }

  // Grows the vertex store (and rebuilds the table at ≤ 50% load) and/or the triangle store to at least the given counts.
  private grow(vertices: number, triangles: number) {
    if (vertices * 3 > this.coords.length) {
      const coords = new Float32Array(vertices * 3);
      coords.set(this.coords.subarray(0, this.count * 3));
      this.coords = coords;
      this.bits = new Uint32Array(coords.buffer);
      let size = 2048;
      while (size < vertices * 2) size *= 2;
      this.table = new Int32Array(size).fill(-1);
      const mask = size - 1;
      for (let i = 0; i < this.count; i++) {
        let slot = hash(this.bits[i * 3], this.bits[i * 3 + 1], this.bits[i * 3 + 2]) & mask;
        while (this.table[slot] !== -1) slot = (slot + 1) & mask;
        this.table[slot] = i;
      }
    }
    if (triangles * 3 > this.tris.length) {
      const tris = new Uint32Array(triangles * 3);
      tris.set(this.tris.subarray(0, this.triCount * 3));
      this.tris = tris;
    }
  }
}

function hash(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z, 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

// The shortest plain decimal (never exponent notation, which some 3MF consumers reject) that reads back as the same float32. Six significant digits with trailing zeros stripped already yields the shortest form whenever one under six digits exists, because a float32 is far more precise than half a unit in the sixth digit.
export function formatCoordinate(value: number): string {
  if (value === 0) return "0";
  for (let digits = 6; digits <= 9; digits++) {
    const s = value.toPrecision(digits);
    if (Math.fround(Number(s)) === value) return plainDecimal(s);
  }
  return plainDecimal(value.toPrecision(9));
}

function plainDecimal(s: string): string {
  const e = s.indexOf("e");
  let out = s;
  if (e !== -1) {
    const exponent = Number(s.slice(e + 1));
    const significant = s.slice(0, e).replace(/[-.]/g, "").length;
    out = Number(s).toFixed(Math.min(100, Math.max(0, significant - 1 - exponent)));
  }
  return out.includes(".") ? out.replace(/0+$/, "").replace(/\.$/, "") : out;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

// CRC-32 (the zip polynomial), which a zip entry header needs and fflate doesn't export.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

type ZipEntry = { name: string; crc: number; size: number; compressed: Uint8Array[] };

// Collects ASCII into fixed-size pieces and deflates each as it fills, so a large mesh's XML is never held whole (it runs to 1.5× the STL's size). Pieces are always the same size, so the compressed bytes are the same for the same input.
class DeflatingWriter {
  private static readonly PIECE = 1 << 16;
  private buf = new Uint8Array(DeflatingWriter.PIECE);
  private len = 0;
  private crc = 0;
  private size = 0;
  private compressed: Uint8Array[] = [];
  private deflate = new Deflate({ level: 6 }, (chunk) => {
    this.compressed.push(chunk);
  });

  ascii(s: string) {
    for (let i = 0; i < s.length; i++) {
      if (this.len === this.buf.length) this.flush(false);
      this.buf[this.len++] = s.charCodeAt(i);
    }
  }

  bytes(b: Uint8Array) {
    for (const byte of b) {
      if (this.len === this.buf.length) this.flush(false);
      this.buf[this.len++] = byte;
    }
  }

  finish(name: string): ZipEntry {
    this.flush(true);
    return { name, crc: this.crc, size: this.size, compressed: this.compressed };
  }

  private flush(final: boolean) {
    // A copy: fflate may keep a reference to what it is given, and the buffer is reused.
    const piece = this.buf.slice(0, this.len);
    this.crc = crc32(piece, this.crc);
    this.size += piece.length;
    this.deflate.push(piece, final);
    this.len = 0;
  }
}

function smallEntry(name: string, text: string): ZipEntry {
  const data = new TextEncoder().encode(text);
  return { name, crc: crc32(data), size: data.length, compressed: [deflateSync(data, { level: 6 })] };
}

// A plain zip (deflate, sizes in the local headers, no data descriptors, no zip64; the 3MF stays far below 4 GB) with every entry dated 1980-01-01 00:00, the earliest a zip can hold, so the bytes don't depend on the clock or the timezone.
function zipArchive(entries: ZipEntry[]): Uint8Array {
  const DOS_TIME = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1;
  const encoder = new TextEncoder();
  const names = entries.map((e) => encoder.encode(e.name));
  const csizes = entries.map((e) => e.compressed.reduce((n, c) => n + c.length, 0));
  const localSize = entries.reduce((n, _, i) => n + 30 + names[i].length + csizes[i], 0);
  const centralSize = entries.reduce((n, _, i) => n + 46 + names[i].length, 0);
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let at = 0;
  const offsets: number[] = [];
  entries.forEach((entry, i) => {
    offsets.push(at);
    view.setUint32(at, 0x04034b50, true);
    view.setUint16(at + 4, 20, true); // version needed: 2.0 (deflate)
    view.setUint16(at + 6, 0, true); // flags
    view.setUint16(at + 8, 8, true); // method: deflate
    view.setUint16(at + 10, DOS_TIME, true);
    view.setUint16(at + 12, DOS_DATE, true);
    view.setUint32(at + 14, entry.crc, true);
    view.setUint32(at + 18, csizes[i], true);
    view.setUint32(at + 22, entry.size, true);
    view.setUint16(at + 26, names[i].length, true);
    view.setUint16(at + 28, 0, true); // extra field length
    out.set(names[i], at + 30);
    at += 30 + names[i].length;
    for (const chunk of entry.compressed) {
      out.set(chunk, at);
      at += chunk.length;
    }
  });
  const centralStart = at;
  entries.forEach((entry, i) => {
    view.setUint32(at, 0x02014b50, true);
    view.setUint16(at + 4, 20, true); // version made by
    view.setUint16(at + 6, 20, true); // version needed
    view.setUint16(at + 8, 0, true);
    view.setUint16(at + 10, 8, true);
    view.setUint16(at + 12, DOS_TIME, true);
    view.setUint16(at + 14, DOS_DATE, true);
    view.setUint32(at + 16, entry.crc, true);
    view.setUint32(at + 20, csizes[i], true);
    view.setUint32(at + 24, entry.size, true);
    view.setUint16(at + 28, names[i].length, true);
    // Extra field, comment, disk number, internal and external attributes: all zero (already).
    view.setUint32(at + 42, offsets[i], true);
    out.set(names[i], at + 46);
    at += 46 + names[i].length;
  });
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 8, entries.length, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, at - centralStart, true);
  view.setUint32(at + 16, centralStart, true);
  return out;
}

// The 3MF model part for one mesh: one object, named after the file (slicers show it in their object list), placed on the plate by its build item.
async function modelEntry(mesh: StlMesh, objectName: string): Promise<ZipEntry> {
  const { vertices, triangles } = mesh;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i++) {
    const axis = i % 3;
    if (vertices[i] < min[axis]) min[axis] = vertices[i];
    if (vertices[i] > max[axis]) max[axis] = vertices[i];
  }
  // A transform isn't float32 data, so it is written like normalizeThreeMf writes one: six decimals, trailing zeros dropped.
  const shift = [
    TARGET_CENTER_MM - (min[0] + max[0]) / 2,
    TARGET_CENTER_MM - (min[1] + max[1]) / 2,
    -min[2],
  ].map((v) => plainDecimal(v.toFixed(6)).replace(/^-0$/, "0"));

  const out = new DeflatingWriter();
  out.ascii(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n' +
      " <resources>\n" +
      '  <object id="1" type="model" name="',
  );
  out.bytes(new TextEncoder().encode(escapeXml(objectName)));
  out.ascii('">\n   <mesh>\n    <vertices>\n');
  for (let i = 0; i < vertices.length; i += 3) {
    if (i % (3 * BATCH) === 3 * BATCH - 3) await yieldToEventLoop();
    out.ascii(
      `     <vertex x="${formatCoordinate(vertices[i])}" y="${formatCoordinate(vertices[i + 1])}" z="${formatCoordinate(vertices[i + 2])}"/>\n`,
    );
  }
  out.ascii("    </vertices>\n    <triangles>\n");
  for (let i = 0; i < triangles.length; i += 3) {
    if (i % (3 * BATCH) === 3 * BATCH - 3) await yieldToEventLoop();
    out.ascii(`     <triangle v1="${triangles[i]}" v2="${triangles[i + 1]}" v3="${triangles[i + 2]}"/>\n`);
  }
  out.ascii(
    "    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build>\n" +
      `  <item objectid="1" transform="1 0 0 0 1 0 0 0 1 ${shift.join(" ")}"/>\n` +
      " </build>\n</model>\n",
  );
  return out.finish("3D/3dmodel.model");
}

const CONTENT_TYPES_XML =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
  "</Types>\n";

const RELS_XML =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
  "</Relationships>\n";

// An indexed mesh as a 3MF archive. `filename` names the object inside (an .stl extension is dropped).
export async function meshToThreeMf(mesh: StlMesh, filename: string): Promise<Uint8Array> {
  const name = filename.replace(/\.stl$/i, "") || "model";
  return zipArchive([
    smallEntry("[Content_Types].xml", CONTENT_TYPES_XML),
    smallEntry("_rels/.rels", RELS_XML),
    await modelEntry(mesh, name),
  ]);
}

// The whole conversion: STL bytes in, 3MF archive bytes out. Throws StlError for anything that isn't a usable STL.
export async function stlToThreeMf(stl: Uint8Array, filename: string): Promise<Uint8Array> {
  return meshToThreeMf(await parseStl(stl), filename);
}

// Reads an STL arriving as a stream (an upload, an app's save, a download) and converts it, refusing once more than `maxBytes` have arrived, whatever Content-Length claimed. `sizeHint` (a Content-Length) lets the buffer be allocated once. The STL's bytes are let go once parsed, before the 3MF is written. Returns the name and bytes to stage. Throws StlError.
export async function convertStlStream(
  filename: string,
  body: ReadableStream<Uint8Array>,
  { maxBytes = MAX_STL_BYTES, sizeHint }: { maxBytes?: number; sizeHint?: number } = {},
): Promise<{ filename: string; bytes: Uint8Array }> {
  const tooLarge = () =>
    new StlError(`larger than the ${Math.round(maxBytes / 1024 / 1024)} MB limit for STL files`, true);
  if (sizeHint !== undefined && sizeHint > maxBytes) {
    await body.cancel().catch(() => {});
    throw tooLarge();
  }
  let buf: Uint8Array | null = new Uint8Array(
    sizeHint && Number.isFinite(sizeHint) && sizeHint > 0 ? sizeHint : 1 << 20,
  );
  let size = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    if (size + value.byteLength > buf.length) {
      const grown: Uint8Array = new Uint8Array(Math.min(maxBytes, Math.max(buf.length * 2, size + value.byteLength)));
      grown.set(buf.subarray(0, size));
      buf = grown;
    }
    buf.set(value, size);
    size += value.byteLength;
  }
  const mesh = await parseStl(buf.subarray(0, size));
  buf = null;
  return { filename: threeMfNameForStl(filename), bytes: await meshToThreeMf(mesh, filename) };
}
