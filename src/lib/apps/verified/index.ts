// Verified apps: the apps this project's maintainers vouch for, listed below. The list is the trust decision, and changing it takes commit access here, so adding or removing an app is a pull request. Each entry says only where the app's manifest lives, in the app's own repository. The app keeps developing that manifest like any other app's (src/lib/apps/manifest.ts), and Print Vault reads it from there at install and update, so a release of the app reaches catalogs without a Print Vault release. Admins install them from Settings → Apps → Verified, without the third-party warning; anything else is third-party, however well known. See docs/integrations/apps.mdx#verified-apps.
//
// A repository is not where the app runs, so its manifest's relative URLs resolve against an **address** instead of the file's own URL, the same one a deployment serving the file would use:
// - a **self-hosted** app (no `address` below) is run by each admin, who enters where at install. Each deployment is its own install;
// - a **hosted** app has one public deployment, listed here as `address`.
// Either way every URL the manifest declares must stay on that address's site. Otherwise a change in the app's repository could send members' files somewhere else under the Verified badge.
//
// The stored id is `verified:<id>@<address>` (apps.manifest_url), so a stored copy reads back without the list. An app removed from the list keeps working, shown as unverified, and can't be updated through it any more.

import { parseManifest, type ParsedManifest } from "../manifest";

export type VerifiedApp = {
  id: string;
  // Shown in the Verified tab when its manifest can't be read right now.
  name: string;
  // The manifest file in the app's repository: a forge file link (rewritten to its raw form, see manifestCandidates) or a raw URL. Point it at the branch or tag catalogs should follow.
  manifest: string;
  // A hosted app's one deployment. Absent: self-hosted, and the admin enters where it runs.
  address?: string;
};

export const VERIFIED_APPS: readonly VerifiedApp[] = [
  {
    id: "scad-designer",
    name: "ScadDesigner",
    manifest: "https://github.com/johann-su/ScadDesigner/blob/main/public/print-vault-app.json",
  },
];

export const VERIFIED_SCHEME = "verified:";

export function verifiedApp(id: string): VerifiedApp | undefined {
  return VERIFIED_APPS.find((app) => app.id === id);
}

export function isVerifiedRef(ref: string | null | undefined): ref is string {
  return typeof ref === "string" && ref.startsWith(VERIFIED_SCHEME);
}

export function verifiedRef(id: string, address: string | null): string {
  return `${VERIFIED_SCHEME}${id}${address ? `@${address}` : ""}`;
}

function splitRef(ref: string): { id: string; address: string | null } {
  const rest = ref.slice(VERIFIED_SCHEME.length);
  const at = rest.indexOf("@");
  return at === -1 ? { id: rest, address: null } : { id: rest.slice(0, at), address: rest.slice(at + 1) };
}

// The address an app runs at, as a base for its relative URLs: http(s), no credentials, query or fragment, and ending in "/" so "./" means the app's folder.
export function normalizeAddress(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

export type VerifiedTarget = { app: VerifiedApp; address: string; ref: string };

// What an install or update of `verified:<id>[@<address>]` points at: a listed app, at the address the admin entered (self-hosted) or the listed one (hosted), with the canonical id to store.
export function verifiedTarget(ref: string): VerifiedTarget | { error: string } {
  const { id, address } = splitRef(ref);
  const app = verifiedApp(id);
  if (!app) return { error: "That app isn't on this Print Vault's list of verified apps" };
  if (app.address) {
    if (address && normalizeAddress(address) !== normalizeAddress(app.address)) {
      return { error: `${app.name} runs at a fixed address` };
    }
    const fixed = normalizeAddress(app.address)!;
    return { app, address: fixed, ref: verifiedRef(id, fixed) };
  }
  const entered = address ? normalizeAddress(address) : null;
  if (!entered) return { error: "Enter the address you run this app at, starting with https:// or http://" };
  return { app, address: entered, ref: verifiedRef(id, entered) };
}

// Parses a verified app's manifest at its address, checked exactly like a fetched one, plus the rule that its URLs stay on the address's site.
function parseAt(text: string, id: string, address: string, verified: boolean): ParsedManifest | { error: string } {
  const parsed = parseManifest(text, address);
  if (!parsed.ok) return { error: `The manifest for ${id} is invalid: ${parsed.error}` };
  const site = new URL(address).origin;
  if (parsed.value.origin !== site) {
    return { error: `The manifest for ${id} points at ${parsed.value.origin}, not at ${site}, so it can't be installed as verified` };
  }
  return { ...parsed.value, manifestUrl: verifiedRef(id, address), verified, publishedBySite: false };
}

export function parseVerified(text: string, target: VerifiedTarget): ParsedManifest | { error: string } {
  return parseAt(text, target.app.id, target.address, true);
}

// An installed app's approved copy, read back for comparison and display. Works for both kinds: a verified one at the address in its stored id (unverified once its entry is gone from the list), a fetched one against the address it was read from.
export function parseStoredManifest(
  raw: Record<string, unknown> | null,
  manifestUrl: string | null,
): ParsedManifest | null {
  if (!raw || !manifestUrl) return null;
  const text = JSON.stringify(raw);
  if (isVerifiedRef(manifestUrl)) {
    const { id, address } = splitRef(manifestUrl);
    const normalized = address ? normalizeAddress(address) : null;
    if (!normalized) return null;
    const target = verifiedTarget(manifestUrl);
    const parsed = parseAt(text, id, normalized, !("error" in target) && target.ref === manifestUrl);
    return "error" in parsed ? null : parsed;
  }
  const parsed = parseManifest(text, manifestUrl);
  return parsed.ok ? parsed.value : null;
}
