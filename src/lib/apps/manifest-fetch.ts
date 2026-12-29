// Fetches an app manifest from the app's site (the rules for the file are in ./manifest.ts). Runs server-side, from admin-only actions. Admins legitimately register apps on their LAN or localhost (a self-hosted ScadDesigner), so private addresses are allowed, unlike the BOM image proxy. Instead the fetch is bounded: a timeout, a size cap, and redirects followed only within the same site, because a manifest's site is its identity.

import { createHash } from "node:crypto";
import { manifestCandidates, MAX_MANIFEST_BYTES } from "./manifest";

const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

export type FetchedManifest = { url: string; text: string; digest: string };

async function readCapped(res: Response): Promise<string | null> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_MANIFEST_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// A redirect is followed only within the site, plus the plain http → https upgrade on the same host. The manifest's site is then wherever it was finally read from.
function sameSite(from: URL, to: URL): boolean {
  if (from.origin === to.origin) return true;
  return from.protocol === "http:" && to.protocol === "https:" && from.hostname === to.hostname;
}

// One candidate URL: its text, "missing" (try the next candidate), "page" (a web page answered), or an error to report.
async function fetchOne(
  start: string,
): Promise<{ text: string; url: string } | "missing" | "page" | { error: string }> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        // A generic client name: the app's host learns nothing about this catalog or its users.
        headers: { Accept: "application/json", "User-Agent": "print-vault-app-manifest/1" },
        cache: "no-store",
      });
    } catch {
      return { error: `Couldn't reach ${new URL(url).origin}` };
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      const next = location ? new URL(location, url) : null;
      if (!next || !sameSite(new URL(url), next)) {
        return { error: `The manifest at ${url} redirects to another site, which isn't followed` };
      }
      url = next.href;
      continue;
    }
    if (res.status === 404 || res.status === 410) return "missing";
    if (!res.ok) return { error: `${url} answered ${res.status}` };
    // A web page is not a manifest: sites answer unknown paths with their app shell or a sign-in page (often through a redirect) rather than a 404.
    if (/html/i.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel();
      return "page";
    }
    const text = await readCapped(res);
    if (text === null) return { error: `The manifest is larger than ${MAX_MANIFEST_BYTES / 1024} KB` };
    return { text, url };
  }
  return { error: "Too many redirects" };
}

// Finds and fetches the manifest for what the admin pasted (see manifestCandidates). The digest pins exactly what the admin reviewed: installing re-fetches and must see the same bytes.
export async function fetchManifest(input: string): Promise<FetchedManifest | { error: string }> {
  const candidates = manifestCandidates(input);
  if (!candidates) return { error: "Enter the app's address, starting with https:// or http://" };
  for (const candidate of candidates) {
    const got = await fetchOne(candidate);
    // A manifest address the admin pasted that answers with a page is usually a forge's file view.
    if (got === "page" && candidates.length === 1) {
      return { error: `${candidate} is a web page, not a manifest. Use the file's raw link.` };
    }
    if (got === "missing" || got === "page") continue;
    if ("error" in got) return got;
    return { url: got.url, text: got.text, digest: createHash("sha256").update(got.text).digest("hex") };
  }
  return {
    error: `No app manifest found. Looked for ${candidates.join(" and ")}. If the app doesn't publish one, add it manually below.`,
  };
}
