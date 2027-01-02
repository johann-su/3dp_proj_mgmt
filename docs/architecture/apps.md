# Apps: start, open with & save back

*Read before touching the apps registry (Settings → Apps), the Apps page, the "Open in" app entries, the CORS grant on the tokened file route, or `/api/apps/return`. Update in the same PR that changes this behaviour. The operator- and app-author-facing contract is [`docs/integrations/apps.mdx`](../integrations/apps.mdx).*

An **app** is an external web tool an admin registers. Members either **start** it from the Apps page (design something, and the app's first save creates a model) or **open a model file** in it (and the app saves back onto that model). Printables launched "Apps" (Dec 2026) as a directory of links. This is the version that hands files over and takes them back, which is what a private catalog gets value from. It generalizes the old `scanruler-integration` branch. ScanRuler and TrailPrint3D are third-party. Their authors publish no manifest, so ours live in a separate repository, [johann-su/3dp-manifests](https://github.com/johann-su/3dp-manifests), with a script that checks them against `parseManifest`. That script imports `src/lib/apps/manifest.ts` by path from a print-vault checkout, so moving that file or renaming `parseManifest` or `MANIFEST_FILENAME` breaks it: update `scripts/check.mjs` there too. They install from there as third-party manifests, or by hand. That repo is a plain list of files, not a verified list: putting an app on `VERIFIED_APPS` stays a decision made in this repo.

## Why a URL and nothing else

The whole integration is URLs: the app gets `{fileUrl}` to fetch and/or `{returnUrl}` to POST to. We never load, bundle or run an app's code. That is deliberate:

- **Licences.** Many of the useful tools are AGPL/GPL (ScanRuler, TrailPrint3D, anything built on OpenSCAD). Linking out keeps them at arm's length from this MIT codebase, as the slicer container does for OrcaSlicer.
- **No plugin runtime.** It follows the out-of-process, API-first plugin direction: an app talks to the core through two narrow, versioned endpoints, with no database access and no session.
- **No CSP change.** Apps open in a new tab, so `frame-src` and `frame-ancestors` stay as they are. Embedding an app in an iframe panel would need a per-request CSP (the static `headers()` in `next.config.ts` can't read the apps table), so it is deferred.

## Layout

| Piece | Where | Pure? |
|---|---|---|
| Template rules, placeholders, the form check | `src/lib/apps/template.ts` | yes |
| Verified apps: the list, refs, parsing at an address | `src/lib/apps/verified/index.ts` | yes |
| Verified apps: reading their repositories, the pages' cache | `src/lib/apps/verified/load.ts` | yes (stubbed `fetch`) |
| Save-back grant (sign/verify) | `src/lib/apps/return-grant.ts` | yes (key injected) |
| Save request parsing (`filename`, `mode`, `title`), contract version | `src/lib/apps/return-request.ts` | yes |
| What a save does (`planSave`, `requiredPermission`, `allowedModes`) | `src/lib/apps/save-plan.ts` | yes |
| Permission names, manual-app derivation, `launchCanSave` | `src/lib/apps/permissions.ts` | yes |
| Manifest format, coverage rules, approved set, update diff (`manifestChanges`) | `src/lib/apps/manifest.ts` | yes |
| Manifest fetch (candidates, redirects, size cap, digest) | `src/lib/apps/manifest-fetch.ts` | no |
| CORS matching | `src/lib/apps/cors.ts` | yes |
| Registry reads | `src/lib/apps/registry.ts` | no |
| Launch records (one model per launch), the models each app saved to (`recordAppSave`) | `src/lib/apps/launches.ts` | no |
| Start action (Apps page) | `src/app/apps/actions.ts` | — |
| File launch action (file menu) | `src/app/models/app-actions.ts` | — |
| Save-back route | `src/app/api/apps/return/[grant]/route.ts` | — |
| The writes | `createModelFromFile`, `saveFileToModel` in `src/lib/model-mutations.ts` | — |
| Apps page, an app's page (`[id]/`) | `src/app/apps/` | — |
| Which file an app reopens | `src/lib/apps/reopen.ts` | yes |
| Admin UI: overview tiles, Add app dialog, review (`manifest-install.tsx`), manual form, the app's page (`[id]/`) | `src/app/settings/apps/` | — |
| Icon rules (page icons, data URLs, SVG safety) | `src/lib/apps/icon.ts` | yes |
| Icon fetch and rasterize; the shared bounded fetch | `src/lib/apps/icon-fetch.ts`, `bounded-fetch.ts` | no |
| Local-network and online checks, their cache | `src/lib/apps/reachability.ts` | yes (stubbed `fetch`) |
| Members' "Local network" note; admins' status and address | `src/app/apps/app-network.tsx`, `src/app/settings/apps/app-status.tsx` | — |

## Registry

The `apps` table holds a name, a description, a **start URL** (`start_url_template`), an **open URL** (`url_template`), the derived `origin`, `extensions` (model extensions, only with an open URL), the approved `permissions`, the manifest columns for apps installed from one (below), and `enabled`. It is **admin-only**, because registering an app sends it the catalog's files (paid content) and, with `{returnUrl}`, lets it create and write models. The admin is the reviewer, the role Printables' staff play. There is no env flag: an instance with no apps has no save-back surface, and its Apps page only shows how to add one.

- **`checkAppConfig` is the single source of truth.** It runs in the settings form (live feedback) and the save action. The launch actions and the save-back route re-check the stored template (`checkStartTemplate` / `checkOpenTemplate` / `launchSavesBack`), so a template that a later rule would reject fails closed.
- **The two URLs differ in placeholders.** A start URL has no file or model, so `{returnUrl}` is its only placeholder; without it, the app is a plain link. An open URL must take `{fileUrl}`.
- **One origin per app.** Both URLs must share it, because it is the app's single CORS entry. Placeholders can't touch it: each template is expanded twice with different dummy values and the origins compared. The launch actions refuse an expanded URL on any other origin.
- **Expansion is a single pass with `encodeURIComponent`.** A model title containing `{returnUrl}` stays literal text.
- **Save-back needs both a URL and a permission.** A URL hands out `{returnUrl}` or doesn't, and the grant records which URL issued it (`kind`), so removing `{returnUrl}` from one URL voids exactly those grants. On top of that, each save needs its permission (see [Permissions](#permissions)). Disabling or deleting the app voids every grant, because the route re-checks the app on every request.

## Manifests

**Verified vs third-party.**
- **Verified** apps are listed in `src/lib/apps/verified/index.ts`, for now only ScadDesigner. The list is the trust decision: changing it takes commit access, so adding or removing one is a pull request here. An entry names only where the app's manifest lives in its own repository. The app develops that file like any other app's, and print-vault reads it at install and update, so no copy lives here. Verified apps carry no warning.
- **Third-party** manifests are fetched from wherever their publisher hosts them, and their review shows a risk warning.

Both go through the same `parseManifest`: there is no lighter path for either.

A repository isn't where the app runs, so a verified manifest is parsed at an **address**, not at the file's URL. For a self-hosted app that is the admin's deployment, entered at install. It may be on the LAN, because only browsers open it. For a hosted one it is the entry's `address`. Relative URLs then resolve exactly as if that deployment served the file. Every URL must stay on the address's site (`parseVerified`), so a change in the app's repository can't send files elsewhere under the badge. The address is normalized (`normalizeAddress`) and is part of the stored id, `verified:<id>@<address>`. So each deployment is its own install, and the approved copy reads back without the list. An app dropped from the list keeps working, reads back unverified, and can't be updated through the list. Migration 0037 renamed the earlier `first-party:` ids, from when manifests shipped bundled. The old form presets became documented manual examples, because they are third-party.

An app's maintainer publishes `print-vault-app.json`, and the admin installs the app by pasting its address (Settings → Apps → Install an app). That is the main path; the form stays for apps without a manifest. The format and the author-facing rules are in [`docs/integrations/apps.mdx`](../integrations/apps.mdx#publishing-a-manifest); what matters for the code:

- **Where it is hosted decides how far it can be trusted.** URLs inside resolve against the manifest's own URL, so `./` works at any deployment. A manifest **on the app's own site** (`publishedBySite`) could only come from whoever runs it, which doubles as the ownership check Printables does with a `.well-known` file. One **hosted elsewhere** (a GitHub repo, as Jellyfin's plugin repositories are) uses absolute URLs to the app's site, and the review warns that anyone could have written it, so the admin is trusting its publisher. Both URLs still share one origin (the app's CORS entry), and an update that moves the app to another site is an escalation. Placeholders are swapped for letter-only markers while resolving, because URL parsing percent-encodes braces in a path. The resolved templates then go through the same `checkAppConfig` as the form, so the template rules live in one place.
- **Lookup** (`manifestCandidates`): a `.json` address is the manifest, under any name and on any host. Forge file pages are rewritten to their raw file (`rawFileUrl`):
  - GitHub `blob|raw` → `raw.githubusercontent.com`, because redirects to another site aren't followed;
  - GitLab, also self-hosted: `/-/blob/` → `/-/raw/`;
  - Gitea/Forgejo/Codeberg: `/src/branch|tag|commit/` → `/raw/…/`.

  A pasted `.json` that still answers with a web page gets "use the file's raw link". Otherwise the address is the app's: its folder first (so subpath deployments work), then `/.well-known/` at the origin root (RFC 8615 allows no other place). An HTML answer counts as "not here": sites answer unknown paths with their shell or sign-in page, often via a redirect.
- **Fetching** (`manifest-fetch.ts`) runs server-side from admin-only actions. Private and loopback addresses are allowed on purpose, because a self-hosted app on the LAN or localhost is the normal case; the BOM image proxy's private-IP block would rule that out. The fetch is bounded instead: 10 s timeout, 64 KB cap, and redirects followed only within the site (plus the http → https upgrade on the same host). It sends a generic User-Agent that names neither the instance nor the admin.
- **What gets stored is what was reviewed.** Preview returns the SHA-256 of the bytes, and install or update re-fetches and refuses on a different digest. The row keeps `manifest_url`, the raw approved `manifest`, its `manifest_digest`, and the templates, origin and types derived from it. A manifest app's URLs can't be edited through the form (`updateApp` skips rows with a `manifest_url`), and there is one install per manifest (partial unique index).
- **Admins name apps**, as Jellyfin names repositories. The name defaults to the manifest's. On update, a name the admin chose is kept, and one equal to the old manifest name follows the new one (`applyAppUpdate` decides; the update dialog doesn't ask). No column records which, because comparing with the stored copy is enough. The name and the optional permissions change through Edit (`updateAppSettings`), which never touches the approved manifest, so it needs no fetch or digest.
- **Updates are pulled and reviewed, never applied silently.** Check for update re-fetches and `manifestChanges` compares the result with the stored copy, parsed again against the stored URL. It returns structured changes with old and new values, so the dialog can show them as rows (`[id]/update-review.tsx`); `diffManifests` is the same list as one line each. Changes marked `widens` (a newly required or newly offered permission, a new file type, a different site) need approval, and a newly offered optional one is granted only when ticked. The rest are shown without a warning: wording, licence, links, URLs on the same site, and narrower access. Applying is the same digest-pinned write as install. For a verified app the pages say **Update available** when its repository's file has a different digest (`verifiedUpdate`). They read it through a short in-process cache in `load.ts`: 30 minutes, or 5 after a failure, with a 4 s timeout. So a page view doesn't hit the forge, and an outage costs one timeout now and then. Installs and updates always fetch fresh. A third-party app can only find out through Check for update, because its host may be unreachable from the server.

## Help links

A manifest's optional `version` is display only: the facts table, the update dialog's description ("From version 0.1.0 to 0.2.0.", so the version isn't repeated as a row), and **Update to 0.2.0** on a verified app's page, read from its repository (`verifiedUpdate`). It is never compared: an update is a different digest, so a manifest edited without a version bump still shows up. For a self-hosted verified app it is the version on the branch the entry follows, which can differ from what the admin actually deployed.

A manifest's optional `docs` and `deploy` links are resolved like its URLs (relative works for a self-hosted copy; placeholders are refused). The app's page lists them in its facts table (**Docs**, **Deploying**). The Verified tab shows `deploy ?? docs` next to a self-hosted app, because installing it only connects a deployment that has to exist already. The browser can't check that the entered address is up: the CSP's `connect-src 'self'` forbids it. The server's online check (see [Where an app can be reached from](#where-an-app-can-be-reached-from)) isn't proof either, since a LAN app need not be reachable from it. So the help link is the guard, and the install doesn't refuse an address the server can't reach.

## Icons

`apps.icon` is a small WebP data URL (256 px), and `AppIcon` (`src/components/app-icon.tsx`) shows it, or a tinted letter tile. Only `data:image/` values are ever rendered, so a stored value can't make a browser contact another site.
- **Why server-side:** loading the app's own favicon in members' browsers would need its origin in the CSP `img-src`, and would tell the app's host who browses the catalog.
- **When it's fetched:** `fetchAppIcon` (`icon-fetch.ts`) runs from the admin actions (install, update, manual add/edit, Refresh icon). It is best effort: a failure keeps the previous icon, and an install never fails over its icon.
- **Sources, best first** (pure rules in `icon.ts`): the manifest's `icon` (URL, or a data URL, which works when the server can't reach a LAN app; ScadDesigner ships its SVG that way); then the icons the app's start page declares (`findIconLinks`: SVG first, then the largest raster, `apple-touch-icon` counted as 180 px, ICO skipped because sharp can't read it).
- **Fetch limits:** downloads go through `bounded-fetch.ts`, shared with manifests: 5 s timeout, 512 KB cap, same-site redirects only.
- **SVG safety:** sharp renders SVGs on the server, so `svgIsSelfContained` refuses any SVG that references something outside itself (an `href` other than `#…` or `data:image/…`, `url(…)`, `@import`, scripts, `foreignObject`). A file:// or remote reference can't be pulled into the raster.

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

`/apps` (members only) lists every enabled app as a card: its icon (the stored data URL, see Icons), the description, the file types it opens, and an **Open** button when it has a start URL. What it may do is left to its page, since it is mostly the admin's concern.

`/apps/[id]` is that app's page for members (enabled apps only): **Open**, the models it saved to, and a short note on how it works with the catalog. The models come from `app_models`: one row per app and model, written by every successful save-back (`recordAppSave`), so a model the app created and one it was opened on and saved back to (a file added or replaced) are both listed. Those it didn't create carry an **Edited** badge. They are joined to live models, most recent save first, at most 100. **Open in** on each reopens it through `appLaunchUrl`, the download menu's action, on the file chosen by `fileToReopen`: the model file the app saved there last (`app_models.file_id`), else the model's first file the app opens. Models a member only opened in the app, without saving, aren't listed, because nothing records them. Saves onto existing models from before migration 0038 weren't recorded either (a version's reason says `app`, not which one), so those models appear with the app's next save to them. The card shows the count ("3 models saved from it") as its link to the page.

`app_models` is separate from `app_launches` on purpose: a launch row with a `model_id` means "this launch created that model", which `planSave` reads to refuse a second `mode=new` and `requiredPermission` reads to pick `create-models` over `save-versions`. Recording edits there would turn a later save onto someone else's model into a `create-models` save. Writing `app_models` happens after the save commits and is best effort: a failure is reported, not answered, because an error would make the app retry a save that already happened.

- A start URL **without** `{returnUrl}` is a plain `target=_blank` link, rendered into the page because it carries no secret. After the click, the card points to New model for adding what the member exported.
- A start URL **with** `{returnUrl}` is minted on click by `appStartUrl`: the tab opens synchronously (popup blocker), the opener is cut, then it is pointed at the app. The grant names no model.

The sidebar's **Apps** item (Browse, after Search) shows for every signed-in member, even with no apps, so the feature can be found. The empty page explains what apps are and who can add one, in three versions: an admin gets an "Add an app" button, a member is told to ask an admin, and on an instance with **no admin at all** the page names `INITIAL_ADMIN_EMAIL` with the viewer's email. That last case matters because Settings → Apps is admin-only, so without the hint nobody could find out why it's missing.

### Where an app can be reached from

A self-hosted app often lives on a homelab LAN (scad.home.jhns.me → 192.168.x.x), and members away from home can open it only over a VPN. `reachability.ts` gives two answers, both from the server, for different readers:

- **Members: Local network.** `appNetwork` resolves the app's host with the server's resolver, and `networkOf` calls it local when *every* address is private (`isPrivateOrReservedIp` from `net-guard.ts`: RFC 1918, Tailscale's CGNAT range, loopback, link-local, IPv6 unique-local). One public address makes it public. The cards and the app's page show a **Local network** note with a VPN hint; public apps show nothing, and so does a host that doesn't resolve on the server. Split-horizon DNS is read from the inside, so a host with a private internal record counts as local. The lookup has a 2 s timeout and is cached per host: 10 minutes, or 1 after a failure.
- **Admins: Online.** `appReachability` GETs the page Open goes to: the start URL, else the open URL, with placeholders emptied and the query and fragment dropped (`reachabilityTarget`), so no launch parameters are sent. It sends no cookies and the generic User-Agent, and it doesn't follow redirects. Any status below 500 is online, a 3xx to a sign-in page or a 404 included. A 5xx is offline: a proxy whose app is down, or a broken app. A TLS error over the **certificate** counts as online, because the host answered; self-hosted apps behind an internal CA are trusted by members' browsers but not by Node. Refused, unresolvable, unreachable or dropped connections and the **4 s** timeout are offline, each with a reason. It is shown only in Settings → Apps: the server usually sits inside the app's network, so "online" says nothing about a member's browser. It is a signal that a deployment broke. Tiles mention it only when offline. The app's settings page checks `fresh` on every view, because that is where an admin reloads after a fix, and the overview's cached copy is replaced by the result. Otherwise results are cached per URL for 5 minutes while online and 1 minute while offline.
- **Why not the browser.** It would be the only check from the member's side of the network, but `connect-src 'self'` blocks it. Every member's browser would also contact the app's host on each view, which the icons avoid. And Chrome's Local Network Access asks permission before a public page may reach a private address. Revisit this only together with a per-request CSP.
- **Never in the way.** The pages pass the promises without awaiting them, and the client components `use` them inside a `Suspense`. A dead app therefore costs at most a timeout in its own line, never the page. Open is never disabled by either answer.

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
- The body is raw bytes. The filename has its path stripped and control characters removed, and its extension decides the kind. An `.stl` is a model file: `stageBody` stages it through `stageIncoming`, which converts it to a `.3mf` (see [`files.md`](./files.md#uploads)) under `MAX_STL_BYTES`. That is why the 201's `file.filename` is the staged name, not the requested one, and why `GET` reports `maxStlBytes`. The content type comes from the extension, never the request. Per-kind caps are `MAX_FILE_BYTES` (shared with platform import), checked against `Content-Length` and again on the stream. Staged bytes are deleted on any refusal after staging.
- Duplicates are auto-confirmed (flagged for moderators), since nobody is there to answer the prompt.
- **Every response carries `"version": 1`** (`APPS_CONTRACT_VERSION`), errors included. Within 1, changes are additive only; a breaking change becomes 2, served next to 1 for a while.
- CORS is the grant's own app origin. When the grant itself is bad, any enabled app origin may read the refusal, so the app can say "expired". The raw-body POST is preflighted; `OPTIONS` answers with methods, headers and max-age only when the origin is granted.

## Deliberately not done (yet)

- **Share pages.** Offering apps there would hand a third-party host a credential for the whole shared model or collection. If wanted, mint a short file token from the share link in a public server action instead.
- **App repositories** (Jellyfin-style): a URL listing many third-party manifests, installable with one click. The verified list is the built-in equivalent today; a remote list would move the trust decision out of this repository.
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
