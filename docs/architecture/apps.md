# Apps: start, open with & save back

*Read before touching the apps registry (Settings → Apps), the Apps page, the "Open in" app entries, the CORS grant on the tokened file route, or `/api/apps/return`. Update in the same PR that changes this behaviour. The operator- and app-author-facing contract is [`docs/integrations/apps.mdx`](../integrations/apps.mdx).*

An **app** is an external web tool an admin registers. Members either **start** it from the Apps page (design something, and the app's first save creates a model) or **open a model file** in it (and the app saves back onto that model). Printables launched "Apps" (Dec 2026) as a directory of links. This is the version that hands files over and takes them back, which is what a private catalog gets value from. It generalizes the old `scanruler-integration` branch: ScanRuler is now a first-party manifest (`src/lib/apps/first-party/`), and so is TrailPrint3D (a start link only).

## Why a URL and nothing else

The whole integration is URLs: the app gets `{fileUrl}` to fetch and/or `{returnUrl}` to POST to. We never load, bundle or run an app's code. That is deliberate:

- **Licences.** Many of the useful tools are AGPL/GPL (ScanRuler, TrailPrint3D, anything built on OpenSCAD). Linking out keeps them at arm's length from this MIT codebase, as the slicer container does for OrcaSlicer.
- **No plugin runtime.** It follows the out-of-process, API-first plugin direction: an app talks to the core through two narrow, versioned endpoints, with no database access and no session.
- **No CSP change.** Apps open in a new tab, so `frame-src` and `frame-ancestors` stay as they are. Embedding an app in an iframe panel would need a per-request CSP (the static `headers()` in `next.config.ts` can't read the apps table), so it is deferred.

## Layout

| Piece | Where | Pure? |
|---|---|---|
| Template rules, placeholders, the form check | `src/lib/apps/template.ts` | yes |
| First-party manifests (shipped, reviewed) and their loader | `src/lib/apps/first-party/` | yes |
| Save-back grant (sign/verify) | `src/lib/apps/return-grant.ts` | yes (key injected) |
| Save request parsing (`filename`, `mode`, `title`), contract version | `src/lib/apps/return-request.ts` | yes |
| What a save does (`planSave`, `requiredPermission`, `allowedModes`) | `src/lib/apps/save-plan.ts` | yes |
| Permission names, manual-app derivation, `launchCanSave` | `src/lib/apps/permissions.ts` | yes |
| Manifest format, coverage rules, approved set, update diff | `src/lib/apps/manifest.ts` | yes |
| Manifest fetch (candidates, redirects, size cap, digest) | `src/lib/apps/manifest-fetch.ts` | no |
| CORS matching | `src/lib/apps/cors.ts` | yes |
| Registry reads | `src/lib/apps/registry.ts` | no |
| Launch records (one model per launch) | `src/lib/apps/launches.ts` | no |
| Start action (Apps page) | `src/app/apps/actions.ts` | — |
| File launch action (file menu) | `src/app/models/app-actions.ts` | — |
| Save-back route | `src/app/api/apps/return/[grant]/route.ts` | — |
| The writes | `createModelFromFile`, `saveFileToModel` in `src/lib/model-mutations.ts` | — |
| Apps page | `src/app/apps/` | — |
| Admin UI (install/review in `manifest-install.tsx`) | `src/app/settings/apps/` | — |

## Registry

The `apps` table holds a name, a description, a **start URL** (`start_url_template`), an **open URL** (`url_template`), the derived `origin`, `extensions` (model extensions, only with an open URL), the approved `permissions`, the manifest columns for apps installed from one (below), and `enabled`. It is **admin-only**, because registering an app sends it the catalog's files (paid content) and, with `{returnUrl}`, lets it create and write models. The admin is the reviewer, the role Printables' staff play. There is no env flag: an instance with no apps has no save-back surface, and its Apps page only shows how to add one.

- **`checkAppConfig` is the single source of truth.** It runs in the settings form (live feedback) and the save action. The launch actions and the save-back route re-check the stored template (`checkStartTemplate` / `checkOpenTemplate` / `launchSavesBack`), so a template that a later rule would reject fails closed.
- **The two URLs differ in placeholders.** A start URL has no file or model, so `{returnUrl}` is its only placeholder; without it, the app is a plain link. An open URL must take `{fileUrl}`.
- **One origin per app.** Both URLs must share it, because it is the app's single CORS entry. Placeholders can't touch it: each template is expanded twice with different dummy values and the origins compared. The launch actions refuse an expanded URL on any other origin.
- **Expansion is a single pass with `encodeURIComponent`.** A model title containing `{returnUrl}` stays literal text.
- **Save-back needs both a URL and a permission.** A URL hands out `{returnUrl}` or doesn't, and the grant records which URL issued it (`kind`), so removing `{returnUrl}` from one URL voids exactly those grants. On top of that, each save needs its permission (see [Permissions](#permissions)). Disabling or deleting the app voids every grant, because the route re-checks the app on every request.

## Manifests

**First-party vs third-party.** First-party means developed alongside print-vault: for now only ScadDesigner. Apps by other maintainers (ScanRuler, TrailPrint3D) are third-party, however well known.
- **First-party** manifests in `src/lib/apps/first-party/` ship with print-vault and are reviewed in its pull requests. They install from the bundle with no fetch and carry no warning.
- **Third-party** manifests are fetched from wherever their publisher hosts them, and their review shows a risk warning.

Both go through the same `parseManifest`: there is no lighter path for either.

A shipped manifest has no address of its own, so its URLs are absolute (one public deployment) or relative (a self-hosted app). For a relative one, the admin enters their deployment's address at install. The address may be on the LAN, because only browsers open it. It is normalized (`normalizeAddress`) and becomes part of the stored id, `first-party:<id>@<address>`, so each deployment is its own install, and an update check re-reads the bundle at the same address. Parsing without an address uses a `.invalid` base, which is how `needsAddress` tells the two kinds apart. `scad-designer.json` is a copy of ScadDesigner's own `public/print-vault-app.json`, so change the two together. `first-party.test.ts` checks every shipped manifest. The old form presets became documented manual examples, because they are third-party.

An app's maintainer publishes `print-vault-app.json`, and the admin installs the app by pasting its address (Settings → Apps → Install an app). That is the main path; the form stays for apps without a manifest. The format and the author-facing rules are in [`docs/integrations/apps.mdx`](../integrations/apps.mdx#publishing-a-manifest); what matters for the code:

- **Where it is hosted decides how far it can be trusted.** URLs inside resolve against the manifest's own URL, so `./` works at any deployment. A manifest **on the app's own site** (`publishedBySite`) could only come from whoever runs it, which doubles as the ownership check Printables does with a `.well-known` file. One **hosted elsewhere** (a GitHub repo, as Jellyfin's plugin repositories are) uses absolute URLs to the app's site, and the review warns that anyone could have written it, so the admin is trusting its publisher. Both URLs still share one origin (the app's CORS entry), and an update that moves the app to another site is an escalation. Placeholders are swapped for letter-only markers while resolving, because URL parsing percent-encodes braces in a path. The resolved templates then go through the same `checkAppConfig` as the form, so the template rules live in one place.
- **Lookup** (`manifestCandidates`): a `.json` address is the manifest, under any name and on any host. Forge file pages are rewritten to their raw file (`rawFileUrl`):
  - GitHub `blob|raw` → `raw.githubusercontent.com`, because redirects to another site aren't followed;
  - GitLab, also self-hosted: `/-/blob/` → `/-/raw/`;
  - Gitea/Forgejo/Codeberg: `/src/branch|tag|commit/` → `/raw/…/`.

  A pasted `.json` that still answers with a web page gets "use the file's raw link". Otherwise the address is the app's: its folder first (so subpath deployments work), then `/.well-known/` at the origin root (RFC 8615 allows no other place). An HTML answer counts as "not here": sites answer unknown paths with their shell or sign-in page, often via a redirect.
- **Fetching** (`manifest-fetch.ts`) runs server-side from admin-only actions. Private and loopback addresses are allowed on purpose, because a self-hosted app on the LAN or localhost is the normal case; the BOM image proxy's private-IP block would rule that out. The fetch is bounded instead: 10 s timeout, 64 KB cap, and redirects followed only within the site (plus the http → https upgrade on the same host). It sends a generic User-Agent that names neither the instance nor the admin.
- **What gets stored is what was reviewed.** Preview returns the SHA-256 of the bytes, and install or update re-fetches and refuses on a different digest. The row keeps `manifest_url`, the raw approved `manifest`, its `manifest_digest`, and the templates, origin and types derived from it. A manifest app's URLs can't be edited through the form (`updateApp` skips rows with a `manifest_url`), and there is one install per manifest (partial unique index).
- **Admins name apps**, as Jellyfin names repositories. The name defaults to the manifest's. On update, a name the admin chose is kept, and one equal to the old manifest name follows the new one (`suggestedName`). No column records which, because comparing with the stored copy is enough.
- **Updates are pulled and reviewed, never applied silently.** Check for update re-fetches and `diffManifests` compares the result with the stored copy, parsed again against the stored URL. **Wider** changes (a newly required or newly offered permission, a new file type, a different site) need approval. **Other** changes are shown without a warning: wording, licence, URLs on the same site, and narrower access. Applying is the same digest-pinned write as install. The admin also re-chooses the optional permissions there.

## Permissions

`apps.permissions` is the set an admin approved, and every enforcement point reads it through `grantedPermissions` (which drops unknown names, and `read-catalog` while it isn't offered). A permission only counts because something checks it:

| Permission | Checked in |
|---|---|
| `open-files` | `listLaunchableApps` (the file menu), `appLaunchUrl` |
| `create-models` | `appStartUrl` (no `{returnUrl}` without it), the save-back route for `mode=new`, and for add/replace into the model the same launch created |
| `save-versions` | the save-back route for add/replace on a model that existed before the launch |

- `requiredPermission(plan, launch)` maps a planned save to its permission. The route refuses with 403 before reading the body, and `allowedModes` filters `GET`'s `modes` the same way, so a well-behaved app never offers a save it can't make. A launch that can't make its first save (`launchCanSave`) gets no grant: `{returnUrl}` expands to nothing, and on the Apps page such a start is a plain link.
- **Manifest apps:** required permissions plus the optional ones ticked (`approvedPermissions`; anything else the client sends is ignored). `parseManifest` refuses a manifest whose URLs and permissions disagree: `open` without required `open-files`, `{returnUrl}` without a permission that can use it, a declared permission nothing uses, or a required one this catalog doesn't offer.
- **Manual apps:** `derivePermissions` from the URLs, which is exactly what they could do before permissions existed. Migration 0035 backfills existing rows the same way.
- **Never grantable:** delete or trash, share links, anything owner-gated, user management. An app adds and leaves a history; it never destroys. `read-catalog` is reserved for a launch-scoped read token over the REST API's `models:read`/`files:read`, and only when an app needs it.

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
- **App repositories** (Jellyfin-style): a URL listing many third-party manifests, installable with one click. The first-party folder is the built-in equivalent today.
- **`read-catalog`**: reserved, see [Permissions](#permissions).
- **Embedded panels** (iframe + postMessage bridge): needs per-request CSP.
- **OAuth for apps.** The grant covers "save what I make". An app that wants to browse or search the catalog should use the REST API (`/api/v1`), whose OAuth clients are still on the roadmap.
- **More than one file per save.** Each POST is one file and one version; a model with several parts takes several saves through the chained `returnUrl`.

## Verifying a change

For manifest work, the isolated setup is the one to use: install from a manifest the app serves (ScadDesigner's `public/print-vault-app.json` under `vite`), decline an optional permission, confirm 403 and the narrowed `modes`, then change the served manifest and walk Check for update → digest mismatch → apply.


Unit tests cover templates and the form check, grants, request parsing, the save planner and CORS. The flow needs a running app (`verify` skill) with `STORAGE_BACKEND=filesystem`. **Check whether a dev server is already running first** (it picks up `.env` edits; don't stop one you didn't start).

1. Register an app through the `createApp` action with start URL `http://127.0.0.1:9999/#save={returnUrl}` and open URL `http://127.0.0.1:9999/#open={fileUrl}&save={returnUrl}`.
2. Start it with `appStartUrl` on `/apps`, then `GET` the `returnUrl` (`modes: ["new"]`).
3. POST `mode=new&title=…`, then `mode=new` again (409 + `returnUrl`), then `mode=replace` through the original URL.
4. Fire several concurrent first saves on a fresh launch and confirm one model.
5. Call `appLaunchUrl` on the model page, fetch the `fileUrl` with and without `Origin: http://127.0.0.1:9999`, and save back.
6. Remove `{returnUrl}` from the start URL and confirm start grants get 403 while file grants still work.
