# Apps: open with & save back

*Read before touching the apps registry (Settings → Apps), the "Open in" app entries, the CORS grant on the tokened file route, or `/api/apps/return`. Update in the same PR that changes this behaviour. The operator- and app-author-facing contract is [`docs/integrations/apps.mdx`](../integrations/apps.mdx).*

An **app** is an external web tool an admin registers, so members can open a model file in it and, if the app supports it, save the result back onto the model. Printables launched "Apps" (Dec 2026) as a curated directory of links. This is the version that hands the file over and takes a file back, which is what a private catalog gets value from. It generalizes the unmerged `scanruler-integration` branch: ScanRuler is now just a preset (`APP_PRESETS`).

## Why a URL and nothing else

The whole integration is two URLs: the app gets `{fileUrl}` to fetch and, optionally, `{returnUrl}` to POST to. We never load, bundle or run an app's code. That is deliberate:

- **Licences.** Many of the useful tools are AGPL/GPL (ScanRuler, anything built on OpenSCAD). Linking out keeps them at arm's length from this MIT codebase, just as the slicer container does for OrcaSlicer. A *modified* hosted copy of an AGPL app must publish its source, but that is the operator's concern, not ours.
- **No plugin runtime.** It follows the out-of-process, API-first plugin direction: an app talks to the core only through two narrow, versionable endpoints, has no database access, and has no session.
- **No CSP change.** Apps open in a new tab, so `frame-src` and `frame-ancestors` stay as they are. Embedding apps in an iframe panel would need a per-request CSP (the static `headers()` in `next.config.ts` can't read the apps table), so it is deferred.

## Layout

| Piece | Where | Pure? |
|---|---|---|
| Template rules, placeholders, extension list, presets | `src/lib/apps/template.ts` | yes |
| Save-back grant (sign/verify) | `src/lib/apps/return-grant.ts` | yes (key injected) |
| Save request parsing (`filename`, `mode`) | `src/lib/apps/return-request.ts` | yes |
| CORS matching | `src/lib/apps/cors.ts` | yes |
| Registry reads | `src/lib/apps/registry.ts` | no |
| Launch (mint tokens, expand template) | `src/app/models/app-actions.ts` | — |
| Save-back route | `src/app/api/apps/return/[grant]/route.ts` | — |
| The write | `saveFileToModel` in `src/lib/model-mutations.ts` | — |
| Admin UI | `src/app/settings/apps/` | — |

## Registry

`apps` table: name, `url_template`, derived `origin`, `extensions` (model extensions only), `enabled`. It is **admin-only**, because registering an app sends it the catalog's files (paid content) and, with `{returnUrl}`, lets it write. The admin is the reviewer, the role Printables' staff play. There is no per-user opt-in and no env flag: an instance with no apps has no surface.

- **`checkUrlTemplate` is the single source of truth.** It runs in the settings form (live feedback), in the save action, and again at launch, so a stored template that a later rule would reject fails closed.
- **Placeholders can't touch the origin.** The template is expanded twice with different dummy values and the origins compared. The origin is both the CORS allowlist entry and the launch action's final check (an expanded URL on any other origin is refused), so it must be fixed by the template.
- **Expansion is a single pass with `encodeURIComponent`.** A model title containing `{returnUrl}` stays literal text.
- **Save-back is derived from `{returnUrl}` in the template**, not stored as a switch, so the two can't disagree. Removing the placeholder, disabling the app or deleting it all void existing grants, because the route re-checks the app on every request.

## Open with

The file menu (`file-download-menu.tsx`) lists enabled apps whose extensions match. It shows for members only: `apps` is absent on share pages and in the version and wizard previews (`modelId: null`). The page passes `{id, name, extensions}` and never the template.

On click, the tab is opened synchronously (popup blocker), the opener is cut, and then `appLaunchUrl` (server action) is called, which:

- re-checks the session, the app, the file kind and the extension, and that the model isn't trashed;
- mints a **10-minute** `shortFileToken` for `/api/files/<id>/<token>/<filename>`. It is short because the URL lands in a third-party site's address bar, history and access logs, unlike slicer deep links. It is the path form because apps, like Orca, name the file after the last path segment;
- if the template saves back, mints a return grant;
- expands the template with absolute URLs from `appUrl()` (`BETTER_AUTH_URL`), since the app fetches from outside.

Tokens are minted on click, not at render, so a model page left open for an hour still works.

**CORS on the tokened file route.** `/api/files/[id]/[token]/[filename]` adds `Access-Control-Allow-Origin` only when the request's `Origin` exactly matches an *enabled* app's origin (`appCorsHeaders`). It never sends `Allow-Credentials`. Every response carries `Vary: Origin`, so a cache can't serve one origin's copy to another. The lookup runs only for requests that carry an Origin header (slicers, the image optimizer and downloads don't). The cookie-authenticated `/api/files/<id>` never gets CORS.

## Save back

`{returnUrl}` is `/api/apps/return/<grant>`. The **grant** (`return-grant.ts`) is a stateless HMAC token like the API's upload handles, under its own scrypt-derived key. Its claims are app, model, the opened file (null for a generated variant, which can't be replaced) and the launching user, with a **12-hour** expiry: long enough for an editing session. It is the app's entire credential. A leaked grant reaches one model, as one user, until expiry, and every save is a revertable version.

The route re-resolves everything per request. It refuses with:

- 401 for a bad or expired grant, or when the user is gone;
- 403 when the app is disabled or no longer has `{returnUrl}`;
- 404 when the model is trashed or gone;
- 409 for `mode=replace` when the opened file is no longer on the model.

- **POST body = raw bytes**, `?filename=` (path stripped, control characters removed, extension decides the kind; images, PDFs and videos are accepted too) and `?mode=add|replace` (replace is model files only). The content type comes from the extension, never the request. The per-kind caps are `MAX_FILE_BYTES`, shared with platform import. They are checked against `Content-Length` and again on the stream, since chunked bodies have none. Staged bytes are deleted on any refusal after staging.
- **The write is `saveFileToModel`**, which loads the model's current fields and calls `updateModelRecord` with one new file (plus, for replace, the opened file removed and its slot given to the new one via `modelFileOrder`). Versioning, slicing, revalidation and duplicate flagging are therefore identical to the editor. Duplicates are auto-confirmed (flagged for moderators) because no one is there to answer the prompt. The version is recorded with reason `"app"` ("Saved from an app" in History), attributed to the launching member. Replacing a `.scad` drops its generated variants, as removing it in the editor does.
- **Grant chaining.** The 201 response carries a new `returnUrl` aimed at the file just saved (if it is a model file), **with the original expiry**. A second `mode=replace` therefore overwrites what this session last wrote, and the old grant's replace answers 409 because its file is gone. Saving can't stretch a grant past its first 12 hours.
- **CORS** on this route is the grant's own app origin. When the grant itself is bad, any enabled app origin may read the refusal, so the app can tell the user "expired". The raw-body POST is preflighted; `OPTIONS` answers with methods, headers and max-age only when the origin is granted.

## Deliberately not done (yet)

- **Share pages.** The ScanRuler branch offered it there with the long-lived share token in the app's URL, which would hand the third-party host a credential for the whole shared model or collection. If wanted, mint a short file token from the share link in a public server action instead.
- **Install by manifest** (`/.well-known/…` describing name, template and types) and a shared registry of known apps: the admin types the template today, helped by presets.
- **Embedded panels** (iframe + postMessage bridge): needs per-request CSP.
- **OAuth for apps.** The grant covers "save into the model I opened". An app that wants to browse or search the catalog should use the REST API (`/api/v1`), whose OAuth clients are still on the roadmap.

## Verifying a change

Unit tests cover templates, grants, request parsing and CORS. The flow needs a running app (`verify` skill) with `STORAGE_BACKEND=filesystem`:

1. Register an app through the `createApp` action with a template like `http://127.0.0.1:9999/edit?open={fileUrl}&save={returnUrl}`.
2. Call `appLaunchUrl` on the model page.
3. Fetch the `fileUrl` with and without `Origin: http://127.0.0.1:9999`.
4. POST to the `returnUrl` with `mode=replace`, then again with the old and the chained `returnUrl`.
5. Disable the app and confirm 403 and no CORS.
