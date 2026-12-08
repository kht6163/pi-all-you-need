// The address rules (src/addresses.ts, Stage 6.3l: moved out of src/netproxy.ts): addressClass, isDeniedAddress,
// isOwnAddress, resolveChecked, which the server's egress (models.dev prices, saved endpoints, remote MCP) uses. Until
// Stage 6.4d (D351) this file was tests/unit-netproxy.test.ts and also tested the sandbox's egress proxy (proxy mode on a
// unix socket, the allowlist, direct connections and X11 from the sandbox's netns, the head deadline, request framing):
// those went with the proxy and the network mode.
// Run: bun test tests/unit-addresses.test.ts
import { describe, expect, test } from "bun:test";
import { addressClass, isDeniedAddress, isOwnAddress, rangeClass, refreshOwnAddresses, resolveChecked } from "../src/addresses.ts";
import { cleanEnv } from "./helpers/env.ts";

cleanEnv();

// Stage 3.7e (remote MCP, docs/mcp-design.md §4.2): the address classes. Public is exactly what isDeniedAddress allows
// (the egress rules: src/egress.ts, src/endpoints.ts, remote MCP).
describe("addressClass (remote MCP)", () => {
  const own = refreshOwnAddresses().find((a) => !a.includes(":") && !a.startsWith("127.")) ?? "127.0.0.1";
  const table: Array<[string, string]> = [
    ["127.0.0.1", "loopback"], ["127.255.0.9", "loopback"], ["::1", "loopback"], [own, "loopback"],
    ["100.64.0.1", "tailnet"], ["100.127.255.254", "tailnet"], ["100.100.100.100", "tailnet"], ["fd7a:115c:a1e0::53", "tailnet"], ["fd7a:115c:a1e0:ab12::1", "tailnet"],
    ["10.0.0.1", "private"], ["172.16.0.1", "private"], ["172.31.255.1", "private"], ["192.168.1.1", "private"], ["fc00::1", "private"], ["fd00::1", "private"],
    ["169.254.169.254", "never"], ["169.254.0.1", "never"], ["fe80::1", "never"], ["fe80::1%eth0", "never"], ["fec0::1", "never"],
    ["::ffff:127.0.0.1", "never"], ["::ffff:8.8.8.8", "never"], ["::8.8.8.8", "never"], ["0.0.0.0", "never"], ["::", "never"],
    ["224.0.0.1", "never"], ["239.1.1.1", "never"], ["255.255.255.255", "never"], ["240.0.0.1", "never"], ["ff02::1", "never"],
    ["192.0.2.1", "never"], ["198.51.100.1", "never"], ["203.0.113.1", "never"], ["198.18.0.1", "never"], ["2001:db8::1", "never"], ["3fff::1", "never"],
    ["192.0.0.1", "never"], ["192.88.99.1", "never"], ["100::1", "never"], ["2001:10::1", "never"], ["2001::1", "never"], ["64:ff9b:1::1", "never"],
    ["64:ff9b::7f00:1", "never"], ["64:ff9b::a00:1", "never"], ["2002:7f00:1::1", "never"], ["2002:c0a8:101::1", "never"],
    ["64:ff9b::808:808", "public"], ["2002:808:808::1", "public"], ["8.8.8.8", "public"], ["1.1.1.1", "public"], ["172.32.0.1", "public"], ["100.128.0.1", "public"],
    ["2606:4700::1111", "public"], ["2001:4860:4860::8888", "public"],
    ["not-an-ip", "never"], ["", "never"], ["1.2.3", "never"],
  ];
  test("the class table; public <=> !isDeniedAddress on every row (the egress rules byte for byte)", () => {
    for (const [ip, c] of table) {
      expect([ip, addressClass(ip)]).toEqual([ip, c]);
      expect([ip, addressClass(ip) === "public"]).toEqual([ip, !isDeniedAddress(ip)]);
    }
    expect(isOwnAddress(own)).toBe(true);
    expect(isOwnAddress("8.8.8.8")).toBe(false);
  });
  test("(Stage 7.6e) rangeClass: the class an SSH host sees (this box's own addresses are not loopback there): the table's answer for every other row, the ranges' for this box's own", () => {
    for (const [ip, c] of table) if (ip !== own) expect([ip, rangeClass(ip)]).toEqual([ip, c]);
    const byRange = (ip: string) => ip.startsWith("127.") ? "loopback" : /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ? "private" : /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip) ? "tailnet" : "public";
    for (const a of refreshOwnAddresses().filter((x) => !x.includes(":"))) expect([a, rangeClass(a)]).toEqual([a, byRange(a)]);
    // (the own IPv6 ones: ::1 stays loopback, the others are never loopback there)
    for (const a of refreshOwnAddresses().filter((x) => x.includes(":"))) expect([a, rangeClass(a) === "loopback"]).toEqual([a, a === "::1"]);
  });
  // (Stage 10.6g, D523) macOS gives lo0 fe80::1%lo0: the own set (zones dropped) held fe80::1, so any interface's fe80::1
  // (a LAN router's, often) was "loopback" and a remote MCP server saved as loopback could be one on the LAN. A
  // link-local address is never this box's own; the egress rules deny it by range as before.
  test("(Stage 10.6g, D523) link-local addresses are never this box's own (a Mac's lo0 fe80::1): never, still denied; its other addresses stay loopback", () => {
    const at = (address: string, family: "IPv4" | "IPv6", scopeid?: number) => ({ address, family, netmask: "", mac: "00:00:00:00:00:00", internal: false, cidr: null, ...(scopeid !== undefined ? { scopeid } : {}) });
    const mac = { lo0: [at("127.0.0.1", "IPv4"), at("::1", "IPv6", 0), at("fe80::1", "IPv6", 1)], en0: [at("fe80::1c2b:3cff:fe4d:5e6f", "IPv6", 4), at("169.254.10.20", "IPv4"), at("192.168.77.20", "IPv4"), at("2606:4700::77", "IPv6", 0)] };
    try {
      expect(refreshOwnAddresses(mac as any).sort()).toEqual(["127.0.0.1", "192.168.77.20", "2606:4700::77", "::1"]);
      for (const ip of ["fe80::1", "FE80::1", "fe80::1%lo0", "fe80::1%en0", "fe80::1c2b:3cff:fe4d:5e6f", "169.254.10.20"]) {
        expect([ip, isOwnAddress(ip), addressClass(ip), isDeniedAddress(ip)]).toEqual([ip, false, "never", true]);
      }
      for (const ip of ["192.168.77.20", "2606:4700::77"]) expect([ip, isOwnAddress(ip), addressClass(ip), isDeniedAddress(ip)]).toEqual([ip, true, "loopback", true]);
      expect(rangeClass("192.168.77.20")).toBe("private");
    } finally { refreshOwnAddresses(); }
    expect(isOwnAddress("192.168.77.20")).toBe(refreshOwnAddresses().includes("192.168.77.20"));
  });
  test("resolveChecked: the default check is unchanged; an allow predicate replaces it", async () => {
    const lk = (addrs: string[]) => async () => addrs.map((a) => ({ address: a, family: a.includes(":") ? 6 : 4 }));
    expect(await resolveChecked("x.test", lk(["127.0.0.1"]) as any)).toEqual({ ok: false, reason: "denied address 127.0.0.1" });
    expect(await resolveChecked("x.test", lk(["8.8.8.8"]) as any)).toEqual({ ok: true, ip: "8.8.8.8", family: 4 });
    expect(await resolveChecked("127.0.0.1")).toEqual({ ok: false, reason: "denied address 127.0.0.1" });
    const loop = (ip: string) => addressClass(ip) === "loopback";
    expect(await resolveChecked("x.test", lk(["::1", "127.0.0.1"]) as any, 5000, loop)).toEqual({ ok: true, ip: "127.0.0.1", family: 4 });
    expect(await resolveChecked("x.test", lk(["127.0.0.1", "8.8.8.8"]) as any, 5000, loop)).toEqual({ ok: false, reason: "denied address 8.8.8.8" });
    expect(await resolveChecked("127.0.0.1", undefined, 5000, loop)).toEqual({ ok: true, ip: "127.0.0.1", family: 4 });
    expect(await resolveChecked("x.test", (() => new Promise(() => {})) as any, 30, loop)).toEqual({ ok: false, reason: "dns timeout" });
  });
});
