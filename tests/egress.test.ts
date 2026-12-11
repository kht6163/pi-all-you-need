// The server's own egress checks (Stage 5.5g, D287, src/egress.ts): the OpenAI-compatible endpoints (src/endpoints.ts,
// D229) and remote MCP (src/mcp/fetch.ts, D139) share one classifier, one per-request address pin, one self-target check
// and one header / target builder. These tables record what both callers answer — code, status, message, params — and
// what reaches the connecting fetch (the pinned IP, the headers, TLS serverName, redirect / proxy / credentials) for
// every path: an IP literal of class never or of another class, a name that resolves to never / another class / mixed /
// nothing / not in time / an invalid host, a self target (port and host), the pinned target (IPv4 picked first, IPv6
// literal in brackets, a public name with its serverName, a trailing dot), a redirect. They were written against the
// code before the shared helpers (2ba03d1) and pass unchanged after (the answers are the same, byte for byte); the last
// describe is the shared helper's own (an IP literal pinned without yielding: createMcpFetch's concurrency cap counts
// a burst exactly, tests/mcp-remote.test.ts "the 9th request at once").
import { describe, expect, test } from "bun:test";
import { refreshOwnAddresses } from "../src/addresses.ts";
import { classifyVia, isSelfTargetVia, pinAddress, pinVia } from "../src/egress.ts";
import { classifyEndpoint, ENDPOINT_LIMITS, endpointFetch } from "../src/endpoints.ts";
import { classifyTarget, createMcpFetch } from "../src/mcp/fetch.ts";

const lk = (addrs: string[]) => (async () => addrs.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))) as any;
const nx = (async () => { throw new Error("ENOTFOUND"); }) as any;
const hang = (() => new Promise(() => {})) as any;
const noSelf = () => ({ ports: new Set<number>(), hosts: new Set<string>() });
const DNS_MS = 30;

const outcome = async (p: Promise<unknown>) => {
  try { return { ok: await p }; } catch (e: any) { return { code: e.code, status: e.status, message: e.message, ...(e.params ? { params: e.params } : {}) }; }
};
/** endpoints' DNS deadline is ENDPOINT_LIMITS.dnsMs (no option): shortened around one call. */
async function withDnsMs<T>(f: () => Promise<T>): Promise<T> {
  const was = ENDPOINT_LIMITS.dnsMs;
  ENDPOINT_LIMITS.dnsMs = DNS_MS;
  try { return await f(); } finally { ENDPOINT_LIMITS.dnsMs = was; }
}

type Sent = { target: string; method: string; headers: [string, string][]; redirect: string; proxy: unknown; credentials: string; tls?: unknown };
function spy(status = 202, headers: Record<string, string> = {}) {
  const sent: Sent[] = [];
  const f = async (target: string, init: any) => {
    sent.push({ target, method: init.method, headers: [...(init.headers as Headers).entries()], redirect: init.redirect, proxy: init.proxy, credentials: init.credentials, ...(init.tls ? { tls: init.tls } : {}) });
    return new Response(null, { status, headers });
  };
  return { sent, f };
}
const INIT_HEADERS = { host: "evil.example", cookie: "a=b", connection: "keep-alive", "proxy-authorization": "Basic eA==", authorization: "Bearer k", "x-keep": "1" };

describe("egress: classify a saved address (endpoints save / Find models, MCP save / import)", () => {
  const cases: [string, string, any][] = [
    ["IP literal", "http://127.0.0.1:9/v1", undefined],
    ["public name", "https://a.example/v1", lk(["8.8.8.8", "2606:4700::1111"])],
    ["private name", "http://lan.example/v1", lk(["192.168.1.2", "10.0.0.3"])],
    ["mixed", "http://a.example/v1", lk(["8.8.8.8", "127.0.0.1"])],
    ["never and mixed", "http://a.example/v1", lk(["8.8.8.8", "169.254.169.254"])],
    ["never name", "http://a.example/v1", lk(["169.254.169.254"])],
    ["never IP literal", "http://[::ffff:127.0.0.1]/v1", undefined],
    ["no address", "http://a.example/v1", lk([])],
    ["DNS failure", "http://a.example/v1", nx],
    ["DNS deadline", "http://a.example/v1", hang],
    ["trailing dot", "https://a.example./v1", lk(["8.8.8.8"])],
    ["a name the pin would not resolve", "http://a_b.example/v1", lk(["10.0.0.1"])],
  ];
  test("both callers' answers", async () => {
    const got: Record<string, unknown> = {};
    for (const [name, url, lookup] of cases) {
      got[`ep ${name}`] = await withDnsMs(() => outcome(classifyEndpoint(url, { env: {}, ...(lookup ? { lookup } : {}) })));
      got[`mcp ${name}`] = await outcome(classifyTarget(url, lookup, DNS_MS));
    }
    expect(got).toEqual(CLASSIFY);
  });
});

const CLASSIFY = {
  "ep IP literal": { ok: "loopback" },
  "mcp IP literal": { ok: { net: "loopback", addresses: ["127.0.0.1"] } },
  "ep public name": { ok: "public" },
  "mcp public name": { ok: { net: "public", addresses: ["8.8.8.8", "2606:4700::1111"] } },
  "ep private name": { ok: "private" },
  "mcp private name": { ok: { net: "private", addresses: ["192.168.1.2", "10.0.0.3"] } },
  "ep mixed": { code: "ep_address_mixed", status: 400, message: "the endpoint's name resolves to addresses of different kinds (public, loopback, tailnet, LAN)" },
  "mcp mixed": { code: "mcp_address_mixed", status: 409, message: "the server's name resolves to addresses of different kinds (public, loopback, tailnet, LAN)" },
  "ep never and mixed": { code: "ep_address_denied", status: 400, message: "the endpoint's address is never allowed (link-local, metadata, multicast, reserved, mapped, ...)" },
  "mcp never and mixed": { code: "mcp_address_denied", status: 409, message: "the server's address is never allowed (link-local, multicast, reserved, mapped, ...)" },
  "ep never name": { code: "ep_address_denied", status: 400, message: "the endpoint's address is never allowed (link-local, metadata, multicast, reserved, mapped, ...)" },
  "mcp never name": { code: "mcp_address_denied", status: 409, message: "the server's address is never allowed (link-local, multicast, reserved, mapped, ...)" },
  "ep never IP literal": { code: "ep_address_denied", status: 400, message: "the endpoint's address is never allowed (link-local, metadata, multicast, reserved, mapped, ...)" },
  "mcp never IP literal": { code: "mcp_address_denied", status: 409, message: "the server's address is never allowed (link-local, multicast, reserved, mapped, ...)" },
  "ep no address": { code: "ep_dns_failed", status: 502, message: "the endpoint's name did not resolve" },
  "mcp no address": { code: "mcp_dns_failed", status: 409, message: "the server's name did not resolve" },
  "ep DNS failure": { code: "ep_dns_failed", status: 502, message: "the endpoint's name did not resolve" },
  "mcp DNS failure": { code: "mcp_dns_failed", status: 409, message: "the server's name did not resolve" },
  "ep DNS deadline": { code: "ep_dns_failed", status: 502, message: "the endpoint's name did not resolve" },
  "mcp DNS deadline": { code: "mcp_dns_failed", status: 409, message: "the server's name did not resolve" },
  "ep trailing dot": { ok: "public" },
  "mcp trailing dot": { ok: { net: "public", addresses: ["8.8.8.8"] } },
  "ep a name the pin would not resolve": { ok: "private" },
  "mcp a name the pin would not resolve": { code: "mcp_bad_url", status: 400, message: "the URL's host is not a name or an IP address" },
};

describe("egress: every request pins its address (endpointFetch, createMcpFetch)", () => {
  // tests/mcp-remote.test.ts, which alone name them)
  const cases: [string, string, string, string, any, (() => any) | undefined][] = [
    ["never IP literal", "http://169.254.169.254:9999", "loopback", "http://169.254.169.254:9999/v1/models", undefined, undefined],
    ["other-class IP literal", "http://10.0.0.5:9999", "loopback", "http://10.0.0.5:9999/v1/models", undefined, undefined],
    ["name to never", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", lk(["169.254.169.254"]), undefined],
    ["name to another class", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", lk(["10.0.0.5"]), undefined],
    ["name half moved", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", lk(["127.0.0.1", "10.0.0.5"]), undefined],
    ["name to nothing", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", lk([]), undefined],
    ["DNS failure", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", nx, undefined],
    ["DNS deadline", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", hang, undefined],
    ["invalid host", "http://a_b.example:9999", "loopback", "http://a_b.example:9999/v1/models", lk(["127.0.0.1"]), undefined],
    ["self port", "http://127.0.0.1:9999", "loopback", "http://127.0.0.1:9999/v1/models", undefined, () => ({ ports: new Set([9999]), hosts: new Set<string>() })],
    ["self port by name", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", lk(["127.0.0.1"]), () => ({ ports: new Set([9999]), hosts: new Set<string>() })],
    ["self host", "http://100.100.100.100", "tailnet", "http://100.100.100.100/v1/models", undefined, () => ({ ports: new Set<number>(), hosts: new Set(["100.100.100.100"]) })],
    ["self host IPv6 spelling", "http://[fd7a:115c:a1e0:0::53]", "tailnet", "http://[fd7a:115c:a1e0:0::53]/v1/models", undefined, () => ({ ports: new Set<number>(), hosts: new Set(["fd7a:115c:a1e0::53"]) })],
    ["IPv4 picked", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models?x=1", lk(["::1", "127.0.0.1"]), undefined],
    ["IPv6 literal", "http://[::1]:9999", "loopback", "http://[::1]:9999/v1/models", undefined, undefined],
    ["public name", "https://api.example", "public", "https://api.example/v1/models", lk(["93.184.216.34"]), undefined],
    ["trailing dot", "http://llm.example.:9999", "loopback", "http://llm.example.:9999/v1/models", lk(["127.0.0.1"]), undefined],
    ["first denied address decides", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", lk(["10.0.0.5", "169.254.169.254"]), undefined],
    ["IPv6 only name", "http://llm.example:9999", "loopback", "http://llm.example:9999/v1/models", lk(["::1"]), undefined],
    ["IPv4 literal default port", "http://127.0.0.1", "loopback", "http://127.0.0.1/v1/models", undefined, undefined],
    ["public self host", "https://api.example", "public", "https://api.example/v1/models", lk(["93.184.216.34"]), () => ({ ports: new Set<number>(), hosts: new Set(["93.184.216.34"]) })],
    ["public over http (before DNS)", "http://api.example", "public", "http://api.example/v1/models", hang, undefined],
  ];
  test("both callers' answers and what reaches the connecting fetch", async () => {
    const got: Record<string, unknown> = {};
    for (const [name, origin, net, url, lookup, self] of cases) {
      const a = spy(), b = spy();
      const ep = endpointFetch({ baseUrl: `${origin}/v1`, net: net as any }, { env: {}, baseFetch: a.f, self: self ?? noSelf, ...(lookup ? { lookup } : {}) });
      const mcp = createMcpFetch({ origin, net: net as any, callMaxMs: 60_000, env: {}, baseFetch: b.f, self: self ?? noSelf, headers: { "x-secret": "s" }, limits: { dnsMs: DNS_MS }, ...(lookup ? { lookup } : {}) });
      const r1 = await withDnsMs(() => outcome(ep(url, { headers: INIT_HEADERS }).then((r) => r.status)));
      const r2 = await outcome(mcp(url, { headers: INIT_HEADERS }).then((r) => r.status));
      got[`ep ${name}`] = { ...r1, sent: a.sent };
      got[`mcp ${name}`] = { ...r2, sent: b.sent };
    }
    expect(got).toEqual(PIN);
  });

  test("an endpoint without a key sends no Authorization; another origin than the endpoint's never connects; MCP's secret headers go to its host only", async () => {
    const a = spy();
    const ep = endpointFetch({ baseUrl: "http://127.0.0.1:9999/v1", net: "loopback", noKey: true }, { env: {}, baseFetch: a.f, self: noSelf });
    expect(await ep("http://127.0.0.1:9999/v1/models", { headers: INIT_HEADERS }).then((r) => r.status)).toBe(202);
    expect(a.sent[0]!.headers).toEqual([["host", "127.0.0.1:9999"], ["x-keep", "1"]]);
    // (Stage 11.7s, from tests/endpoints.test.ts) another port, another host, credentials in the URL: refused, nothing sent
    for (const u of ["http://127.0.0.1:9998/v1/models", "http://other.localhost:9999/v1/models", "http://u:p@127.0.0.1:9999/v1/models"]) {
      expect([u, await outcome(ep(u))]).toEqual([u, { code: "ep_cross_origin", status: 400, message: "a request to another origin than the endpoint's" }]);
    }
    expect(a.sent).toHaveLength(1);
    // the SDK's own same-host http -> https upgrade (default ports) keeps the host: the secret header goes too
    const b = spy();
    const up = createMcpFetch({ origin: "http://llm.example", net: "public", callMaxMs: 60_000, env: {}, baseFetch: b.f, self: noSelf, headers: { "x-secret": "s" }, lookup: lk(["93.184.216.34"]) });
    expect(await up("https://llm.example/mcp", { headers: { "x-keep": "1" } }).then((r) => r.status)).toBe(202);
    expect(b.sent[0]).toEqual({ target: "https://93.184.216.34:443/mcp", method: "GET", headers: [["host", "llm.example"], ["user-agent", "piayn-mcp"], ["x-keep", "1"], ["x-secret", "s"]], redirect: "manual", proxy: false, credentials: "omit", tls: { serverName: "llm.example" } });
  });

  test("redirects: the endpoint never follows one; MCP gives a same-origin one back to the SDK and refuses the others", async () => {
    const a = spy(302, { location: "http://127.0.0.1:9999/v2" });
    const ep = endpointFetch({ baseUrl: "http://127.0.0.1:9999/v1", net: "loopback" }, { env: {}, baseFetch: a.f, self: noSelf });
    expect(await outcome(ep("http://127.0.0.1:9999/v1/models"))).toEqual({ code: "ep_redirect", status: 502, message: "the endpoint redirected (HTTP 302); redirects are never followed", params: { status: 302 } });
    const same = createMcpFetch({ origin: "http://127.0.0.1:9999", net: "loopback", callMaxMs: 60_000, env: {}, baseFetch: spy(302, { location: "/v2" }).f, self: noSelf });
    const back = await same("http://127.0.0.1:9999/mcp");
    expect([back.status, back.headers.get("location")]).toEqual([302, "http://127.0.0.1:9999/v2"]);
    const away = createMcpFetch({ origin: "http://127.0.0.1:9999", net: "loopback", callMaxMs: 60_000, env: {}, baseFetch: spy(302, { location: "http://127.0.0.1:8317/v2" }).f, self: noSelf });
    expect(await outcome(away("http://127.0.0.1:9999/mcp"))).toEqual({ code: "mcp_redirect", status: 409, message: "the MCP server redirected elsewhere (HTTP 302); piayn follows same-origin redirects only" });
  });
});

describe("egress: the shared pin", () => {
  test("an IP literal is answered at once (no promise); a name through the resolver", async () => {
    const no = () => new Error("refused");
    expect(pinAddress("127.0.0.1", "loopback", nx, DNS_MS, no)).toBe("127.0.0.1");
    expect(pinAddress("::1", "loopback", nx, DNS_MS, no)).toBe("::1");
    const named = pinAddress("llm.example", "loopback", lk(["127.0.0.1"]), DNS_MS, no);
    expect(named).toBeInstanceOf(Promise);
    expect(await named).toBe("127.0.0.1");
    // a refused IP literal throws at once; both callers (async) still answer with a rejected promise
    expect(() => pinAddress("169.254.169.254", "loopback", nx, DNS_MS, no)).toThrow("refused");
    const ep = endpointFetch({ baseUrl: "http://169.254.169.254/v1", net: "loopback" }, { env: {}, baseFetch: spy().f, self: noSelf });
    const mcp = createMcpFetch({ origin: "http://169.254.169.254", net: "loopback", callMaxMs: 60_000, env: {}, baseFetch: spy().f, self: noSelf });
    const p1 = ep("http://169.254.169.254/v1/models"), p2 = mcp("http://169.254.169.254/mcp");
    expect([p1 instanceof Promise, p2 instanceof Promise]).toEqual([true, true]);
    expect([(await outcome(p1) as any).code, (await outcome(p2) as any).code]).toEqual(["ep_address_denied", "mcp_address_denied"]);
  });
});

const sentTo = (target: string, headers: [string, string][], tls?: string) => [{ target, method: "GET", headers, redirect: "manual", proxy: false, credentials: "omit", ...(tls ? { tls: { serverName: tls } } : {}) }];
const EP_H = (host: string) => [["authorization", "Bearer k"], ["host", host], ["x-keep", "1"]] as [string, string][];
const MCP_H = (host: string) => [["authorization", "Bearer k"], ["host", host], ["user-agent", "piayn-mcp"], ["x-keep", "1"], ["x-secret", "s"]] as [string, string][];
const PIN = {
  "ep never IP literal": { code: "ep_address_denied", status: 400, message: "the address is never allowed", sent: [] },
  "mcp never IP literal": { code: "mcp_address_denied", status: 409, message: "the address is never allowed", sent: [] },
  "ep other-class IP literal": { code: "ep_address_changed", status: 409, message: "the address is not loopback any more: save the endpoint again", sent: [] },
  "mcp other-class IP literal": { code: "mcp_address_class_changed", status: 409, message: "the address is not loopback any more: approve the server again", sent: [] },
  "ep name to never": { code: "ep_address_denied", status: 400, message: "the name resolves to an address that is never allowed", sent: [] },
  "mcp name to never": { code: "mcp_address_denied", status: 409, message: "the name resolves to an address that is never allowed", sent: [] },
  "ep name to another class": { code: "ep_address_changed", status: 409, message: "the name no longer resolves to loopback addresses only: save the endpoint again", sent: [] },
  "mcp name to another class": { code: "mcp_address_class_changed", status: 409, message: "the name no longer resolves to loopback addresses only: approve the server again", sent: [] },
  "ep name half moved": { code: "ep_address_changed", status: 409, message: "the name no longer resolves to loopback addresses only: save the endpoint again", sent: [] },
  "mcp name half moved": { code: "mcp_address_class_changed", status: 409, message: "the name no longer resolves to loopback addresses only: approve the server again", sent: [] },
  "ep name to nothing": { code: "ep_dns_failed", status: 502, message: "the endpoint's name did not resolve", sent: [] },
  "mcp name to nothing": { code: "mcp_dns_failed", status: 409, message: "the server's name did not resolve", sent: [] },
  "ep DNS failure": { code: "ep_dns_failed", status: 502, message: "the endpoint's name did not resolve", sent: [] },
  "mcp DNS failure": { code: "mcp_dns_failed", status: 409, message: "the server's name did not resolve", sent: [] },
  "ep DNS deadline": { code: "ep_dns_failed", status: 502, message: "the endpoint's name did not resolve", sent: [] },
  "mcp DNS deadline": { code: "mcp_dns_failed", status: 409, message: "the server's name did not resolve", sent: [] },
  "ep invalid host": { code: "ep_dns_failed", status: 502, message: "the endpoint's name did not resolve", sent: [] },
  "mcp invalid host": { code: "mcp_dns_failed", status: 409, message: "the server's name did not resolve", sent: [] },
  "ep self port": { code: "ep_self_target", status: 400, message: "piayn never connects to itself, DevTools, docker or a cloud's service address", sent: [] },
  "mcp self port": { code: "mcp_self_target", status: 409, message: "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address", sent: [] },
  "ep self port by name": { code: "ep_self_target", status: 400, message: "piayn never connects to itself, DevTools, docker or a cloud's service address", sent: [] },
  "mcp self port by name": { code: "mcp_self_target", status: 409, message: "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address", sent: [] },
  "ep self host": { code: "ep_self_target", status: 400, message: "piayn never connects to itself, DevTools, docker or a cloud's service address", sent: [] },
  "mcp self host": { code: "mcp_self_target", status: 409, message: "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address", sent: [] },
  "ep self host IPv6 spelling": { code: "ep_self_target", status: 400, message: "piayn never connects to itself, DevTools, docker or a cloud's service address", sent: [] },
  "mcp self host IPv6 spelling": { code: "mcp_self_target", status: 409, message: "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address", sent: [] },
  "ep IPv4 picked": { ok: 202, sent: sentTo("http://127.0.0.1:9999/v1/models?x=1", EP_H("llm.example:9999"), "llm.example") },
  "mcp IPv4 picked": { ok: 202, sent: sentTo("http://127.0.0.1:9999/v1/models?x=1", MCP_H("llm.example:9999"), "llm.example") },
  "ep IPv6 literal": { ok: 202, sent: sentTo("http://[::1]:9999/v1/models", EP_H("[::1]:9999")) },
  "mcp IPv6 literal": { ok: 202, sent: sentTo("http://[::1]:9999/v1/models", MCP_H("[::1]:9999")) },
  "ep public name": { ok: 202, sent: sentTo("https://93.184.216.34:443/v1/models", EP_H("api.example"), "api.example") },
  "mcp public name": { ok: 202, sent: sentTo("https://93.184.216.34:443/v1/models", MCP_H("api.example"), "api.example") },
  "ep trailing dot": { ok: 202, sent: sentTo("http://127.0.0.1:9999/v1/models", EP_H("llm.example.:9999"), "llm.example") },
  "mcp trailing dot": { ok: 202, sent: sentTo("http://127.0.0.1:9999/v1/models", MCP_H("llm.example.:9999"), "llm.example") },
  "ep first denied address decides": { code: "ep_address_changed", status: 409, message: "the name no longer resolves to loopback addresses only: save the endpoint again", sent: [] },
  "mcp first denied address decides": { code: "mcp_address_class_changed", status: 409, message: "the name no longer resolves to loopback addresses only: approve the server again", sent: [] },
  "ep IPv6 only name": { ok: 202, sent: sentTo("http://[::1]:9999/v1/models", EP_H("llm.example:9999"), "llm.example") },
  "mcp IPv6 only name": { ok: 202, sent: sentTo("http://[::1]:9999/v1/models", MCP_H("llm.example:9999"), "llm.example") },
  "ep IPv4 literal default port": { ok: 202, sent: sentTo("http://127.0.0.1:80/v1/models", EP_H("127.0.0.1")) },
  "mcp IPv4 literal default port": { ok: 202, sent: sentTo("http://127.0.0.1:80/v1/models", MCP_H("127.0.0.1")) },
  // a public target: the endpoint checks it against the self targets too, remote MCP does not
  "ep public self host": { code: "ep_self_target", status: 400, message: "piayn never connects to itself, DevTools, docker or a cloud's service address", sent: [] },
  "mcp public self host": { ok: 202, sent: sentTo("https://93.184.216.34:443/v1/models", MCP_H("api.example"), "api.example") },
  "ep public over http (before DNS)": { code: "ep_url_scheme", status: 400, message: "a public endpoint needs https://", sent: [] },
  "mcp public over http (before DNS)": { code: "mcp_url_scheme", status: 400, message: "a public MCP server needs https://", sent: [] },
};

// (Stage 7.6e, D399) An MCP server reached through an SSH host: the classes are the host's view (rangeClass: this box's
// own addresses are not loopback there), the names are resolved by the host (the helper; here a stub), and the self
// targets are this box's own non-loopback addresses on piayn's, the providers', DevTools' and docker's ports, and the
// service hosts on every port (the host's own loopback is the thing such a server is for).
describe("(Stage 7.6e) through an SSH host: classifyVia, pinVia, isSelfTargetVia", () => {
  const ownLan = refreshOwnAddresses().find((a) => !a.includes(":") && !a.startsWith("127."));
  const hex = (v4: string) => { const o = v4.split(".").map(Number); return [(o[0]! << 8) | o[1]!, (o[2]! << 8) | o[3]!].map((x) => x.toString(16)); };
  const nat64 = (v4: string) => `64:ff9b::${hex(v4).join(":")}`;
  const sixToFour = (v4: string) => `2002:${hex(v4).join(":")}::1`;
  const ans = (addrs: string[]) => async () => addrs;
  const reason = (e: unknown) => (e as Error).message;
  const r = (why: string) => new Error(why);
  test("classifyVia: an IP literal as it is (not resolved), a name by the host's answer; one class, none never; nothing, a failure or no answer in time: dns", async () => {
    const out = async (host: string, resolve: () => Promise<string[]>) => classifyVia(host, resolve, DNS_MS, r).then((x) => x.net, reason);
    let asked = 0;
    expect(await out("127.0.0.1", async () => { asked++; return []; })).toBe("loopback");
    expect(await out("::1", async () => { asked++; return []; })).toBe("loopback");
    expect(asked).toBe(0);
    expect(await out("mcp.lan", ans(["127.0.0.1", "::1"]))).toBe("loopback");
    expect(await out("mcp.lan", ans(["10.0.0.1", "fd00::1"]))).toBe("private");
    expect(await out("mcp.lan", ans(["100.64.0.9"]))).toBe("tailnet");
    expect(await out("mcp.example", ans(["8.8.8.8"]))).toBe("public");
    expect(await out("mcp.lan", ans(["8.8.8.8", "127.0.0.1"]))).toBe("mixed");
    expect(await out("mcp.lan", ans(["169.254.169.254"]))).toBe("never");
    expect(await out("mcp.lan", ans(["not-an-ip"]))).toBe("never");
    expect(await out("169.254.169.254", ans([]))).toBe("never");
    expect(await out("mcp.lan", ans([]))).toBe("dns");
    expect(await out("mcp.lan", async () => { throw new Error("helper down"); })).toBe("dns");
    expect(await out("mcp.lan", () => new Promise(() => {}))).toBe("dns");
    expect(await out("mcp.lan", (() => { throw new Error("at once"); }) as any)).toBe("dns");
    // more addresses than an answer may hold (32): no answer
    expect(await out("mcp.lan", ans(Array.from({ length: 33 }, (_, i) => `10.0.0.${i + 1}`)))).toBe("dns");
    expect(await out("mcp.lan", ans(Array.from({ length: 32 }, (_, i) => `10.0.0.${i + 1}`)))).toBe("private");
    // a zone: never (a forward takes none)
    expect(await out("mcp.lan", ans(["fd00::1%eth0"]))).toBe("never");
    // this box's own LAN address, seen from the host: its range's class, not loopback
    if (ownLan) expect(await out(ownLan, ans([]))).not.toBe("loopback");
  });
  test("pinVia: every address in the saved class, the one connected to (an IPv4 first); an IP literal checked itself", async () => {
    const out = async (host: string, net: any, resolve: () => Promise<string[]>) => pinVia(host, net, resolve, DNS_MS, r).catch(reason);
    expect(await out("127.0.0.1", "loopback", ans([]))).toBe("127.0.0.1");
    expect(await out("[::1]".slice(1, -1), "loopback", ans([]))).toBe("::1");
    expect(await out("10.0.0.1", "loopback", ans([]))).toBe("changed");
    expect(await out("::ffff:127.0.0.1", "loopback", ans([]))).toBe("never");
    expect(await out("mcp.lan", "loopback", ans(["::1", "127.0.0.1"]))).toBe("127.0.0.1");
    expect(await out("mcp.lan", "loopback", ans(["::1"]))).toBe("::1");
    expect(await out("mcp.lan", "loopback", ans(["127.0.0.1", "8.8.8.8"]))).toBe("name_changed");
    expect(await out("mcp.lan", "loopback", ans(["127.0.0.1", "169.254.169.254"]))).toBe("name_never");
    expect(await out("mcp.lan", "loopback", ans(["nope"]))).toBe("name_never");
    expect(await out("mcp.lan", "loopback", ans([]))).toBe("dns");
    expect(await out("mcp.lan", "loopback", () => new Promise(() => {}))).toBe("dns");
    if (ownLan) expect(await out(ownLan, "loopback", ans([]))).toBe("changed");
  });
  test("isSelfTargetVia: the host's loopback is allowed on every port; this box's own other addresses on the refused ports are not; the service hosts on any port", () => {
    const t = { ports: new Set([4321, 9222]), hosts: new Set(["100.100.100.100", "fd7a:115c:a1e0::53"]) };
    const rows: [string, number, boolean][] = [
      ["127.0.0.1", 4321, false], ["::1", 9222, false], ["10.9.9.9", 4321, false], ["8.8.8.8", 4321, false],
      ["100.100.100.100", 53, true], ["fd7a:115c:a1e0:0:0:0:0:53", 1, true], ["FD7A:115C:A1E0::53", 1, true],
      ...(ownLan ? [[ownLan, 4321, true], [ownLan, 9222, true], [ownLan, 4322, false]] as [string, number, boolean][] : []),
      // this box's IPv4 carried in a NAT64 or 6to4 address (a host behind DNS64 reaches it so), the service hosts too
      ...(ownLan ? [[nat64(ownLan), 4321, true], [sixToFour(ownLan), 4321, true], [nat64(ownLan), 4322, false]] as [string, number, boolean][] : []),
      [nat64("100.100.100.100"), 53, true], [nat64("10.9.9.9"), 4321, false],
    ];
    for (const [ip, port, want] of rows) expect([ip, port, isSelfTargetVia(ip, port, t)]).toEqual([ip, port, want]);
    // this box's own service ports (piayn's, DevTools, docker: `own`) are refused on the host's loopback too (a host whose
    // loopback reaches this box); the provider ports there are not
    const withOwn = { ...t, own: new Set([9222]) };
    for (const [ip, port, want] of [["127.0.0.1", 9222, true], ["::1", 9222, true], ["127.0.0.1", 4321, false], ["10.9.9.9", 9222, false]] as const) {
      expect([ip, port, isSelfTargetVia(ip, port, withOwn)]).toEqual([ip, port, want]);
    }
  });
});
