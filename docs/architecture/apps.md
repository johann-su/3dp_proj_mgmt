# Apps: start, open with & save back

*Read before touching the apps registry (Settings → Apps), the Apps page, the "Open in" app entries, the CORS grant on the tokened file route, or `/api/apps/return`. Update in the same PR that changes this behaviour. The operator- and app-author-facing contract is [`docs/integrations/apps.mdx`](../integrations/apps.mdx).*

An **app** is an external web tool an admin registers. Members either **start** it from the Apps page (design something, and the app's first save creates a model) or **open a model file** in it (and the app saves back onto that model). Printables launched "Apps" (Dec 2026) as a directory of links. This is the version that hands files over and takes them back, which is what a private catalog gets value from. It generalizes the old `scanruler-integration` branch: ScanRuler is now a preset (`APP_PRESETS`), and so is TrailPrint3D (start link only).

## Why a URL and nothing else

The whole integration is URLs: the app gets `{fileUrl}` to fetch and/or `{returnUrl}` to POST to. We never load, bundle or run an app's code. That is deliberate:

- **Licences.** Many of the useful tools are AGPL/GPL (ScanRuler, TrailPrint3D, anything built on OpenSCAD). Linking out keeps them at arm's length from this MIT codebase, as the slicer container does for OrcaSlicer.
- **No plugin runtime.** It follows the out-of-process, API-first plugin direction: an app talks to the core through two narrow, versioned endpoints, with no database access and no session.
- **No CSP change.** Apps open in a new tab, so `frame-src` and `frame-ancestors` stay as they are. Embedding an app in an iframe panel would need a per-request CSP (the static `headers()` in `next.config.ts` can't read the apps table), so it is deferred.

## Layout

| Piece | Where | Pure? |
|---|---|---|
| Template rules, placeholders, the form check, presets | `src/lib/apps/template.ts` | yes |
| Save-back grant (sign/verify) | `src/lib/apps/return-grant.ts` | yes (key injected) |
| Save request parsing (`filename`, `mode`, `title`), contract version | `src/lib/apps/return-request.ts` | yes |
| What a save does (`planSave`, `allowedModes`) | `src/lib/apps/save-plan.ts` | yes |
| CORS matching | `src/lib/apps/cors.ts` | yes |
| Registry reads | `src/lib/apps/registry.ts` | no |
| Launch records (one model per launch) | `src/lib/apps/launches.ts` | no |
| Start action (Apps page) | `src/app/apps/actions.ts` | — |
| File launch action (file menu) | `src/app/models/app-actions.ts` | — |
| Save-back route | `src/app/api/apps/return/[grant]/route.ts` | — |
| The writes | `createModelFromFile`, `saveFileToModel` in `src/lib/model-mutations.ts` | — |
| Apps page | `src/app/apps/` | — |
| Admin UI | `src/app/settings/apps/` | — |

## Registry

The `apps` table holds a name, a description, a **start URL** (`start_url_template`), an **open URL** (`url_template`), the derived `origin`, `extensions` (model extensions, only with an open URL) and `enabled`. It is **admin-only**, because registering an app sends it the catalog's files (paid content) and, with `{returnUrl}`, lets it create and write models. The admin is the reviewer, the role Printables' staff play. There is no env flag: an instance with no apps has no save-back surface, and its Apps page only shows how to add one.

- **`checkAppConfig` is the single source of truth.** It runs in the settings form (live feedback) and the save action. The launch actions and the save-back route re-check the stored template (`checkStartTemplate` / `checkOpenTemplate` / `launchSavesBack`), so a template that a later rule would reject fails closed.
- **The two URLs differ in placeholders.** A start URL has no file or model, so `{returnUrl}` is its only placeholder; without it, the app is a plain link. An open URL must take `{fileUrl}`.
- **One origin per app.** Both URLs must share it, because it is the app's single CORS entry. Placeholders can't touch it: each template is expanded twice with different dummy values and the origins compared. The launch actions refuse an expanded URL on any other origin.
- **Expansion is a single pass with `encodeURIComponent`.** A model title containing `{returnUrl}` stays literal text.
- **Save-back is derived per URL** from `{returnUrl}` being in it, not stored as a switch. The grant records which URL handed it out (`kind`), so removing `{returnUrl}` from one URL voids exactly those grants. Disabling or deleting the app voids them all, because the route re-checks the app on every request.

## The Apps page and the sidebar

`/apps` (members only) lists every enabled app as a card: a letter tile, the description, the file types it opens, and an **Open** button when it has a start URL. Favicons aren't used: the CSP allows same-origin images only, and fetching a third party's icon would tell it who browses the catalog.

- A start URL **without** `{returnUrl}` is a plain `target=_blank` link, rendered into the page because it carries no secret. After the click, the card points to New model for adding what the member exported.
- A start URL **with** `{returnUrl}` is minted on click by `appStartUrl`: the tab opens synchronously (popup blocker), the opener is cut, then it is pointed at the app. The grant names no model.

The sidebar's **Apps** item (Browse, after Search) shows for every signed-in member, even with no apps, so the feature can be found. The empty page explains what apps are and who can add one, in three versions: an admin gets an "Add an app" button, a member is told to ask an admin, and on an instance with **no admin at all** the page names `INITIAL_ADMIN_EMAIL` with the viewer's email. That last case matters because Settings → Apps is admin-only, so without the hint nobody could find out why it's missing.

## Open with

The file menu (`file-download-menu.tsx`) lists enabled apps that have an open URL and whose extensions match. It shows for members only: `apps` is absent on share pages and in the version and wizard previews (`modelId: null`). The page passes `{id, name, extensions}`, never a template.

On click, `appLaunchUrl` (server action):

- re-checks the session, the app, the file kind and the extension, and that the model isn't trashed;
- mints a **10-minute** `shortFileToken` for `/api/files/<id>/<token>/<filename>`. It is short because the URL lands in a third-party site's address bar, history and access logs. It is the path form because apps, like Orca, name the file after the last path segment;
- if the open URL saves back, mints a grant naming the model and the opened file;
- expands the template with absolute URLs from `appUrl()` (`BETTER_AUTH_URL`), since the app fetches from outside.

**CORS on the tokened file route.** `/api/files/[id]/[token]/[filename]` adds `Access-Control-Allow-Origin` only when the request's `Origin` exactly matches an *enabled* app's origin (`appCorsHeaders`). It never sends `Allow-Credentials`, and every response carries `Vary: Origin`. The lookup runs only for requests with an Origin header (slicers, the image optimizer and downloads don't send one). The cookie-authenticated `/api/files/<id>` never gets CORS.

## Save back

`{returnUrl}` is `/api/apps/return/<grant>`. The **grant** (`return-grant.ts`) is a stateless HMAC token like the API's upload handles, under its own scrypt-derived key. Its claims are app, **launch id** (random, one per click), kind (start/file), model (null for a start launch), the replace target, and the launching user, with a **12-hour** expiry. It is the app's entire credential: it reaches the model it names, or creates at most one, as one user, until expiry, and every save is a revertable version.

**What a POST does is `planSave`** (pure, unit-tested), from the grant, the launch record and the mode:

- `mode=new` creates a model (`createModelFromFile`: owned by the launching member, titled from `?title=` or the filename, category "Other", description "Made with <app>.", versioned from creation). It is allowed from either kind of launch, so "recreate this scan as a separate design" works from a file too.
- `mode=add` adds next to the other files; images (they join the gallery), PDFs and videos are accepted.
- `mode=replace` puts a model file in the replace target's slot (`saveFileToModel` → `updateModelRecord`, reason `"app"`). The old one stays in the history.

**A launch creates at most one model.** `app_launches` gets a row the first time a launch saves with `mode=new`, keyed by the launch id from the grant. A repeat `new` on the same launch answers **409 with a `returnUrl`** for the model that launch already made, so a retry after a dropped connection can't create a duplicate. The row is **claimed in one upsert before the create**, so concurrent first saves can't both win: the losers get 409 "in progress". A claim with no model after 5 minutes (a request that died mid-save) is taken over by the next attempt. The row also tracks the **last model file the launch saved** there (`noteLaunchSave`), so the original start `returnUrl` keeps working for `add`/`replace` after the first save, even for an app that never switches to the re-issued one.

**Grant chaining.** Every 201 carries a new `returnUrl` naming the model and the model file just saved, **with the original expiry and launch id**. A later `mode=replace` therefore overwrites what this session last wrote, and a replace through a grant whose file is gone answers 409. Adding an image or PDF leaves the replace target as it was. Saving can't stretch a grant past its first 12 hours.

**The rest of the route.**

- It re-resolves everything per request: 401 for a bad or expired grant or a deleted user, 403 when the app is disabled or the launching URL no longer has `{returnUrl}`, 404 when the model is trashed or gone.
- `GET` reports the target, the replace target and **`modes`**, the modes a save would accept right now.
- The model and replace target are checked before the body is read, so an app doesn't upload into a refusal.
- The body is raw bytes. The filename has its path stripped and control characters removed, and its extension decides the kind. The content type comes from the extension, never the request. Per-kind caps are `MAX_FILE_BYTES` (shared with platform import), checked against `Content-Length` and again on the stream. Staged bytes are deleted on any refusal after staging.
- Duplicates are auto-confirmed (flagged for moderators), since nobody is there to answer the prompt.
- **Every response carries `"version": 1`** (`APPS_CONTRACT_VERSION`), errors included. Within 1, changes are additive only; a breaking change becomes 2, served next to 1 for a while.
- CORS is the grant's own app origin. When the grant itself is bad, any enabled app origin may read the refusal, so the app can say "expired". The raw-body POST is preflighted; `OPTIONS` answers with methods, headers and max-age only when the origin is granted.

## Deliberately not done (yet)

- **Share pages.** Offering apps there would hand a third-party host a credential for the whole shared model or collection. If wanted, mint a short file token from the share link in a public server action instead.
- **Install by manifest** (`/.well-known/…` describing name, URLs and types) and a shared registry of known apps: the admin types the URLs today, helped by presets.
- **Embedded panels** (iframe + postMessage bridge): needs per-request CSP.
- **OAuth for apps.** The grant covers "save what I make". An app that wants to browse or search the catalog should use the REST API (`/api/v1`), whose OAuth clients are still on the roadmap.
- **More than one file per save.** Each POST is one file and one version; a model with several parts takes several saves through the chained `returnUrl`.

## Verifying a change

Unit tests cover templates and the form check, grants, request parsing, the save planner and CORS. The flow needs a running app (`verify` skill) with `STORAGE_BACKEND=filesystem`. **Check whether a dev server is already running first** (it picks up `.env` edits; don't stop one you didn't start).

1. Register an app through the `createApp` action with start URL `http://127.0.0.1:9999/#save={returnUrl}` and open URL `http://127.0.0.1:9999/#open={fileUrl}&save={returnUrl}`.
2. Start it with `appStartUrl` on `/apps`, then `GET` the `returnUrl` (`modes: ["new"]`).
3. POST `mode=new&title=…`, then `mode=new` again (409 + `returnUrl`), then `mode=replace` through the original URL.
4. Fire several concurrent first saves on a fresh launch and confirm one model.
5. Call `appLaunchUrl` on the model page, fetch the `fileUrl` with and without `Origin: http://127.0.0.1:9999`, and save back.
6. Remove `{returnUrl}` from the start URL and confirm start grants get 403 while file grants still work.
