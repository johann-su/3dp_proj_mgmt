// A bounded server-side GET for the app machinery: manifests (./manifest-fetch.ts) and app icons (./icon-fetch.ts). It runs from admin actions only. Admins legitimately register apps on their LAN or localhost, so private addresses are allowed, unlike the BOM image proxy. Instead every fetch is bounded: a timeout, a size cap, and redirects followed only within the same site (plus the plain http → https upgrade), because for a manifest the site is its identity. It sends a generic User-Agent, so the app's host learns nothing about this catalog or its users.

const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

export type Fetched = { url: string; bytes: Uint8Array; contentType: string };
// "missing": 404/410. "page": an HTML answer where something else was expected.
export type FetchOutcome = Fetched | "missing" | "page" | { error: string };

function sameSite(from: URL, to: URL): boolean {
  if (from.origin === to.origin) return true;
  return from.protocol === "http:" && to.protocol === "https:" && from.hostname === to.hostname;
}

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export async function boundedFetch(
  start: string,
  options: { maxBytes: number; accept: string; allowHtml?: boolean; timeoutMs?: number },
): Promise<FetchOutcome> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
        headers: { Accept: options.accept, "User-Agent": "print-vault-apps/1" },
        cache: "no-store",
      });
    } catch {
      return { error: `Couldn't reach ${new URL(url).origin}` };
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      const next = location ? new URL(location, url) : null;
      if (!next || !sameSite(new URL(url), next)) {
        return { error: `${url} redirects to another site, which isn't followed` };
      }
      url = next.href;
      continue;
    }
    if (res.status === 404 || res.status === 410) return "missing";
    if (!res.ok) return { error: `${url} answered ${res.status}` };
    const contentType = res.headers.get("content-type") ?? "";
    // Sites answer unknown paths with their app shell or a sign-in page (often through a redirect) rather than a 404.
    if (!options.allowHtml && /html/i.test(contentType)) {
      await res.body?.cancel();
      return "page";
    }
    const bytes = await readCapped(res, options.maxBytes);
    if (bytes === null) return { error: `${url} is larger than ${Math.round(options.maxBytes / 1024)} KB` };
    return { url, bytes, contentType };
  }
  return { error: "Too many redirects" };
}
