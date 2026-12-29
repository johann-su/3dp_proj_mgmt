// App manifests: a JSON file an app's maintainer publishes on the app's own site, so an admin installs the app by pasting one URL instead of filling in templates. Pure (no I/O; the fetch is ./manifest-fetch.ts), so the format's rules are unit-tested. Format reference for app authors: docs/integrations/apps.mdx#publishing-a-manifest. Design: docs/architecture/apps.md#manifests.
//
// A manifest can live in two kinds of place, and the review tells the admin which:
// - **On the app's own site** (`publishedBySite`), with URLs relative to the file. Then only the site's owner could have published it, which is the ownership check Printables does with a .well-known file, and a self-hosted copy describes itself wherever it runs.
// - **Anywhere else**, like a Jellyfin repository manifest on GitHub, with absolute URLs to the app's site. Then the admin trusts whoever publishes the file, as with any plugin repository, and the review says so. Moving the app to another site later counts as widening access (diffManifests).

import { checkAppConfig } from "./template";
import {
  isAppPermission,
  isAvailablePermission,
  sortPermissions,
  type AppPermission,
} from "./permissions";
import { APPS_CONTRACT_VERSION } from "./return-request";

export const MANIFEST_VERSION = 1;
export const MANIFEST_FILENAME = "print-vault-app.json";
export const MAX_MANIFEST_BYTES = 64 * 1024;

export type ParsedManifest = {
  manifestUrl: string;
  // The app's site: where its URLs point, its single CORS origin. The same as the manifest's for one published by the app's site.
  origin: string;
  name: string;
  description: string;
  startUrlTemplate: string | null;
  urlTemplate: string | null;
  extensions: string[];
  // Needed to install. Optional ones the admin may decline; unavailable ones (not offered by this catalog yet) are listed and ignored.
  required: AppPermission[];
  optional: AppPermission[];
  unavailable: AppPermission[];
  license: string | null;
  source: string | null;
  homepage: string | null;
  // The manifest is served from the app's own site. False for one hosted elsewhere (GitHub, GitLab, a repository), which anyone could have written.
  publishedBySite: boolean;
  // Shipped with print-vault (./first-party/), reviewed by its maintainers. Everything fetched is third-party and gets the risk warning.
  firstParty: boolean;
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// A forge's file page is HTML; its raw twin is the file. Pasting either works, as raw links do in Jellyfin. The raw link for GitHub is on another host (and redirects to another site aren't followed), so it is rewritten here. GitLab (gitlab.com or self-hosted, `/-/blob/` → `/-/raw/`) and Gitea/Forgejo/Codeberg (`/src/branch|tag|commit/` → `/raw/…/`) keep the host.
export function rawFileUrl(url: URL): URL | null {
  if (url.hostname === "github.com") {
    const m = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
    return m ? new URL(`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`) : null;
  }
  if (url.pathname.includes("/-/blob/")) {
    return new URL(url.pathname.replace("/-/blob/", "/-/raw/"), url.origin);
  }
  const gitea = url.pathname.match(/^(\/[^/]+\/[^/]+)\/src\/(branch|tag|commit)\/(.+)$/);
  return gitea ? new URL(`${gitea[1]}/raw/${gitea[2]}/${gitea[3]}`, url.origin) : null;
}

// Where to look for a manifest, given what the admin pasted: a .json URL is the manifest itself, wherever it is hosted. Otherwise the address is the app's, and its directory comes first, so an app under a subpath works, then the site-wide .well-known location (RFC 8615 allows only the origin's root).
export function manifestCandidates(input: string): string[] | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  url.hash = "";
  url.search = "";
  if (url.pathname.toLowerCase().endsWith(".json")) return [(rawFileUrl(url) ?? url).href];
  const dir = url.pathname.endsWith("/") ? url : new URL("./", url);
  const candidates = [
    new URL(MANIFEST_FILENAME, dir).href,
    new URL(`/.well-known/${MANIFEST_FILENAME}`, url.origin).href,
  ];
  return [...new Set(candidates)];
}

// Resolves a template relative to the manifest's URL. Placeholders are swapped for letter-only markers first, because URL parsing would percent-encode braces in the path; they are swapped back after.
function resolveTemplate(raw: string, base: string): string | null {
  const marked = raw.replace(/\{([A-Za-z]+)\}/g, "PVPLACEHOLDER$1PVPLACEHOLDER");
  try {
    return new URL(marked, base).href.replace(/PVPLACEHOLDER([A-Za-z]+)PVPLACEHOLDER/g, "{$1}");
  } catch {
    return null;
  }
}

function permissionList(raw: unknown, field: string): Result<AppPermission[]> {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return fail(`"${field}" must be a list`);
  const out: AppPermission[] = [];
  for (const name of raw) {
    if (!isAppPermission(name)) return fail(`Unknown permission "${String(name)}" in "${field}"`);
    out.push(name);
  }
  return { ok: true, value: sortPermissions(out) };
}

function optionalUrl(raw: unknown, field: string): Result<string | null> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string") return fail(`"${field}" must be a URL`);
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return fail(`"${field}" must be an http(s) URL`);
    return { ok: true, value: url.href };
  } catch {
    return fail(`"${field}" must be a URL`);
  }
}

// Parses and checks a manifest fetched from `manifestUrl`. Fields it doesn't know are ignored, so manifests can grow within version 1.
export function parseManifest(text: string, manifestUrl: string): Result<ParsedManifest> {
  let base: URL;
  try {
    base = new URL(manifestUrl);
  } catch {
    return fail("The manifest URL isn't valid");
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("The manifest isn't valid JSON");
  }
  if (!isRecord(data)) return fail("The manifest must be a JSON object");
  if (data.manifestVersion !== MANIFEST_VERSION) {
    return fail(
      `This catalog reads manifest version ${MANIFEST_VERSION}; the file says ${JSON.stringify(data.manifestVersion ?? null)}`,
    );
  }
  if (typeof data.name !== "string") return fail('The manifest needs a "name"');
  if (data.description !== undefined && typeof data.description !== "string") {
    return fail('"description" must be text');
  }

  const required = permissionList(data.permissions, "permissions");
  if (!required.ok) return required;
  const optional = permissionList(data.optionalPermissions, "optionalPermissions");
  if (!optional.ok) return optional;
  const overlap = required.value.find((p) => optional.value.includes(p));
  if (overlap) return fail(`"${overlap}" can't be both required and optional`);
  const missingFeature = required.value.find((p) => !isAvailablePermission(p));
  if (missingFeature) {
    return fail(`The app requires "${missingFeature}", which this catalog doesn't offer yet`);
  }

  const start = isRecord(data.start) ? data.start : data.start === undefined ? null : undefined;
  const open = isRecord(data.open) ? data.open : data.open === undefined ? null : undefined;
  if (start === undefined) return fail('"start" must be an object with a "url"');
  if (open === undefined) return fail('"open" must be an object with a "url" and "extensions"');
  if (start && typeof start.url !== "string") return fail('"start.url" must be text');
  if (open && typeof open.url !== "string") return fail('"open.url" must be text');
  if (open && (!Array.isArray(open.extensions) || !open.extensions.every((e) => typeof e === "string"))) {
    return fail('"open.extensions" must be a list of file types, e.g. [".3mf"]');
  }

  const startUrl = start ? resolveTemplate(start.url as string, base.href) : null;
  const openUrl = open ? resolveTemplate(open.url as string, base.href) : null;
  if ((start && !startUrl) || (open && !openUrl)) return fail("A URL in the manifest isn't valid");

  // The same checks the settings form runs: placeholders, schemes, one origin.
  const config = checkAppConfig({
    name: data.name,
    description: typeof data.description === "string" ? data.description : "",
    startUrl: startUrl ?? "",
    openUrl: openUrl ?? "",
    extensions: open ? (open.extensions as string[]).join(", ") : "",
  });
  if (!config.ok) return config;

  // The URLs and the permissions must agree, so what the admin approves is what the app does.
  const declared = new Set([...required.value, ...optional.value]);
  const startSaves = !!config.config.startUrlTemplate?.includes("{returnUrl}");
  const openSaves = !!config.config.urlTemplate?.includes("{returnUrl}");
  if (config.config.urlTemplate && !required.value.includes("open-files")) {
    return fail('An app with an "open" URL must require "open-files"');
  }
  if (!config.config.urlTemplate && declared.has("open-files")) {
    return fail('"open-files" is declared, but the manifest has no "open" URL');
  }
  if (startSaves && !declared.has("create-models")) {
    return fail('The start URL hands out {returnUrl}, so the manifest must ask for "create-models"');
  }
  if (openSaves && !declared.has("save-versions") && !declared.has("create-models")) {
    return fail('The open URL hands out {returnUrl}, so the manifest must ask for "save-versions" or "create-models"');
  }
  if (declared.has("create-models") && !startSaves && !openSaves) {
    return fail('"create-models" is declared, but no URL hands out {returnUrl}');
  }
  if (declared.has("save-versions") && !openSaves) {
    return fail('"save-versions" is declared, but the open URL hands out no {returnUrl}');
  }
  if ((startSaves || openSaves) && data.contract !== APPS_CONTRACT_VERSION) {
    return fail(
      `The app saves back, so it must name the save-back version it speaks ("contract": ${APPS_CONTRACT_VERSION}); the file says ${JSON.stringify(data.contract ?? null)}`,
    );
  }

  const source = optionalUrl(data.source, "source");
  if (!source.ok) return source;
  const homepage = optionalUrl(data.homepage, "homepage");
  if (!homepage.ok) return homepage;
  const license =
    typeof data.license === "string" && data.license.trim() ? data.license.trim().slice(0, 60) : null;

  return {
    ok: true,
    value: {
      manifestUrl: base.href,
      origin: config.config.origin,
      name: config.config.name,
      description: config.config.description,
      startUrlTemplate: config.config.startUrlTemplate,
      urlTemplate: config.config.urlTemplate,
      extensions: config.config.extensions,
      required: required.value,
      optional: optional.value.filter(isAvailablePermission),
      unavailable: optional.value.filter((p) => !isAvailablePermission(p)),
      license,
      source: source.value,
      homepage: homepage.value,
      publishedBySite: config.config.origin === base.origin,
      firstParty: false,
    },
  };
}

// The permissions to store: everything required, plus the optional ones the admin ticked (anything else they send is ignored).
export function approvedPermissions(manifest: ParsedManifest, chosenOptional: readonly string[]): AppPermission[] {
  return sortPermissions([
    ...manifest.required,
    ...manifest.optional.filter((p) => chosenOptional.includes(p)),
  ]);
}

export type ManifestDiff = {
  // Need the admin's approval: more permissions, more file types.
  wider: string[];
  // Shown, harmless: wording, URLs on the same site, narrower access.
  other: string[];
};

// What an update would change, compared with what was approved. Anything that widens access is an escalation, and that includes moving the app to another site: files and the save link would go somewhere new. URL changes on the same site are shown, not flagged.
export function diffManifests(
  approved: ParsedManifest,
  approvedPermissions: readonly AppPermission[],
  next: ParsedManifest,
): ManifestDiff {
  const wider: string[] = [];
  const other: string[] = [];
  for (const p of next.required) {
    if (!approvedPermissions.includes(p)) wider.push(`Now requires "${p}"`);
  }
  for (const p of next.optional) {
    if (!approved.optional.includes(p) && !approved.required.includes(p)) wider.push(`Newly asks for "${p}" (optional)`);
  }
  for (const p of approvedPermissions) {
    if (!next.required.includes(p) && !next.optional.includes(p)) other.push(`No longer uses "${p}"`);
  }
  if (next.origin !== approved.origin) wider.push(`Moves from ${approved.origin} to ${next.origin}`);
  const newTypes = next.extensions.filter((e) => !approved.extensions.includes(e));
  if (newTypes.length) wider.push(`Also opens ${newTypes.join(", ")} files`);
  const goneTypes = approved.extensions.filter((e) => !next.extensions.includes(e));
  if (goneTypes.length) other.push(`No longer opens ${goneTypes.join(", ")} files`);
  if (approved.name !== next.name) other.push(`Renamed to “${next.name}”`);
  if (approved.description !== next.description) other.push("Description changed");
  if (approved.startUrlTemplate !== next.startUrlTemplate) other.push("Start URL changed");
  if (approved.urlTemplate !== next.urlTemplate) other.push("Open-a-file URL changed");
  if (approved.license !== next.license) other.push(`License: ${next.license ?? "none stated"}`);
  if (approved.source !== next.source) other.push("Source link changed");
  return { wider, other };
}
