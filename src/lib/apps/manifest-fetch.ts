// Fetches an app manifest from wherever it is published (the rules for the file are in ./manifest.ts), through the bounded fetch the app machinery shares (./bounded-fetch.ts).

import { createHash } from "node:crypto";
import { boundedFetch } from "./bounded-fetch";
import { manifestCandidates, MAX_MANIFEST_BYTES } from "./manifest";

export type FetchedManifest = { url: string; text: string; digest: string };

// Finds and fetches the manifest for what the admin pasted (see manifestCandidates). The digest pins exactly what the admin reviewed: installing re-fetches and must see the same bytes.
export async function fetchManifest(
  input: string,
  options: { timeoutMs?: number } = {},
): Promise<FetchedManifest | { error: string }> {
  const candidates = manifestCandidates(input);
  if (!candidates) return { error: "Enter the app's address, starting with https:// or http://" };
  for (const candidate of candidates) {
    const got = await boundedFetch(candidate, {
      maxBytes: MAX_MANIFEST_BYTES,
      accept: "application/json",
      timeoutMs: options.timeoutMs,
    });
    // A manifest address the admin pasted that answers with a page is usually a forge's file view.
    if (got === "page" && candidates.length === 1) {
      return { error: `${candidate} is a web page, not a manifest. Use the file's raw link.` };
    }
    if (got === "missing" || got === "page") continue;
    if ("error" in got) return got;
    const text = Buffer.from(got.bytes).toString("utf8");
    return { url: got.url, text, digest: createHash("sha256").update(text).digest("hex") };
  }
  return {
    error: `No app manifest found. Looked for ${candidates.join(" and ")}. If the app doesn't publish one, add it manually.`,
  };
}
