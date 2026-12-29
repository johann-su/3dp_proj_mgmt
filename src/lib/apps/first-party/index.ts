// First-party app manifests: apps developed alongside print-vault, whose manifests ship with it and are reviewed in its pull requests. Admins install them from Settings → Apps → Included with Print Vault without the third-party warning. Apps by other maintainers are third-party even when well known: they install from the manifest their publisher hosts, or by hand. Both kinds use the same format and the same validation (parseManifest). Adding one is a pull request: drop a `<id>.json` here, list it below, and `first-party.test.ts` checks that it validates. See docs/integrations/apps.mdx#apps-included-with-print-vault.
//
// A shipped manifest has no address of its own, so its URLs are one of:
// - **absolute**, pointing at the app's one public deployment;
// - **relative**, for an app people host themselves (ScadDesigner). The admin then says where they run it, and the reviewed manifest is placed at that address. The address becomes part of the stored id (`first-party:<id>@<address>`), so the same app can be installed once per deployment, and an update check re-reads the bundle at the same address.
//
// scad-designer.json is a copy of ScadDesigner's own public/print-vault-app.json. Change them together.

import { createHash } from "node:crypto";
import { parseManifest, type ParsedManifest } from "../manifest";
import scadDesigner from "./scad-designer.json";

const MANIFESTS: Record<string, unknown> = { "scad-designer": scadDesigner };

export const FIRST_PARTY_SCHEME = "first-party:";

// The base a relative URL resolves against when no address is given; .invalid can never be a real site, which is how a manifest with relative URLs is told apart.
const PLACEHOLDER_BASE = "https://first-party.print-vault.invalid/";

export function firstPartyIds(): string[] {
  return Object.keys(MANIFESTS).sort();
}

export function isFirstPartyUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && url.startsWith(FIRST_PARTY_SCHEME);
}

// The address an admin entered for a self-hosted app, as a base for its relative URLs: http(s), no credentials, query or fragment, and ending in "/" so "./" means the app's folder.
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

function splitRef(ref: string): { id: string; address: string | null } {
  const rest = isFirstPartyUrl(ref) ? ref.slice(FIRST_PARTY_SCHEME.length) : ref;
  const at = rest.indexOf("@");
  return at === -1 ? { id: rest, address: null } : { id: rest.slice(0, at), address: rest.slice(at + 1) };
}

export function firstPartyRef(id: string, address: string | null): string {
  return `${FIRST_PARTY_SCHEME}${id}${address ? `@${address}` : ""}`;
}

// Whether the shipped manifest uses relative URLs, so installing it needs the address the admin runs the app at.
export function needsAddress(id: string): boolean {
  const raw = Object.hasOwn(MANIFESTS, id) ? MANIFESTS[id] : undefined;
  if (!raw) return false;
  const parsed = parseManifest(JSON.stringify(raw), `${PLACEHOLDER_BASE}${id}.json`);
  return parsed.ok && parsed.value.origin === new URL(PLACEHOLDER_BASE).origin;
}

export type LoadedManifest = { manifest: ParsedManifest; digest: string; raw: Record<string, unknown> };

// Parses a first-party manifest object, as shipped or as stored, at the given address (null: no address).
function parseFirstParty(raw: unknown, id: string, address: string | null): ParsedManifest | { error: string } {
  const relative = needsAddress(id);
  let base = `${PLACEHOLDER_BASE}${id}.json`;
  if (relative) {
    const normalized = address ? normalizeAddress(address) : null;
    if (!normalized) return { error: "Enter the address you run this app at, starting with https:// or http://" };
    base = normalized;
  } else if (address) {
    return { error: "This included app runs at a fixed address" };
  }
  const parsed = parseManifest(JSON.stringify(raw), base);
  if (!parsed.ok) return { error: `The included manifest for ${id} is invalid: ${parsed.error}` };
  return {
    ...parsed.value,
    manifestUrl: firstPartyRef(id, relative ? base : null),
    firstParty: true,
    publishedBySite: false,
  };
}

// A shipped manifest, parsed and checked exactly like a fetched one. The digest covers its canonical JSON, so a print-vault release that changes it shows up under Check for update.
export function loadFirstParty(ref: string): LoadedManifest | { error: string } {
  const { id, address } = splitRef(ref);
  const raw = Object.hasOwn(MANIFESTS, id) ? MANIFESTS[id] : undefined;
  if (!raw) return { error: "That app isn't included with this version of Print Vault" };
  const manifest = parseFirstParty(raw, id, address);
  if ("error" in manifest) return manifest;
  return {
    manifest,
    digest: createHash("sha256").update(JSON.stringify(raw)).digest("hex"),
    raw: raw as Record<string, unknown>,
  };
}

// An installed app's approved copy, read back for comparison and display. Works for both kinds: a first-party one by its stored id (and address), a fetched one against the address it was read from.
export function parseStoredManifest(
  raw: Record<string, unknown> | null,
  manifestUrl: string | null,
): ParsedManifest | null {
  if (!raw || !manifestUrl) return null;
  if (isFirstPartyUrl(manifestUrl)) {
    const { id, address } = splitRef(manifestUrl);
    const parsed = parseFirstParty(raw, id, address);
    return "error" in parsed ? null : parsed;
  }
  const parsed = parseManifest(JSON.stringify(raw), manifestUrl);
  return parsed.ok ? parsed.value : null;
}
