import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  appNetwork,
  appReachability,
  forgetReachabilityCache,
  fromError,
  networkOf,
  reachabilityTarget,
} from "@/lib/apps/reachability";

const realFetch = globalThis.fetch;
let requests: string[] = [];
// Answers every request with `answer`: a status, or an error to throw the way Node's fetch does.
function serve(answer: number | Error | ((url: string) => number)) {
  requests = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    // The check never follows a redirect: a 3xx is the answer.
    assert.equal(init?.redirect, "manual");
    if (answer instanceof Error) throw answer;
    const status = typeof answer === "function" ? answer(url) : answer;
    return new Response(status === 204 || (status >= 300 && status < 400) ? null : "body", { status });
  }) as typeof fetch;
}
// Node's fetch reports socket errors as `TypeError: fetch failed` with the system error as `cause`.
const socketError = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });

afterEach(() => {
  globalThis.fetch = realFetch;
  forgetReachabilityCache();
  mock.timers.reset();
});

const app = { startUrlTemplate: "https://scad.example.com/tools/#save={returnUrl}", urlTemplate: null };

test("the check asks for the page Open goes to, without the launch's query or fragment", () => {
  assert.equal(reachabilityTarget(app)?.href, "https://scad.example.com/tools/");
  // An app that only opens files is checked at its open URL's page, never handed a placeholder value.
  assert.equal(
    reachabilityTarget({ startUrlTemplate: null, urlTemplate: "https://scan.example.com/?open={fileUrl}" })?.href,
    "https://scan.example.com/",
  );
  assert.equal(reachabilityTarget({ startUrlTemplate: null, urlTemplate: null }), null);
});

// The members' "Local network" line: such an app opens only from that network, or over a VPN.
test("an app is on a local network when every address it resolves to is private", () => {
  assert.equal(networkOf(["192.168.178.41"])?.local, true);
  // Tailscale hands out CGNAT addresses: reachable only with the VPN up.
  assert.equal(networkOf(["100.101.102.103"])?.local, true);
  assert.equal(networkOf(["fd7a:115c:a1e0::1"])?.local, true);
  assert.equal(networkOf(["93.184.215.14"])?.local, false);
  // One public address is enough: members outside can use it.
  assert.equal(networkOf(["10.0.0.5", "2606:4700::6810:84e5"])?.local, false);
  // Unresolvable says nothing either way, so the page shows nothing.
  assert.equal(networkOf([]), null);
});

test("an app's address is read from its URL's host, IP literals included", async () => {
  assert.deepEqual(await appNetwork({ startUrlTemplate: "http://192.168.1.20:8080/#save={returnUrl}", urlTemplate: null }), {
    local: true,
    addresses: ["192.168.1.20"],
  });
  assert.equal((await appNetwork({ startUrlTemplate: null, urlTemplate: "http://[::1]:5173/?open={fileUrl}" }))?.local, true);
  assert.equal((await appNetwork({ startUrlTemplate: "https://93.184.215.14/", urlTemplate: null }))?.local, false);
});

test("any answer below 500 means the app is up, a sign-in redirect or a 404 included", async () => {
  for (const status of [200, 302, 401, 404]) {
    forgetReachabilityCache();
    serve(status);
    assert.deepEqual(await appReachability(app), { online: true }, `HTTP ${status}`);
  }
});

test("a 5xx means the app is down behind its proxy, and the reason names the status", async () => {
  serve(502);
  const r = await appReachability(app);
  assert.equal(r?.online, false);
  assert.match(r && !r.online ? r.reason : "", /502/);
});

test("no connection is offline, with a reason an admin can act on", () => {
  for (const code of ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH"]) {
    const r = fromError(socketError(code));
    assert.equal(r.online, false, code);
  }
  // With IPv4 and IPv6 addresses, Node reports an AggregateError whose own code is the shared one.
  const both = new TypeError("fetch failed", {
    cause: Object.assign(new AggregateError([socketError("ECONNREFUSED")]), { code: "ECONNREFUSED" }),
  });
  assert.equal(fromError(both).online, false);
  // A timeout says it waited, so "offline" isn't mistaken for "refused".
  const timedOut = fromError(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
  assert.match(timedOut.online ? "" : timedOut.reason, /no answer/);
});

test("a certificate the server doesn't trust still means the app is up: the host answered", () => {
  // Self-hosted apps behind an internal CA are trusted by members' browsers but not by Node.
  assert.deepEqual(fromError(socketError("DEPTH_ZERO_SELF_SIGNED_CERT")), { online: true });
  assert.deepEqual(fromError(socketError("ERR_TLS_CERT_ALTNAME_INVALID")), { online: true });
});

test("page views share one check, so viewing the page doesn't send the app a request each time", async () => {
  serve(200);
  await Promise.all([appReachability(app), appReachability(app)]);
  await appReachability(app);
  assert.equal(requests.length, 1);
});

test("an admin's fresh check replaces the cached answer, and the overview then sees it", async () => {
  serve(socketError("ECONNREFUSED"));
  assert.equal((await appReachability(app))?.online, false);
  serve(200);
  assert.equal((await appReachability(app, { fresh: true }))?.online, true);
  assert.equal((await appReachability(app))?.online, true);
  assert.equal(requests.length, 1);
});

test("an offline result is retried after a minute, an online one is kept for five", async () => {
  mock.timers.enable({ apis: ["Date"] });
  serve(socketError("ECONNREFUSED"));
  assert.equal((await appReachability(app))?.online, false);

  // The usual next step is starting the app and reloading, so offline doesn't stick for long.
  mock.timers.tick(61_000);
  serve(200);
  assert.equal((await appReachability(app))?.online, true);
  assert.equal(requests.length, 1);

  mock.timers.tick(61_000);
  serve(socketError("ECONNREFUSED"));
  assert.equal((await appReachability(app))?.online, true, "still the cached online result");
  assert.equal(requests.length, 0);

  mock.timers.tick(5 * 60_000);
  assert.equal((await appReachability(app))?.online, false);
});
