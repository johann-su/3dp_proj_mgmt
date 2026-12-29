// Where an app can be reached from. Two answers, both from the server, for different readers:
// - `appNetwork`: whether the app's address is on a local network (it resolves only to private addresses, like a homelab's scad.home.jhns.me → 192.168.x.x). Members see this on the Apps pages: they can open such an app from that network, and from anywhere else only over a VPN.
// - `appReachability`: whether it answers the server right now. That is the server's view, and the server usually sits inside the network a self-hosted app runs on, so it says nothing about a member's browser. It is shown to admins in Settings → Apps, as the signal that a deployment broke.
// The browser can't check either itself: the CSP's `connect-src 'self'` forbids it, and a request from every member's browser would tell the app's host who browses the catalog. See docs/architecture/apps.md.

import { lookup } from "node:dns/promises";
import { isPrivateOrReservedIp } from "@/lib/net-guard";
import { expandUrlTemplate } from "./template";

type AppUrls = { startUrlTemplate: string | null; urlTemplate: string | null };

// The page both checks are about: where Open goes (the start URL), else the open URL. Placeholders are emptied and the query and fragment dropped, so a check asks for the app's page itself and hands it no parameters.
export function reachabilityTarget(app: AppUrls): URL | null {
  const template = app.startUrlTemplate ?? app.urlTemplate;
  if (!template) return null;
  try {
    const url = new URL(expandUrlTemplate(template, {}));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return new URL(`${url.origin}${url.pathname}`);
  } catch {
    return null;
  }
}

// Results are reused for a while, so viewing a page doesn't send a DNS query or a request per app per view. A check in flight is shared, and held until it answers, so a slow one isn't started twice.
function cached<T>(store: Map<string, { until: number; value: Promise<T> }>, key: string, ttl: (value: T) => number, run: () => Promise<T>, fresh = false): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && !fresh && now < hit.until) return hit.value;
  for (const [k, entry] of store) if (now >= entry.until) store.delete(k);
  const entry = { until: Infinity, value: run() };
  entry.value.then((v) => (entry.until = Date.now() + ttl(v)));
  store.set(key, entry);
  return entry.value;
}

// --- Local or public address ---

// `local`: every address is private (RFC 1918, CGNAT as Tailscale uses, loopback, link-local, IPv6 unique-local), so the app can't be reached from the internet. One public address is enough to count as public.
export type AppNetwork = { local: boolean; addresses: string[] };

export function networkOf(addresses: string[]): AppNetwork | null {
  if (addresses.length === 0) return null;
  return { local: addresses.every(isPrivateOrReservedIp), addresses };
}

const LOOKUP_TIMEOUT_MS = 2_000;
const NETWORK_TTL_MS = 10 * 60_000;
const NETWORK_RETRY_MS = 60_000;
const networks = new Map<string, { until: number; value: Promise<AppNetwork | null> }>();

async function resolve(hostname: string): Promise<AppNetwork | null> {
  // URL keeps an IPv6 literal's brackets; the resolver wants it bare.
  const host = hostname.replace(/^\[(.*)\]$/, "$1");
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((r) => (timer = setTimeout(() => r(null), LOOKUP_TIMEOUT_MS)));
  try {
    const found = await Promise.race([lookup(host, { all: true }), timeout]);
    return found ? networkOf(found.map((a) => a.address)) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Whether the app's host resolves only to private addresses, through the server's resolver. Null when it doesn't resolve here, or the app has no URL to check. Split-horizon DNS is read from the inside: a host whose internal record is private but whose public one isn't counts as local.
export function appNetwork(app: AppUrls): Promise<AppNetwork | null> | null {
  const url = reachabilityTarget(app);
  if (!url) return null;
  return cached(networks, url.hostname, (n) => (n ? NETWORK_TTL_MS : NETWORK_RETRY_MS), () => resolve(url.hostname));
}

// --- Answers the server ---

export type Reachability = { online: true } | { online: false; reason: string };

const TIMEOUT_MS = 4_000;
// An offline result is retried sooner, because the usual next step is fixing the deployment and reloading.
const ONLINE_TTL_MS = 5 * 60_000;
const OFFLINE_TTL_MS = 60_000;
const answers = new Map<string, { until: number; value: Promise<Reachability> }>();

// Any answer below 500 is online, a 4xx or a redirect to a sign-in page included: something is serving there. A 5xx is a reverse proxy whose app is down, or an app that is broken.
export function fromStatus(status: number): Reachability {
  return status >= 500 ? { online: false, reason: `it answers with an error (HTTP ${status})` } : { online: true };
}

// Node's fetch wraps the socket error as `cause`, and with several addresses (IPv4 and IPv6) the cause is an AggregateError whose own code is the shared one.
function errorCode(err: unknown): string | undefined {
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === "string" ? cause.code : undefined;
}

// A TLS handshake failing over the certificate. The host answered, so the app is up; the server just doesn't trust the certificate (an internal CA the members' browsers have installed, say).
const CERTIFICATE_RE = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/;

const REASONS: Record<string, string> = {
  ECONNREFUSED: "nothing is listening at its address",
  ENOTFOUND: "its host name doesn't resolve",
  EAI_AGAIN: "its host name doesn't resolve",
  EHOSTUNREACH: "its host can't be reached",
  ENETUNREACH: "its network can't be reached",
  ECONNRESET: "the connection was dropped",
  UND_ERR_SOCKET: "the connection was dropped",
  UND_ERR_CONNECT_TIMEOUT: `no answer within ${TIMEOUT_MS / 1000} s`,
};

export function fromError(err: unknown): Reachability {
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return { online: false, reason: `no answer within ${TIMEOUT_MS / 1000} s` };
  }
  const code = errorCode(err);
  if (code && CERTIFICATE_RE.test(code)) return { online: true };
  return { online: false, reason: (code && REASONS[code]) ?? "it can't be reached" };
}

// A plain GET with no cookies and a generic User-Agent. A redirect is an answer; following it could leave the app's site.
async function check(url: string): Promise<Reachability> {
  try {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "text/html", "User-Agent": "print-vault-apps/1" },
      cache: "no-store",
    });
    await res.body?.cancel().catch(() => {});
    return fromStatus(res.status);
  } catch (err) {
    return fromError(err);
  }
}

// Whether the app answers the server. `fresh` checks again whatever the cache holds (an app's own settings page, where an admin reloads after fixing it); the result then serves the overview too. Null for an app with no URL to check.
export function appReachability(app: AppUrls, options: { fresh?: boolean } = {}): Promise<Reachability> | null {
  const url = reachabilityTarget(app);
  if (!url) return null;
  return cached(answers, url.href, (r) => (r.online ? ONLINE_TTL_MS : OFFLINE_TTL_MS), () => check(url.href), options.fresh);
}

// For tests: forget every cached result.
export function forgetReachabilityCache() {
  answers.clear();
  networks.clear();
}
