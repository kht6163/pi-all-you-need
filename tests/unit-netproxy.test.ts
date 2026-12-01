// Sandbox network isolation: proxy mode on a unix socket, allowlist, direct connections and X11 blocked, DNS checks.
// Tests that need the public internet run only with PIAYN_TEST_NET=1 (scripts/qa.sh sets it).
// Run: bun test tests/unit-netproxy.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and sandbox).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAllowlist, HEAD_DEADLINE_MS, startProxy, upstreamHead } from "../src/netproxy.ts";
import { addressClass, isDeniedAddress, isOwnAddress, refreshOwnAddresses, resolveChecked } from "../src/addresses.ts";
import { writeSandboxShell } from "../src/sandbox.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { testSandbox } from "./helpers/sandbox.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_NET, PIAYN_TEST_PORT and PIAYN_BWRAP are taken
// from the caller; ambient provider credentials are removed.
cleanEnv();

const tmp = tmpHome("piayn-qa-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// A sandbox exactly like the server's (tests/helpers/sandbox.ts): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { ws, runDir, sandbox } = await testSandbox(tmp);

// Network isolation: a sandbox in proxy mode, with the real proxy on a unix socket.
// Tests that need the public internet (DNS + HTTPS to registry.npmjs.org, example.com, github.com) run only with
// PIAYN_TEST_NET=1 (scripts/qa.sh sets it); everything else passes offline.
const netTest = process.env.PIAYN_TEST_NET === "1" ? test : test.skip;
describe("sandbox network", async () => {
  const nrun = join(tmp, "netrun");
  mkdirSync(join(nrun, "pg"), { recursive: true });
  const sock = join(nrun, "proxy.sock");
  const proxyLog: string[] = [];
  const denials: Array<[string, string]> = [];
  const proxy: any = await startProxy(sock, (l) => proxyLog.push(l), { onDeny: (t, why) => denials.push([t, why]) });
  afterAll(() => proxy.close());
  const nsh = writeSandboxShell(nrun, join(nrun, "pg"), { workspace: ws, net: "proxy", proxySocket: sock, runDir: nrun });
  const offsh = writeSandboxShell(join(nrun, "off"), join(nrun, "pg"), { workspace: ws, net: "off", runDir: join(nrun, "off") });
  // Async spawns: the proxy runs in this process, so the event loop must keep turning while curl runs.
  const run = async (shell: string, cmd: string) => {
    const p = Bun.spawn([shell, "-c", cmd], { stdout: "pipe", stderr: "pipe" });
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    await p.exited;
    return o + e;
  };
  const code = async (shell: string, args: string) => (await run(shell, `curl -sS -m 8 -o /dev/null -w '%{http_code}' ${args} 2>/dev/null; echo " rc=$?"`)).trim();
  const ownIps = Object.values((await import("node:os")).networkInterfaces()).flat().filter((a: any) => a && !a.internal).map((a: any) => a.address as string);
  // This box's Tailscale IPv4 (where CLIProxyAPI usually listens), else any CGNAT address: denied either way, no IP hardcoded.
  const tsIp = ownIps.find((a) => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a)) ?? "100.100.100.100";

  test("direct connections (no proxy) cannot reach host services: Docker 2375, DevTools 9228, CLIProxyAPI, own IPs", async () => {
    for (const t of ["127.0.0.1:2375", "127.0.0.1:9228", `${tsIp}:8317`, ...ownIps.filter((a) => !a.includes(":")).map((a) => `${a}:2375`)]) {
      const out = await code(nsh, `--noproxy '*' http://${t}/`);
      expect(out).toMatch(/^000 rc=(7|28)/);
    }
  }, 90000);
  test("X11 abstract socket is unreachable (separate netns); reachable on the host", async () => {
    const py = (s: string) => `python3 -c "import socket;s=socket.socket(socket.AF_UNIX);s.settimeout(2);s.connect('\\0/tmp/.X11-unix/${s}');print('CONNECTED')" 2>&1 | tail -1`;
    const host = Bun.spawnSync(["bash", "-c", py("X1")]).stdout.toString();
    // Control: the box's X server is reachable from the host netns. Skipped (logged) when there is none, e.g. when the
    // whole test run is itself inside an offline network namespace.
    if (!host.includes("CONNECTED")) console.log("X11 control skipped: no X server reachable from this netns");
    expect(await run(nsh, py("X1"))).not.toContain("CONNECTED");
    expect(await run(nsh, py("X11"))).not.toContain("CONNECTED");
  }, 90000);
  test("through the proxy: loopback, CGNAT, private, own IPs and names resolving to them are denied", async () => {
    const targets = ["http://127.0.0.1:2375/", "http://127.0.0.1:9228/json", "http://127.0.0.1/", `http://${tsIp}:8317/`, `http://${tsIp}/`,
      "https://127.0.0.1/", `https://${tsIp}/`, "http://localhost/", "https://localhost/", "http://localtest.me/", "https://localtest.me/",
      "http://[::1]/", "https://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "http://192.168.1.1/", "http://224.0.0.1/",
      ...ownIps.map((a) => (a.includes(":") ? `http://[${a.split("%")[0]}]/` : `http://${a}/`))];
    for (const t of targets) {
      const out = await code(nsh, t);
      expect([t, out]).toEqual([t, expect.stringMatching(/^(403|400|000) /)]);
    }
  }, 90000);
  test("CONNECT :80 is allowed only under the same IP rules (internal targets still denied)", async () => {
    const r1 = await raw("CONNECT 127.0.0.1:80 HTTP/1.1\r\nHost: 127.0.0.1:80\r\n\r\n");
    const r2 = await raw("CONNECT localhost:80 HTTP/1.1\r\nHost: localhost:80\r\n\r\n");
    const r3 = await raw(`CONNECT ${tsIp}:80 HTTP/1.1\r\nHost: ${tsIp}:80\r\n\r\n`);
    for (const r of [r1, r2, r3]) expect(r.split("\r\n")[0]).toBe("HTTP/1.1 403 Forbidden");
    expect(proxyLog.some((l) => l.includes("deny localhost:80") && l.includes("denied address"))).toBe(true);
    expect(denials.some(([t, why]) => t.includes("localhost:80") && why === "denied address")).toBe(true); // server.log summary: no IP
  }, 30000);
  test("CONNECT to a non-443 port is denied (e.g. :22, :8443, :2375)", async () => {
    for (const t of ["https://example.com:8443/", "https://github.com:22/", "https://registry.npmjs.org:2375/"]) {
      expect(await code(nsh, t)).toMatch(/^000 /);
    }
    expect(proxyLog.some((l) => l.includes("CONNECT only to ports 443 and 80"))).toBe(true);
  }, 90000);
  netTest("public HTTPS works through the proxy: registry.npmjs.org, example.com; npm metadata fetch", async () => {
    expect(await code(nsh, "https://registry.npmjs.org/left-pad")).toBe("200 rc=0");
    expect(await code(nsh, "https://example.com/")).toBe("200 rc=0");
    const meta = await run(nsh, "curl -sS -m 15 https://registry.npmjs.org/left-pad/latest");
    expect(meta).toContain('"name":"left-pad"');
  }, 90000);
  // Raw requests straight to the proxy's unix socket.
  const raw = (payload: string | string[], waitMs = 3000, socket = sock) => new Promise<string>((resolve) => {
    const c = (require("node:net") as typeof import("node:net")).connect(socket);
    let out = "";
    const done = () => resolve(out);
    c.on("data", (d) => (out += d.toString("latin1")));
    c.on("close", done);
    c.on("error", done);
    c.on("connect", async () => {
      for (const p of Array.isArray(payload) ? payload : [payload]) { c.write(p); await Bun.sleep(5); }
    });
    setTimeout(() => { c.destroy(); }, waitMs);
  });
  test("request smuggling / framing: TE+CL, TE, bare LF, oversized cumulative head are rejected", async () => {
    const te_cl = await raw("POST http://example.com/ HTTP/1.1\r\nHost: example.com\r\nTransfer-Encoding: chunked\r\nContent-Length: 4\r\n\r\n0\r\n\r\n");
    const te = await raw("POST http://example.com/ HTTP/1.1\r\nHost: example.com\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n");
    const lf = await raw("GET http://example.com/ HTTP/1.1\nHost: example.com\r\n\r\n");
    const lf2 = await raw("GET http://example.com/ HTTP/1.1\r\nHost: example.com\nX: y\r\n\r\n");
    const big = await raw(Array.from({ length: 40 }, (_, i) => (i === 0 ? "GET http://example.com/ HTTP/1.1\r\n" : `X-Pad-${i}: ${"a".repeat(500)}\r\n`)));
    for (const [name, r] of [["TE+CL", te_cl], ["TE", te], ["bare LF", lf], ["bare LF in header", lf2], ["17KB head in 40 chunks", big]] as const) {
      expect([name, r.split("\r\n")[0]]).toEqual([name, "HTTP/1.1 400 Bad Request"]);
    }
    expect(proxyLog.some((l) => l.includes("both Transfer-Encoding and Content-Length"))).toBe(true);
    expect(proxyLog.some((l) => l.includes("bare LF"))).toBe(true);
  }, 30000);
  test("deny responses are generic: no resolved IP, no reason (details only in the log)", async () => {
    const r1 = await raw("CONNECT localtest.me:443 HTTP/1.1\r\nHost: localtest.me:443\r\n\r\n");
    const r2 = await raw("GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\n\r\n");
    for (const r of [r1, r2]) {
      expect(r).toContain("403 Forbidden");
      expect(r).toContain("destination not allowed");
      expect(r).not.toMatch(/::1|127\.0\.0\.1|denied address/);
    }
    expect(proxyLog.some((l) => l.includes("denied address ::1") || l.includes("denied address 127.0.0.1"))).toBe(true);
  }, 30000);
  // (Stage 5.4e) not 10 s of waiting: a proxy of the test's own with a 300 ms deadline (headDeadlineMs, in-process
  // only) cuts its client off no earlier than that, while the same client of the server's proxy (HEAD_DEADLINE_MS) is
  // still open then, or closed no earlier than 10 s (timers do not fire early: a lower bound, whatever the load)
  test("head deadline: a client that never finishes its head is cut off after 10 s (HEAD_DEADLINE_MS; 300 ms on a proxy given that)", async () => {
    expect(HEAD_DEADLINE_MS).toBe(10_000);
    // (no product code passes another deadline: only src/netproxy.ts names the option)
    const named = [...new Bun.Glob("src/**/*.ts").scanSync(ROOT)].filter((f) => readFileSync(join(ROOT, f), "utf8").includes("headDeadlineMs"));
    expect(named).toEqual(["src/netproxy.ts"]);
    const net = require("node:net") as typeof import("node:net");
    const quickSock = join(nrun, "proxy-quick.sock");
    const quick: any = await startProxy(quickSock, () => {}, { headDeadlineMs: 300 });
    const open = (socket: string) => {
      const t0 = performance.now(), c = net.connect(socket), o = { c, out: "", closedAt: 0 };
      c.on("data", (d) => (o.out += d.toString("latin1")));
      c.on("close", () => (o.closedAt = performance.now() - t0));
      c.on("error", () => {});
      c.on("connect", () => c.write("GET http://example.com/ HTTP/1.1\r\nHost: exa"));
      return o;
    };
    const dflt = open(sock), q = open(quickSock);
    try {
      for (const end = performance.now() + 10_000; !q.closedAt && performance.now() < end; ) await Bun.sleep(20); // (a hang's bound)
      console.log(`head deadline: the 300 ms proxy closed after ${Math.round(q.closedAt)}ms; the server's proxy ${dflt.closedAt ? `closed after ${Math.round(dflt.closedAt)}ms` : "still open"}`);
      expect(q.closedAt).toBeGreaterThanOrEqual(295);
      expect(dflt.closedAt === 0 || dflt.closedAt >= HEAD_DEADLINE_MS - 5).toBe(true);
      for (const o of [q, dflt]) expect(o.out).not.toContain("200");
    } finally {
      dflt.c.destroy();
      quick.close();
    }
  }, 30000);
  test("plain HTTP: Host is rewritten to the target; hop-by-hop/proxy/TE headers dropped", () => {
    const head = upstreamHead("GET", new URL("http://example.com/a?b=1"), "HTTP/1.1", ["Host: internal.evil", "Proxy-Authorization: x", "Connection: keep-alive", "Accept: */*"]);
    expect(head).toBe("GET /a?b=1 HTTP/1.1\r\nHost: example.com\r\nAccept: */*\r\nConnection: close\r\n\r\n");
  });
  test("allowlist file: trailing dots, *.suffix rules, unparseable lines warned (offline)", () => {
    const f = join(nrun, "allow-parse.txt");
    writeFileSync(f, "# c\nExample.COM.\n*.npmjs.org.\n127.0.0.1\nnot a host\n*.\nhttps://x.com/\nfoo..bar\n[::1]\n");
    const warns: string[] = [];
    const l = createAllowlist(f, (w) => warns.push(w));
    const got = Object.fromEntries(["example.com", "example.com.", "EXAMPLE.com", "registry.npmjs.org", "registry.npmjs.org.", "npmjs.org", "www.example.com", "127.0.0.1", "::1", "[::1]"].map((h) => [h, l.allows(h)]));
    console.log(`allowlist parse: ${JSON.stringify(got)} warnings=${warns.length}`);
    expect(got).toEqual({ "example.com": true, "example.com.": true, "EXAMPLE.com": true, "registry.npmjs.org": true, "registry.npmjs.org.": true,
      "npmjs.org": false, "www.example.com": false, "127.0.0.1": true, "::1": true, "[::1]": true } as any);
    expect(l.size()).toBe(4);
    expect(warns.length).toBe(4);
    expect(warns.join("\n")).toMatch(/:5: ignoring unparseable entry "not a host"/);
  });
  test("(Stage 6.2l, D345) an unparseable entry's warning: masked whole before its 80-character cut (a URL password across it showed its start)", async () => {
    const { maskAll } = await import("../src/mask.ts");
    const f = join(nrun, "allow-62l.txt");
    const entry = `https://${"u".repeat(60)}:pw-Zq81-Xc47-Lv20@host.example`; // (the log's own maskAll runs on the warning)
    writeFileSync(f, `${entry}\n`);
    const warns: string[] = [];
    createAllowlist(f, (w) => warns.push(maskAll(w))).allows("x.example");
    expect([warns.length, warns[0]!.includes("pw-Zq"), warns[0]!.includes("ignoring unparseable entry")]).toEqual([1, false, true]);
  });
  test("allowlist mode offline: unlisted and listed-internal targets blocked", async () => {
    const listFile = join(nrun, "allow-off.txt");
    writeFileSync(listFile, "127.0.0.1\nlocalhost.\n");
    const list = createAllowlist(listFile);
    const asock = join(nrun, "allow-off.sock");
    const alog: string[] = [];
    const aproxy: any = await startProxy(asock, (l) => alog.push(l), { allowHost: (h) => list.allows(h) });
    const ash = writeSandboxShell(join(nrun, "allow-off"), join(nrun, "pg"), { workspace: ws, net: "allowlist", proxySocket: asock, runDir: join(nrun, "allow-off") });
    for (const u of ["http://127.0.0.1/", "http://localhost/", "https://localhost./", "https://unlisted.invalid/"]) expect([u, await code(ash, u)]).toEqual([u, expect.stringMatching(/^(403|000) /)]);
    expect(alog.some((l) => l.includes("host not in allowlist") && l.includes("unlisted.invalid"))).toBe(true);
    expect(alog.some((l) => l.includes("localhost") && l.includes("denied address"))).toBe(true);
    // CONNECT :80 is refused in allowlist mode even for a listed host (Host swapping inside the tunnel); :443 is not
    writeFileSync(listFile, "example.com\n");
    const c80 = await raw("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n", 3000, asock);
    expect(c80.split("\r\n")[0]).toBe("HTTP/1.1 403 Forbidden");
    expect(alog.some((l) => l.includes("example.com:80") && l.includes("CONNECT :80 refused in allowlist mode"))).toBe(true);
    expect(alog.some((l) => l.includes("example.com:443") && l.includes("CONNECT :80 refused"))).toBe(false);
    aproxy.close();
  }, 60000);
  test("proxy mode: CONNECT :80 is not refused for the port (only the IP rules apply)", async () => {
    await raw("CONNECT localhost:80 HTTP/1.1\r\nHost: localhost:80\r\n\r\n");
    expect(proxyLog.some((l) => l.includes("CONNECT :80 refused"))).toBe(false);
    expect(proxyLog.some((l) => l.includes("deny localhost:80") && l.includes("denied address"))).toBe(true);
  }, 30000);
  netTest("CONNECT :80 to a public host: proxy mode 200, allowlist mode 403; node fetch http:// works in both", async () => {
    const ok = await raw("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n", 6000);
    expect(ok.split("\r\n")[0]).toMatch(/^HTTP\/1\.1 200/);
    const listFile = join(nrun, "allow80.txt");
    writeFileSync(listFile, "example.com\n");
    const list = createAllowlist(listFile);
    const asock = join(nrun, "allow80.sock");
    const alog: string[] = [];
    const aproxy: any = await startProxy(asock, (l) => alog.push(l), { allowHost: (h) => list.allows(h) });
    const bad = await raw("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n", 3000, asock);
    expect(bad.split("\r\n")[0]).toBe("HTTP/1.1 403 Forbidden");
    const ash = writeSandboxShell(join(nrun, "allow80"), join(nrun, "pg"), { workspace: ws, net: "allowlist", proxySocket: asock, runDir: join(nrun, "allow80") });
    const js = `node -e 'fetch("http://example.com/").then(r=>console.log("status",r.status)).catch(e=>console.log("fail"))' 2>&1`;
    const viaForward = await run(ash, js);
    const tunnelled = await code(ash, "-p http://example.com/"); // curl -p forces a CONNECT tunnel for http://
    console.log(`allowlist http: node fetch=${viaForward.trim()} curl CONNECT:80=${tunnelled}`);
    expect(viaForward).toContain("status 200");
    expect(tunnelled).toMatch(/^(403|000) /);
    aproxy.close();
  }, 90000);
  netTest("allowlist mode: listed host 200, unlisted blocked, listed internal names/IPs still blocked", async () => {
    const listFile = join(nrun, "allow.txt");
    writeFileSync(listFile, "# test list\nexample.com\n*.npmjs.org\n127.0.0.1\nlocaltest.me  # resolves to ::1\n");
    const list = createAllowlist(listFile);
    const asock = join(nrun, "allow.sock");
    const alog: string[] = [];
    const aproxy: any = await startProxy(asock, (l) => alog.push(l), { allowHost: (h) => list.allows(h) });
    const ash = writeSandboxShell(join(nrun, "allow"), join(nrun, "pg"), { workspace: ws, net: "allowlist", proxySocket: asock, runDir: join(nrun, "allow") });
    const results: Record<string, string> = {};
    for (const u of ["https://example.com/", "https://registry.npmjs.org/left-pad", "https://npmjs.org/", "https://github.com/", "https://www.example.com/", "http://127.0.0.1/", "https://localtest.me/"]) {
      results[u] = await code(ash, u);
    }
    console.log(`allowlist: ${JSON.stringify(results)}`);
    expect(results["https://example.com/"]).toBe("200 rc=0");
    expect(results["https://registry.npmjs.org/left-pad"]).toBe("200 rc=0");
    for (const u of ["https://npmjs.org/", "https://github.com/", "https://www.example.com/", "http://127.0.0.1/", "https://localtest.me/"]) expect(results[u]).toMatch(/^(403|000) /);
    expect(alog.some((l) => l.includes("host not in allowlist"))).toBe(true);
    expect(alog.some((l) => l.includes("localtest.me") && l.includes("denied address"))).toBe(true); // listed, still IP-denied
    // edits take effect without a restart
    writeFileSync(listFile, "github.com\n");
    expect(await code(ash, "https://github.com/")).toMatch(/^(200|301|302) rc=0/);
    expect(await code(ash, "https://example.com/")).toMatch(/^(403|000) /);
    aproxy.close();
  }, 90000);
  netTest("node (v20) fetch uses the proxy via the preload; npm works; internal targets stay blocked", async () => {
    const js = (u: string) => `node -e 'fetch("${u}").then(r=>console.log("status",r.status)).catch(e=>console.log("fail"))' 2>&1`;
    const ok = await run(nsh, js("https://registry.npmjs.org/left-pad"));
    const okHttp = await run(nsh, js("http://example.com/"));
    expect(okHttp).toContain("status 200"); // http:// goes through the plain forward path (proxyTunnel: false)
    const bad1 = await run(nsh, js("http://127.0.0.1:2375/version"));
    const bad2 = await run(nsh, js("https://localtest.me/"));
    const npmv = await run(nsh, "NPM_CONFIG_UPDATE_NOTIFIER=false npm view --no-update-notifier left-pad version 2>&1 | tail -1");
    console.log(`node fetch: registry=${ok.trim()} docker=${bad1.trim()} localtest=${bad2.trim()} npm view=${npmv.trim()}`);
    expect(ok).toContain("status 200");
    expect(ok).not.toContain("experimental");
    expect(bad1.trim()).toMatch(/^(fail|status 403)$/); // http:// goes through the forward path: the proxy answers 403
    expect(denials.some(([t]) => t.includes("127.0.0.1:2375"))).toBe(true); // the 403 came from the proxy, not Docker
    expect(bad2.trim()).toBe("fail");
    expect(npmv.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  }, 90000);
  test("network off: no proxy, nothing reachable", async () => {
    expect((await run(offsh, "echo ${HTTPS_PROXY:-none}")).trim()).toBe("none");
    expect(await code(offsh, "https://registry.npmjs.org/")).toMatch(/^000 /);
  }, 90000);
});

// Stage 3.7e (remote MCP, docs/mcp-design.md §4.2): the address classes. Public is exactly what the sandbox proxy allows.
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
  test("the class table; public <=> !isDeniedAddress on every row (the sandbox proxy's policy byte for byte)", () => {
    for (const [ip, c] of table) {
      expect([ip, addressClass(ip)]).toEqual([ip, c]);
      expect([ip, addressClass(ip) === "public"]).toEqual([ip, !isDeniedAddress(ip)]);
    }
    expect(isOwnAddress(own)).toBe(true);
    expect(isOwnAddress("8.8.8.8")).toBe(false);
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
