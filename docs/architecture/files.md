# Uploads, downloads & file tokens

*Read before touching upload/download routes, image rendering, file tokens or the storage backends. Update in the same PR that changes this behaviour.*

## Storage backends

File bytes live behind the `BlobStore` interface (`src/lib/blob-store.ts`): `put` / `get` (optionally a byte range) / `delete`, by key. Two implementations — `S3BlobStore` (`blob-store-s3.ts`) and `FsBlobStore` (`blob-store-fs.ts`, a directory such as a Docker volume) — picked by `STORAGE_BACKEND` through `resolveStorageConfig`. **Nothing outside those files may touch a backend directly**: go through `blobStore()` in `src/lib/storage.ts` (or the helpers there and `deleteS3Keys`). The store is built on first use, not at import, so importing storage code has no side effects and a misconfiguration fails where files are touched.

The contract every backend must keep (and `blob-store-fs.test.ts` pins for the filesystem one):

- **`get` returns `null` for a missing key** (the routes 404 on it) and throws for anything else. A range is inclusive and clamped to the object; `contentLength` is the length actually returned, used as the `Content-Length` of `206` responses.
- **A failed `put` leaves nothing readable under the key** — the filesystem store writes a `.partial` temp file and renames it into place.
- **`delete` is idempotent** — versioning can delete a key that's already gone.
- **Keys are opaque relative paths** (`uploads/<uuid>/<name>`), generated server-side and never renamed (snapshots reference them, see [versioning.md](./versioning.md)). The filesystem store still rejects any key that could resolve outside its root, since keys round-trip through the DB. The `s3_key` column / `s3Key` field predate the abstraction and hold a key for whichever backend is configured.

One backend per instance: there is no per-file backend column, so switching means copying all objects under the same keys.

## Uploads

Uploads stream through `POST /api/upload` to storage (no browser↔S3 CORS setup needed); only signed-in users can upload, and file extensions are validated server-side. Kinds are `model`, `image`, `pdf` and `video`; **`image` and `video` are one gallery group** (`GALLERY_KINDS`, `src/lib/file-kind.ts`) — they share the model's `position` sequence, either can be the cover, and any new cover query must select both (`inArray(f.kind, GALLERY_KINDS)`), not `kind = "image"`. The `kind` column is plain text, so adding a kind needs no migration. Stored content types are always derived from the allowlisted extension (`contentTypeForFilename`), never from a client header/value — `/api/files` serves images inline on our origin, so an uploader-chosen `text/html` would be stored XSS. File routes also send `X-Content-Type-Options: nosniff`.

**STL is accepted on the way in, never stored.** Every path a file enters through (`/api/upload`, `/api/v1/uploads`, `/api/apps/return`, `stageImportedAssets`) calls `stageIncoming` (`src/lib/storage.ts`) instead of `stageStream`. For an `.stl` it reads the body whole, wraps it in a plain `.3mf` with `stlToThreeMf` (`src/lib/stl-to-3mf.ts`, pure, unit-tested) and stages that under the `.3mf` name. Every other file streams through unchanged. So:

- **The staged `filename` can differ from the one sent.** Responses and the create form use the staged one. Validation of what a route *accepts* uses `acceptedExtensions`/`incomingKindForFilename`; everything about *stored* files (`createModel`'s check, app "opens" types, slicing, deep links) keeps `MODEL_EXTENSIONS`, which has no `.stl`. Add a new entry path through `stageIncoming`, or STLs arriving there will be refused (or worse, staged as STL).
- **Conversion is in memory, so STL has its own limit**, `MAX_STL_BYTES` (256 MB), enforced on the bytes as they arrive. The XML is deflated as it is written and the work yields to the event loop between batches. Measured on a 230 MB STL: 8 s, ~390 MB above the STL itself, no stall over ~0.25 s.
- **The output is deterministic.** It has a fixed zip date, first-seen vertex order, and a hand-written zip with no data descriptors, so the same STL hashes the same and duplicate detection keeps working. Units are millimeters, and the build item is moved onto the plate the way `normalizeThreeMf` does it, while the vertices keep their STL float32 values exactly.
- Failures throw `StlError` (`tooLarge` → 413, else 400; an import turns it into a warning and skips the file).

`stageStream`/`stageBuffer` (`src/lib/storage.ts`) return a **SHA-256 `contentHash`** alongside the size, both derived from the bytes as they stream to storage so the object never has to be read back. `createModel`/`updateModel` store it on `kind: "model"` rows only (`model_files.content_hash`) — images and PDFs are legitimately shared between models — and use it to flag re-uploaded files as duplicates (see [`import.md`](./import.md#duplicate-detection)). Like `size`, the value round-trips through the client, so it is re-validated as 64-char lowercase hex on the way in; it is a dedup hint, not a trust boundary.

## Downloads & images

Downloads and images stream from storage through `GET /api/files/[id]`, so the storage backend never needs to be reachable from the browser. Both file routes **answer byte-range requests** (`src/lib/http-range.ts` parses the header, the route passes it to the blob store and replies `206` + `Content-Range`, or `416` for a start past the end): a `<video>` seeks by range, and Safari refuses to play a source whose server doesn't do this at all. Ranged responses are deliberately *not* counted as downloads — one scrub would otherwise register dozens. The route accepts a session cookie (browser links/downloads) **or a signed file token** (`src/lib/file-token.ts`: HMAC over file id + expiry, keyed off `BETTER_AUTH_SECRET`, expiry bucketed to week boundaries so URLs stay cache-stable). Tokens exist because two consumers cannot send cookies: the next/image optimizer (its internal fetch carries no request headers) and slicer deep links. Images therefore render from `fileSrc(id)` (`…?token=…`) — signed server-side and passed down in the card/gallery data, since cards also render inside client components — and deep links use the token **path** variant `/api/files/[id]/[token]/[filename]` (Orca keeps the query string when naming downloads, so `?token=` would corrupt the filename). `next.config.ts` must keep `images.localPatterns` allowing `/api/files/**` with unrestricted `search`, or Next 16 rejects the tokened srcs.

Registered apps ([apps.md](./apps.md)) get the same token path route, but with a **10-minute** `shortFileToken` minted on click, because their URL lands in a third-party web address. Apps fetch it from their own web page, so the path route (and only it) answers with `Access-Control-Allow-Origin` for the exact origin of an enabled app, never with credentials, and always with `Vary: Origin`.

A third, anonymous variant serves public share links: `/api/files/shared/[fileId]?share=<token>` (and its slicer-deep-link path form `/api/files/shared/[fileId]/[token]/[filename]`) re-checks the share link and the file's model membership on every request instead of trusting a signed file token, so a revoked link stops serving at once (see [auth-and-access.md](./auth-and-access.md#public-share-links)). All three routes stream through `serveModelFile` (`src/lib/serve-file.ts`) — the range, content-type and download-count handling lives there; each route only does its own authorization and picks its `Cache-Control`.

BOM item images are not stored files: they are vendor URLs fetched through `/api/bom-image` (same-origin, so the `img-src 'self'` CSP holds). Because it serves third-party bytes on our origin, it passes **raster types only** (`allowedBomImageType` — `image/svg+xml` is rejected, since an SVG opened directly as a document would run its script as the viewer), and its responses get `Content-Security-Policy: default-src 'none'; sandbox` from `next.config.ts`. That header has to live there, after the global rule: for the same key the last matching `headers()` rule wins, so a CSP set in the route handler is silently replaced by the app-wide one. Members call it with `?url=`; public share pages with `?share=&item=` (see [auth-and-access.md](./auth-and-access.md#public-share-links)). Accepted gap: the private-IP check resolves the host separately from the fetch, so DNS rebinding between the two is not prevented.

## Export zip

`GET /api/models/[id]/export` bundles one model into a `.zip`: `metadata.json` (the manifest — see below), `README.md` (title + version + description, already Markdown source), `bom.csv` (`bomToCsv`, omitted when the BOM is empty) and the files under `files/` (model), `documents/` (PDF) and `images/`. Session-gated but **not** owner-gated — it is a bundle of downloads the viewer could already fetch one by one.

`metadata.json` is what makes the archive re-importable ([import.md](import.md#archive-import)); the folder tree alone is lossy. It carries tags, the category **name** (ids are per-instance), the BOM *with* sections (`bom.csv` is flat), `sourceUrl`, and one entry per file with its `kind`, its real `filename` (which differs from the entry `path` when dedupe renamed it), its sync provenance (`imported`, `sourceFileId`, `sourceModifiedAt`, `onshapeElementId`) and whether it is a customizer-**generated** variant. Adding a field does **not** bump `formatVersion` — the reader treats every field as optional, so old readers ignore what they don't know and archives written before the manifest existed still import.

The archive is named `<title>_v<version>.zip`. That number must keep agreeing with the History panel's numbering, which is positional over the *retained* `model_versions` rows (the cap prunes oldest-first, and pre-versioning models have none and display as v1) — hence `exportedVersionNumber(count)`, not a stored version id.

The zip is built by `buildModelExportZip` (`src/lib/model-export.ts`), kept pure so it can be unit-tested; the route only reads the bytes (`readFileBytes`) and sets the headers. Three things it must keep doing:

- **Sanitize entry names.** `model_files.filename` is user-controlled, so a `../` in one would let an extractor write outside the destination ("zip slip"): only the last path segment survives, and `.`/`..` are replaced.
- **Dedupe per folder, case-insensitively.** Filenames aren't unique, and the archive gets extracted onto case-insensitive filesystems — the second `part.3mf` becomes `part-2.3mf` so neither overwrites the other.
- **Cap the total size** (`MAX_EXPORT_BYTES`, `413` past it). `zipSync` buffers the whole archive and its inputs in memory; a streaming zip is the fix if real models ever get close.

Exports are **live state only** — `model_files`, not `model_versions` snapshots (see [versioning.md](versioning.md)). Re-importing one is the archive importer's job, documented in [import.md](import.md#archive-import).
