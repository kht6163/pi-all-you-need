// Stage 1.8: auth off by default; bind policy, peer / Host / Origin / Content-Type checks; --auth token keeps login.
// Run: bun test tests/unit-auth.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { maskExec } from "../src/mask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { piaynCli, piaynCliAsync, startServer, TEST_PROJECT, waitLog } from "./helpers/server.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

// Port for the `cli(["serve", ...])` checks that are refused before they serve: PIAYN_TEST_PORT if set, else 0, which
// probes no port (a picked one could be taken by a parallel test worker, and the refusal would turn into exit 4).
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || 0;
// Port for startServer: PIAYN_TEST_PORT pins it (scripts/qa.sh); otherwise none, so startServer picks a free port and
// picks again when another process takes it first (exit 4). A running server's port is s.port.
const SRV_PORT = process.env.PIAYN_TEST_PORT ? TEST_PORT : undefined;
const tmp = tmpHome("piayn-qa-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const cli = (args: string[], env: Record<string, string | undefined> = {}) => piaynCli(args, env, tmp);
/** cli, not blocking: several refusals start at once (Stage 4.7v: one after another, ten CLI starts under load took the
 *  whole 5 s of a test; each loads the server's modules before it refuses). */
const cliAsync = (args: string[], env: Record<string, string | undefined> = {}) => piaynCliAsync(args, env, tmp);
// Every server test home gets TEST_PROJECT (startServer seedProject) and sessions are created in it (PJ).
const PJ = JSON.stringify({ projectId: TEST_PROJECT });
const J = { "content-type": "application/json" };

describe("Stage 1.8 (auth off by default; bind/peer/Host/Origin/Content-Type checks; --auth token keeps login)", () => {
  const PORT = TEST_PORT; // the refused `serve` runs; a started server's own port is s.port
  const TS_IP = Object.values(require("node:os").networkInterfaces() as Record<string, any[]>).flat().find((a: any) => a?.family === "IPv4" && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address))?.address as string | undefined;
  const OTHER_IP = Object.values(require("node:os").networkInterfaces() as Record<string, any[]>).flat().find((a: any) => a?.family === "IPv4" && !a.internal && !/^100\./.test(a.address))?.address as string | undefined;

  test("--auth / PIAYN_AUTH parsing: default off, none is an alias, anything else exits 2", async () => {
    const { parseAuthMode } = await import("../src/serve-settings.ts"); // (Stage 10.6ad: not the whole server in this file)
    expect([parseAuthMode(undefined), parseAuthMode(""), parseAuthMode("off"), parseAuthMode("none"), parseAuthMode("OFF"), parseAuthMode("token")]).toEqual(["off", "off", "off", "off", "off", "token"]);
    expect(() => parseAuthMode("basic")).toThrow('--auth must be "off" or "token"');
    const h = join(tmp, "auth-parse");
    const r = cli(["serve", "--home", h, "--auth", "password"]);
    expect([r.code, r.out.includes('--auth must be "off" or "token" (got password)')]).toEqual([2, true]);
    const r2 = cli(["serve", "--home", h], { PIAYN_AUTH: "yes" });
    expect([r2.code, r2.out.includes("(got yes)")]).toEqual([2, true]);
  });

  test("addrClass: loopback / Tailscale incl. IPv4-mapped peers; everything else undefined", async () => {
    const { addrClass } = await import("../src/bind.ts");
    const cases: Array<[string, string | undefined]> = [
      ["127.0.0.1", "loopback"], ["127.255.0.9", "loopback"], ["::1", "loopback"], ["0:0:0:0:0:0:0:1", "loopback"], ["::ffff:127.0.0.1", "loopback"], ["::ffff:7f00:1", "loopback"],
      ["100.64.0.0", "tailscale"], ["100.101.102.103", "tailscale"], ["100.127.255.255", "tailscale"], ["::ffff:100.101.102.103", "tailscale"],
      ["fd7a:115c:a1e0::b737:a722", "tailscale"], ["fd7a:115c:a1e0:ffff::1", "tailscale"],
      ["100.63.255.255", undefined], ["100.128.0.0", undefined], ["10.0.0.1", undefined], ["172.16.0.1", undefined], ["192.168.1.1", undefined],
      ["169.254.1.1", undefined], ["8.8.8.8", undefined], ["::ffff:10.0.0.1", undefined], ["fd7a:115c:a1e1::1", undefined], ["fc00::1", undefined],
      ["fe80::1", undefined], ["2001:4860:4860::8888", undefined], ["::", undefined], ["0.0.0.0", undefined], ["localhost", undefined], ["?", undefined],
    ];
    expect(cases.map(([h]) => [h, addrClass(h)])).toEqual(cases);
    expect(addrClass("::ffff:127.0.0.1", false)).toBeUndefined(); // bind addresses: mapped spellings are not accepted
  });

  test("bind policy: auth off allows only loopback/Tailscale literals (and localhost); token mode as in 1.7", async () => {
    const { bindRefusal } = await import("../src/bind.ts");
    const allowOff = ["127.0.0.1", "127.5.6.7", "::1", "[::1]", "localhost", "LOCALHOST", "100.64.0.1", "100.101.102.103", "100.127.255.254", "fd7a:115c:a1e0::1", "fd7a:115c:a1e0::b737:a722"];
    for (const h of allowOff) expect([h, bindRefusal(h, "off", "")]).toEqual([h, undefined]);
    const denyOff: Array<[string, string]> = [
      ["0.0.0.0", "binds all interfaces"], ["::", "binds all interfaces"], ["", "binds all interfaces"],
      ["8.8.8.8", "public or non-local"], ["2001:4860:4860::8888", "public or non-local IPv6"],
      ["10.0.0.5", "private LAN"], ["172.16.1.1", "private LAN"], ["172.31.255.1", "private LAN"], ["192.168.1.10", "private LAN"],
      ["169.254.1.1", "link-local"], ["fe80::1", "link-local IPv6"], ["fc00::1", "unique-local"], ["fd00::1", "unique-local"], ["fd7a:115c:a1e1::1", "unique-local"],
      ["100.63.255.255", "public or non-local"], ["100.128.0.1", "public or non-local"], ["::ffff:127.0.0.1", "IPv4-mapped"],
      ["my-box.example-tailnet.ts.net", "a hostname"], ["tailscale-host.example", "a hostname"], ["127.1", "a hostname"],
    ];
    for (const [h, why] of denyOff) {
      const r = bindRefusal(h, "off", "") ?? "";
      expect([h, r.includes(why), r.includes("--auth token") || r.includes("all interfaces")]).toEqual([h, true, true]);
    }
    // A hostname is refused even when it resolves to an allowed address (decision: no DNS at bind time).
    expect(bindRefusal("localhost.", "off", "")).toContain("a hostname");
    // Token mode: loopback or any Tailscale literal (no fixed IP), or PIAYN_ALLOW_HOST; wildcards never.
    for (const h of ["127.0.0.1", "::1", "[::1]", "localhost", "100.101.102.103", "100.100.1.2", "100.64.0.1", "fd7a:115c:a1e0::1"]) expect([h, bindRefusal(h, "token", "")]).toEqual([h, undefined]);
    expect(bindRefusal("100.128.0.1", "token", "")).toContain("PIAYN_ALLOW_HOST");
    expect(bindRefusal("10.0.0.5", "token", "")).toContain("PIAYN_ALLOW_HOST");
    expect(bindRefusal("10.0.0.5", "token", "10.0.0.5")).toBeUndefined();
    expect(bindRefusal("10.0.0.5", "off", "10.0.0.5")).toContain("private LAN"); // PIAYN_ALLOW_HOST cannot open LAN without login
    expect(bindRefusal("0.0.0.0", "token", "")).toContain("binds all interfaces");
    expect(bindRefusal("::", "token", "")).toContain("binds all interfaces");
  });

  // (Stage 4.7v) ten CLI starts, at once; bounded for that work (one start under 3-4 full suites took over a second)
  test("serve refuses 0.0.0.0 / :: / LAN / public / non-Tailscale / hostnames with auth off (exit != 0, clear reason)", async () => {
    const h = join(tmp, "bind-cli");
    const hosts = [["0.0.0.0", "binds all interfaces"], ["::", "binds all interfaces"], ["192.168.1.10", "private LAN"], ["10.1.2.3", "private LAN"], ["8.8.8.8", "public"], ["100.128.0.1", "public"], ["fd7a:115c:a1e1::1", "unique-local"], ["my-box.example-tailnet.ts.net", "a hostname"]] as const;
    const [env, tok, ...each] = await Promise.all([
      cliAsync(["serve", "--home", h, "--host", "192.168.1.10", "--port", String(PORT)], { PIAYN_STUB: "1", PIAYN_AUTH: "none", PIAYN_ALLOW_HOST: "192.168.1.10" }),
      // token mode with a LAN IP: allowed only through PIAYN_ALLOW_HOST (as in 1.7); without it, refused
      cliAsync(["serve", "--home", h, "--host", "192.168.1.10", "--port", String(PORT), "--auth", "token"], { PIAYN_STUB: "1" }),
      ...hosts.map(([host]) => cliAsync(["serve", "--home", h, "--host", host, "--port", String(PORT)], { PIAYN_STUB: "1" })),
    ]);
    expect(hosts.map(([host], i) => [host, each[i]!.code !== 0, each[i]!.out.includes(hosts[i]![1]), each[i]!.out.includes("    at ")])).toEqual(hosts.map(([host]) => [host, true, true, false]));
    expect([env!.code !== 0, env!.out.includes("without login (auth off)")]).toEqual([true, true]);
    expect([tok!.code !== 0, tok!.out.includes("PIAYN_ALLOW_HOST")]).toEqual([true, true]);
  }, 30_000);

  test("auth off: opens without login (no token ever created), no cookie, no lockout; Host/Origin/Content-Type checks", async () => {
    const h = join(tmp, "s18-off");
    const s = await startServer({ home: h, host: "127.0.0.1", port: SRV_PORT, seedProject: true });
    try {
      const B = s.base, O = { origin: B };
      expect(existsSync(join(h, "data", "auth.json"))).toBe(false);
      const idx = await fetch(`${B}/`);
      expect(idx.status).toBe(200);
      const me = await fetch(`${B}/api/me`);
      expect([me.status, (await me.json()).auth, me.headers.get("set-cookie")]).toEqual([200, "off", null]);
      const created = await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...O, ...J }, body: PJ });
      expect([created.status, created.headers.get("set-cookie")]).toEqual([201, null]);
      const id = (await created.json()).id;
      const sent = await fetch(`${B}/api/sessions/${id}/messages`, { method: "POST", headers: { ...O, ...J }, body: JSON.stringify({ text: "hello" }) });
      expect(sent.status).toBe(202);
      expect((await fetch(`${B}/api/sessions`)).status).toBe(200);
      expect((await fetch(`${B}/api/login`, { method: "POST", headers: { ...O, ...J }, body: "{}" })).status).toBe(404);
      // no lockout: Bearer headers are ignored with auth off
      const codes: number[] = [];
      for (let i = 0; i < 7; i++) codes.push((await fetch(`${B}/api/sessions`, { headers: { authorization: "Bearer wrong" } })).status);
      expect(codes).toEqual([200, 200, 200, 200, 200, 200, 200]);
      // cross-site: foreign / missing / null Origin on POST -> 403
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { origin: "http://evil.example", ...J } })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: J })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { origin: "null", ...J } })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions/${id}/abort`, { method: "POST", headers: { origin: `http://127.0.0.1:${s.port + 1}`, ...J } })).status).toBe(403);
      for (const m of ["PUT", "PATCH", "DELETE"]) expect([m, (await fetch(`${B}/api/sessions`, { method: m, headers: J })).status]).toEqual([m, 403]);
      // foreign Origin on GET and SSE -> 403
      expect((await fetch(`${B}/api/sessions`, { headers: { origin: "http://evil.example" } })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions/${id}/events`, { headers: { origin: "http://evil.example" } })).status).toBe(403);
      // form / text POSTs (what an HTML form or a simple CORS request can send) -> 415
      for (const ct of ["application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain"]) {
        expect([ct, (await fetch(`${B}/api/sessions/${id}/messages`, { method: "POST", headers: { ...O, "content-type": ct }, body: "text=hi" })).status]).toEqual([ct, 415]);
      }
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: O })).status).toBe(415); // no content-type at all
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...O, "content-type": "application/json; charset=utf-8" }, body: PJ })).status).toBe(201);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...O, ...J } })).status).toBe(400); // no project: project_required
      // foreign Host (DNS rebinding): GET, SSE, POST, static -> 421 (raw requests: fetch would not let us forge Host reliably)
      const raw = async (lines: string[]) => {
        const sock = await Bun.connect({ hostname: "127.0.0.1", port: s.port, socket: { data(_s, d) { (sock as any).buf += d.toString(); }, open() {}, close() {}, error() {} } }) as any;
        sock.buf = "";
        sock.write(`${lines.join("\r\n")}\r\n\r\n`);
        for (let i = 0; i < 40 && !/^HTTP\/1\.1 \d+/.test(sock.buf); i++) await Bun.sleep(50);
        sock.end();
        return Number(/^HTTP\/1\.1 (\d+)/.exec(sock.buf)?.[1]);
      };
      const evil = `evil.example:${s.port}`;
      expect(await raw(["GET /api/sessions HTTP/1.1", `Host: ${evil}`, "Connection: close"])).toBe(421);
      expect(await raw([`GET /api/sessions/${id}/events HTTP/1.1`, `Host: ${evil}`, "Connection: close"])).toBe(421);
      expect(await raw(["POST /api/sessions HTTP/1.1", `Host: ${evil}`, `Origin: http://${evil}`, "Content-Type: application/json", "Content-Length: 0", "Connection: close"])).toBe(421);
      expect(await raw(["GET / HTTP/1.1", `Host: ${evil}`, "Connection: close"])).toBe(421);
      expect(await raw(["GET /api/me HTTP/1.1", "Host: 127.0.0.1", "Connection: close"])).toBe(421); // wrong port
      expect(await raw(["GET /api/me HTTP/1.1", `Host: localhost:${s.port}`, "Connection: close"])).toBe(200); // loopback bind: localhost ok
      expect(await raw(["GET /api/me HTTP/1.1", `Host: 127.0.0.1:${s.port}`, "Connection: close"])).toBe(200);
      // WebSocket-style upgrade without Origin is state-changing -> 403
      expect(await raw(["GET /api/sessions HTTP/1.1", `Host: 127.0.0.1:${s.port}`, "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="])).toBe(403);
      // Stage 2.1 queue routes: the global checks cover DELETE (Origin, JSON content-type); only /queue takes an id
      const Q = `${B}/api/sessions/${id}/queue`;
      expect((await fetch(`${Q}/abc`, { method: "DELETE", headers: { ...O, ...J } })).status).toBe(404);
      expect((await fetch(`${B}/api/sessions/${id}/state/5`, { headers: O })).status).toBe(404);
      expect((await fetch(Q, { method: "DELETE", headers: J })).status).toBe(403);
      expect((await fetch(`${Q}/1`, { method: "DELETE", headers: { ...O, "content-type": "text/plain" } })).status).toBe(415);
      expect((await fetch(Q, { method: "GET", headers: O })).status).toBe(405);
      const del = await fetch(`${Q}/99999`, { method: "DELETE", headers: { ...O, ...J } });
      expect([del.status, await del.json()]).toEqual([200, { withdrawn: 0 }]);
      expect(await (await fetch(Q, { method: "DELETE", headers: { ...O, ...J } })).json()).toEqual({ withdrawn: 0 });
      const bogus = await fetch(`${B}/api/sessions/${id}/messages`, { method: "POST", headers: { ...O, ...J }, body: JSON.stringify({ text: "x", whenBusy: "bogus" }) });
      expect([bogus.status, (await bogus.json()).error]).toEqual([400, 'whenBusy must be "steer", "followUp" or "interrupt"']);
      await waitLog(s, "auth off");
    } finally { await s.stop(); }
  }, 90000);

  test("auth off: --allowed-host / PIAYN_ALLOWED_HOSTS add Host + Origin names; peer address outside loopback/Tailscale -> 403", async () => {
    const host = TS_IP ?? "127.0.0.1";
    const h = join(tmp, "s18-peer");
    const s = await startServer({ home: h, host, port: SRV_PORT, seedProject: true, env: { PIAYN_ALLOWED_HOSTS: "other.tailnet.ts.net:9999" }, args: ["--allowed-host", "piayn-test.tailnet.ts.net"] });
    try {
      const curl = async (...a: string[]) => {
        const p = Bun.spawn(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", ...a], { stdout: "pipe" });
        const o = await new Response(p.stdout).text(); await p.exited; return o;
      };
      expect(await curl(`${s.base}/api/me`)).toBe("200");
      expect(await curl("-H", `Host: piayn-test.tailnet.ts.net:${s.port}`, `${s.base}/api/me`)).toBe("200");
      expect(await curl("-H", "Host: other.tailnet.ts.net:9999", `${s.base}/api/me`)).toBe("200");
      expect(await curl("-H", `Host: other.tailnet.ts.net:${s.port}`, `${s.base}/api/me`)).toBe("421");
      expect(await curl("-X", "POST", "-H", `Host: piayn-test.tailnet.ts.net:${s.port}`, "-H", `Origin: http://piayn-test.tailnet.ts.net:${s.port}`, "-H", "content-type: application/json", "--data", PJ, `${s.base}/api/sessions`)).toBe("201");
      if (TS_IP && OTHER_IP) {
        // the server listens on the Tailscale IP; a local connection sourced from the LAN address arrives with that
        // peer address (as a LAN host routing to 100.x through this box would) and is refused
        expect(await curl("--interface", OTHER_IP, `${s.base}/api/me`)).toBe("403");
        expect(await curl("--interface", OTHER_IP, `${s.base}/`)).toBe("403");
        expect(await curl("--interface", "127.0.0.1", `${s.base}/api/me`)).toBe("200");
        console.log(`peer check: bound ${TS_IP}, peer ${OTHER_IP} -> 403, peer 127.0.0.1 / ${TS_IP} -> 200`);
      } else console.log("peer check: no Tailscale/LAN address on this box; integration part skipped (addrClass unit test covers it)");
    } finally { await s.stop(); }
  }, 60000);

  test("auth off: login-token scan skipped without a stored token; a token stored earlier is still masked", async () => {
    maskingOn();
    const { Auth, createToken } = await import("../src/auth.ts");
    const { setTokenHashSource, scanExhausted, maskExec: mx } = await import("../src/mask.ts");
    const d = join(tmp, "s18-mask-dir");
    mkdirSync(d, { recursive: true });
    const auth = new Auth(d, 0);
    setTokenHashSource(() => auth.currentTokenHash());
    try {
      const huge = "A".repeat(43 * 200_000); // 8.6 MB base64url run: far past the scan budget when a token exists
      expect(scanExhausted(huge)).toBe(false); // no stored token: no scan at all, nothing unscanned, nothing refused (a scan would exhaust the budget; the time: tests/timing.serial.test.ts)
      const tok = createToken(d);
      expect(scanExhausted(huge)).toBe(true); // a stored token: the fail-closed scan is back
      expect(mx(`x ${tok} y`) === "x [REDACTED] y").toBe(true);
    } finally { setTokenHashSource(undefined); }
    // end to end: a home with a token from an earlier token-mode run, served with auth off
    const h = join(tmp, "s18-mask-home");
    const r = cli(["token", "--home", h]);
    const token = r.out.trim();
    expect([r.code, token.length]).toEqual([0, 43]);
    mkdirSync(join(h, "workspace"), { recursive: true });
    writeFileSync(join(h, "workspace", "tok.txt"), `${token}\n`);
    const s = await startServer({ home: maskingOn(h), host: "127.0.0.1", port: SRV_PORT, seedProject: true });
    try {
      const O = { origin: s.base, ...J };
      const id = (await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: O, body: PJ })).json()).id;
      await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: "STUB_BASH:cat tok.txt" }) });
      let st: any = {};
      for (let i = 0; i < 100; i++) { st = await (await fetch(`${s.base}/api/sessions/${id}/state`)).json(); if (!st.busy && st.items?.some((x: any) => x.type === "tool" && x.status === "done")) break; await Bun.sleep(100); }
      const text = JSON.stringify(st);
      expect(st.items.some((x: any) => x.type === "tool" && x.status === "done" && String(x.output).includes("[REDACTED]"))).toBe(true);
      expect(text.includes(token)).toBe(false);
      // and the token does not log anyone in (auth off ignores it; Bearer is not even checked)
      expect((await fetch(`${s.base}/api/login`, { method: "POST", headers: O, body: JSON.stringify({ token }) })).status).toBe(404);
    } finally { await s.stop(); }
    const db = ["piayn.sqlite", "piayn.sqlite-wal"].map((f) => join(h, "data", f)).filter(existsSync).map((f) => readFileSync(f).toString("latin1")).join("");
    expect(db.includes(token)).toBe(false);
  }, 60000);

  // Stage 4.7r pin (pi-pocket (MIT) 27b34566 / c8378930: a watch event that leaves a file as it was is no change, a save
  // by rename is one even at the same size and time): server.ts's watch of data/ only calls auth.reload(), which goes by
  // the file's inode, mtime and size; root reads anything, so the unreadable step is for other users
  test("auth.json: a read or new permissions change nothing; a save by rename at the same size and mtime is a new token", async () => {
    const { Auth } = await import("../src/auth.ts");
    const { createHash } = await import("node:crypto");
    const d = join(tmp, "s47r-auth");
    mkdirSync(d, { recursive: true });
    const f = join(d, "auth.json");
    const body = (tok: string) => JSON.stringify({ tokenSha256: createHash("sha256").update(tok).digest("hex"), createdAt: 1 });
    const tokA = "a".repeat(43), tokB = "b".repeat(43);
    writeFileSync(f, body(tokA), { mode: 0o600 });
    const auth = new Auth(d, 0);
    const warnings: string[] = [];
    auth.onWarn = (m) => warnings.push(m);
    expect([auth.checkToken(tokA), auth.generation]).toEqual([true, 0]);
    readFileSync(f);
    chmodSync(f, process.getuid?.() === 0 ? 0o640 : 0o000); // an attribute event: not read again, so not "unreadable"
    try { expect([auth.checkToken(tokA), auth.corrupt, warnings, auth.generation]).toEqual([true, false, [], 0]); } finally { chmodSync(f, 0o600); }
    // a coarse clock: the file and its replacement share one whole second
    const second = new Date(Math.floor(Date.now() / 1000) * 1000);
    utimesSync(f, second, second);
    expect(auth.checkToken(tokA)).toBe(true);
    const g = auth.generation;
    writeFileSync(`${f}.tmp`, body(tokB), { mode: 0o600 });
    utimesSync(`${f}.tmp`, second, second);
    expect([statSync(`${f}.tmp`).size, statSync(`${f}.tmp`).mtimeMs]).toEqual([statSync(f).size, statSync(f).mtimeMs]);
    renameSync(`${f}.tmp`, f);
    expect([auth.checkToken(tokB), auth.checkToken(tokA), auth.generation]).toEqual([true, false, g + 1]);
  });

  // (Stage 12.1c) the new token's empty sessions.json could not be written: the old one must not load after a restart
  test.skipIf(process.getuid?.() === 0)("a token change in an unwritable data folder: the old browser session is refused after a restart too; warned without secrets", async () => {
    const { Auth, createToken } = await import("../src/auth.ts");
    const { createHash } = await import("node:crypto");
    const d = join(tmp, "s121c-auth");
    mkdirSync(d, { recursive: true, mode: 0o700 });
    const tokA = createToken(d);
    const auth = new Auth(d, 0);
    const warnings: string[] = [];
    auth.onWarn = (m) => warnings.push(m);
    const cookie = auth.newSession();
    expect([auth.checkToken(tokA), auth.checkSession(cookie)]).toEqual([true, true]);
    const tokB = "b".repeat(43), s = join(d, "sessions.json");
    chmodSync(d, 0o500); // no file can be made or removed in it; its files can still be written
    try {
      // another token written in place (a bigger file: a new stamp)
      writeFileSync(join(d, "auth.json"), JSON.stringify({ tokenSha256: createHash("sha256").update(tokB).digest("hex"), createdAt: Date.now(), by: "hand" }));
      expect([auth.checkToken(tokB), auth.checkSession(cookie)]).toEqual([true, false]);
      const restarted = new Auth(d, 0);
      expect([restarted.checkToken(tokB), restarted.checkSession(cookie)]).toEqual([true, false]);
      expect([statSync(s).size, mode(s)]).toEqual([0, "600"]); // emptied in place
      expect(warnings.map((w) => w.includes(s) && /\((EACCES|EPERM)\)/.test(w))).toEqual([true, true]);
      for (const secret of [cookie, tokA, tokB]) expect(warnings.join("\n")).not.toContain(secret);
    } finally { chmodSync(d, 0o700); }
  });

  test("--auth token: login required, cookie, Origin required even with Bearer, 429 lockout, rotation (as before)", async () => {
    const h = join(tmp, "s18-token");
    const noTok = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", String(PORT), "--auth", "token"], { PIAYN_STUB: "1" });
    expect([noTok.code !== 0, noTok.out.includes("no login token yet")]).toEqual([true, true]);
    const T = cli(["token", "--home", h]).out.trim();
    const s = await startServer({ home: h, host: "127.0.0.1", port: SRV_PORT, seedProject: true, env: { PIAYN_RATE_WINDOW_MS: "3000" }, args: ["--auth", "token"] });
    try {
      const B = s.base, O = { origin: B, ...J };
      expect((await fetch(`${B}/`)).status).toBe(200); // static UI (login screen) is public
      expect((await fetch(`${B}/api/me`)).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`)).status).toBe(401);
      expect((await fetch(`${B}/api/sessions/1/events`)).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: O })).status).toBe(401);
      expect((await fetch(`${B}/api/login`, { method: "POST", headers: { origin: "http://evil.example", ...J }, body: JSON.stringify({ token: T }) })).status).toBe(403);
      const login = await fetch(`${B}/api/login`, { method: "POST", headers: O, body: JSON.stringify({ token: T }) });
      const sc = login.headers.get("set-cookie") ?? "";
      expect([login.status, sc.includes("HttpOnly"), sc.includes("SameSite=Strict")]).toEqual([200, true, true]);
      const ck = sc.split(";")[0];
      const me = await fetch(`${B}/api/me`, { headers: { cookie: ck } });
      expect([me.status, (await me.json()).auth]).toEqual([200, "token"]);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { cookie: ck, ...O }, body: PJ })).status).toBe(201);
      const bearer = { authorization: `Bearer ${T}` };
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...bearer, ...J } })).status).toBe(403); // 1.8 (and 1.9b): Origin always required
      // 1.9b: R1(a) reverted: a valid Bearer never replaces the Origin check (foreign Origin -> 403 even on GET)
      expect((await fetch(`${B}/api/sessions`, { headers: { ...bearer, origin: "http://evil.example" } })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...bearer, ...O }, body: PJ })).status).toBe(201);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { cookie: ck, origin: B, "content-type": "application/x-www-form-urlencoded" }, body: "a=b" })).status).toBe(415);
      // lockout: 5 wrong Bearer -> 401 x5, then 429; even the right token 429; cookie unaffected
      const t0 = performance.now(); // (before the first failure: the window, PIAYN_RATE_WINDOW_MS 3000, starts after it)
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await fetch(`${B}/api/sessions`, { headers: { authorization: "Bearer wrong-token" } })).status);
      expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
      expect((await fetch(`${B}/api/sessions`, { headers: bearer })).status).toBe(429);
      expect((await fetch(`${B}/api/login`, { method: "POST", headers: O, body: JSON.stringify({ token: T }) })).status).toBe(429);
      expect((await fetch(`${B}/api/sessions`, { headers: { cookie: ck } })).status).toBe(200);
      // (Stage 5.4e: polled, not a fixed 3.3 s) the window ends: the right token works again, not before (a token check
      // while locked counts no failure), and no earlier than the window after the first failure (a lower bound)
      const seen: number[] = [];
      for (const end = performance.now() + 15_000; performance.now() < end; await Bun.sleep(50)) {
        seen.push((await fetch(`${B}/api/sessions`, { headers: bearer })).status);
        if (seen.at(-1) === 200) break;
      }
      expect([seen.at(-1), seen.slice(0, -1).filter((x) => x !== 429)]).toEqual([200, []]);
      expect(performance.now() - t0).toBeGreaterThanOrEqual(3000 - 5);
      // rotation: the old token and cookie stop working at once (auth.json is checked on every request), the new token works
      const T2 = cli(["token", "--home", h]).out.trim();
      expect((await fetch(`${B}/api/sessions`, { headers: bearer })).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`, { headers: { cookie: ck } })).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`, { headers: { authorization: `Bearer ${T2}` } })).status).toBe(200);
      // logout needs JSON + Origin too
      expect((await fetch(`${B}/api/logout`, { method: "POST", headers: { cookie: ck, origin: B } })).status).toBe(415);
      await waitLog(s, "auth token");
    } finally { await s.stop(); }
  }, 90000);
  // ---- Stage 1.9a ---------------------------------------------------------------------------------------------------
  const rawReq = async (port: number, payload: string) => {
    const sock = await Bun.connect({ hostname: "127.0.0.1", port, socket: { data(_s, d) { (sock as any).buf += d.toString(); }, open() {}, close() {}, error() {} } }) as any;
    sock.buf = "";
    sock.write(payload);
    for (let i = 0; i < 40 && !/^HTTP\/1\.[01] \d+/.test(sock.buf); i++) await Bun.sleep(50);
    sock.end();
    return Number(/^HTTP\/1\.[01] (\d+)/.exec(sock.buf)?.[1]);
  };

  test("1.9a R2: missing/empty Host -> 400 (or 421), never 500; checked before the URL is parsed", async () => {
    const h = join(tmp, "s19a-tok-fwd");
    const T = cli(["token", "--home", h]).out.trim();
    const s = await startServer({ home: h, host: "127.0.0.1", port: SRV_PORT, seedProject: true, args: ["--auth", "token"] });
    try {
      const bearer = { authorization: `Bearer ${T}` };
      expect((await fetch(`${s.base}/api/me`, { headers: bearer })).status).toBe(200);
      for (const payload of [
        "GET /api/me HTTP/1.0\r\n\r\n",
        "GET / HTTP/1.0\r\n\r\n",
        "GET /api/me HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n",
        "GET /api/me HTTP/1.1\r\nHost:   \r\nConnection: close\r\n\r\n",
        "GET /api/me HTTP/1.1\r\nConnection: close\r\n\r\n",
        "GET http://evil.example/api/me HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n",
      ]) {
        const c = await rawReq(s.port, payload);
        expect([JSON.stringify(payload), [400, 421].includes(c)]).toEqual([JSON.stringify(payload), true]);
      }
      expect(s.log()).not.toContain("request error");
    } finally { await s.stop(); }
  }, 60000);

  test("1.9a R3: --host with whitespace or a zone id is refused cleanly at startup in both modes (no crash)", async () => {
    const { bindRefusal } = await import("../src/bind.ts");
    const bad: Array<[string, string]> = [
      [" 127.0.0.1", "whitespace"], ["127.0.0.1 ", "whitespace"], ["127.0.0.1\t", "whitespace"], ["127.0.0.\n1", "whitespace"], ["local host", "whitespace"],
      ["fe80::1%lo", "zone"], ["::1%lo", "zone"], ["[::1%25lo]", "zone"], ["100.101.102.103%tailscale0", "zone"],
    ];
    for (const [h, why] of bad) for (const mode of ["off", "token"] as const) {
      const r = bindRefusal(h, mode, "") ?? "";
      expect([h, mode, r.startsWith("refusing to bind"), r.includes(why) || r.includes("all interfaces")]).toEqual([h, mode, true, true]);
    }
    for (const [host, mode] of [["::1%lo", "token"], ["127.0.0.1 ", "off"], ["fe80::1%lo", "off"]] as const) {
      const r = cli(["serve", "--home", join(tmp, "s19a-r3"), "--host", host, "--port", String(PORT), "--auth", mode], { PIAYN_STUB: "1" });
      // (Stage 10.6ad) exit 2: refused with the settings, before the home and the server's modules (was 1, from serve())
      expect([host, r.code, r.out.includes("refusing to bind"), r.out.includes("    at ")]).toEqual([host, 2, true, false]);
    }
  }, 30000);
});
