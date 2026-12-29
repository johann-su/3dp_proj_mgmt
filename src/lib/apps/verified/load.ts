// Reads verified apps' manifests from their repositories (the list and the rules are in ./index.ts). Installs and updates always fetch fresh, because the admin approves exactly the bytes they reviewed. The Apps pages only need to know whether an update or a listing exists, so they share a short cache. Then a page view doesn't hit the forge each time, and an unreachable forge costs one timeout per few minutes, not one per view.

import { fetchManifest } from "../manifest-fetch";
import type { ParsedManifest } from "../manifest";
import {
  isVerifiedRef,
  parseVerified,
  VERIFIED_APPS,
  verifiedTarget,
  type VerifiedApp,
} from "./index";

export type LoadedManifest = {
  manifest: ParsedManifest;
  digest: string;
  raw: Record<string, unknown>;
  // Where the file was read from, for the review: the forge link of a verified app, the fetched URL otherwise.
  location: string;
};

// A verified app's manifest, fetched from its repository now and parsed at its address.
export async function loadVerified(ref: string): Promise<LoadedManifest | { error: string }> {
  const target = verifiedTarget(ref);
  if ("error" in target) return target;
  const fetched = await fetchManifest(target.app.manifest);
  if ("error" in fetched) return { error: `${target.app.name}'s manifest can't be read: ${fetched.error}` };
  const manifest = parseVerified(fetched.text, target);
  if ("error" in manifest) return manifest;
  return { manifest, digest: fetched.digest, raw: JSON.parse(fetched.text), location: target.app.manifest };
}

const FRESH_MS = 30 * 60_000;
const RETRY_MS = 5 * 60_000;
const PAGE_TIMEOUT_MS = 4_000;

type Latest = { text: string; digest: string } | null;
const cache = new Map<string, { at: number; ttl: number; value: Promise<Latest> }>();

// The newest manifest text in a verified app's repository, cached for the pages. Null when it can't be read right now.
function latest(app: VerifiedApp): Promise<Latest> {
  const hit = cache.get(app.id);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value;
  const entry = { at: Date.now(), ttl: FRESH_MS, value: Promise.resolve<Latest>(null) };
  entry.value = fetchManifest(app.manifest, { timeoutMs: PAGE_TIMEOUT_MS }).then((got) => {
    if ("error" in got) {
      entry.ttl = RETRY_MS;
      return null;
    }
    return { text: got.text, digest: got.digest };
  });
  cache.set(app.id, entry);
  return entry.value;
}

// For tests: forget what the pages' cache holds.
export function forgetVerifiedCache() {
  cache.clear();
}

// A newer manifest in an installed verified app's repository than the one approved: the version it states, for "Update to 0.2.0". Null when there's nothing new, it can't be read right now, or the app isn't a verified one (third-party apps find out through Check for update).
export async function verifiedUpdate(app: {
  manifestUrl: string | null;
  manifestDigest: string | null;
}): Promise<{ version: string | null } | null> {
  if (!isVerifiedRef(app.manifestUrl)) return null;
  const target = verifiedTarget(app.manifestUrl);
  if ("error" in target) return null;
  const now = await latest(target.app);
  if (!now || now.digest === app.manifestDigest) return null;
  const parsed = parseVerified(now.text, target);
  return "error" in parsed ? null : { version: parsed.version };
}

// A self-hosted app's listing is read at a stand-in address: its name, description and icon don't depend on where it runs.
const STAND_IN = "https://self-hosted.print-vault.invalid/";

export type VerifiedListing = {
  // The id to install (`verified:<id>`; a self-hosted one gets `@<address>` appended).
  ref: string;
  name: string;
  description: string;
  icon: string | null;
  // How to get it running (the manifest's deploy link, else its docs): installing a self-hosted app starts nothing.
  help: string | null;
  selfHosted: boolean;
  // Its manifest can't be read right now. Installing is still offered and reports why.
  unavailable: boolean;
};

// The Verified tab: every listed app, described by its current manifest when that can be read.
export async function verifiedListings(): Promise<VerifiedListing[]> {
  return Promise.all(
    VERIFIED_APPS.map(async (app): Promise<VerifiedListing> => {
      const ref = `verified:${app.id}`;
      const now = await latest(app);
      const target = verifiedTarget(app.address ? ref : `${ref}@${STAND_IN}`);
      const parsed = now && !("error" in target) ? parseVerified(now.text, target) : null;
      const m = parsed && !("error" in parsed) ? parsed : null;
      return {
        ref,
        name: m?.name ?? app.name,
        description: m?.description ?? "",
        icon: m?.icon?.startsWith("data:image/") ? m.icon : null,
        help: m ? (m.deploy ?? m.docs) : null,
        selfHosted: !app.address,
        unavailable: !m,
      };
    }),
  );
}
