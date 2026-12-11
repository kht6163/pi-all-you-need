// related: whole-tree src/ bin/
// (Stage 11.9l, D595) The server's answer before it is ready (src/early-listen.ts startingResponse): constants only,
// after the server's own Host and peer checks; the page's words from the dictionaries; the modules that listen before
// the dependency check import no package; no reusePort anywhere. The served flow (bin/piayn.ts: lock, port, deps,
// modules, adopt) is tests/cli.test.ts "the port" and tests/deps.test.ts. Run:
//   bun run t tests/early-listen.test.ts
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { hostRules } from "../src/bind.ts";
import { MAX_UPLOAD_BODY as EARLY_CAP, SSE_RETRY_MS, START_LONG_MS, startingResponse, startTexts, STYLE_HASH, type StartPhase } from "../src/early-listen.ts";
import { I18N_LOCALES } from "../src/page-basics.ts";
import { MAX_UPLOAD_BODY } from "../src/upload.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

const { hosts } = hostRules({ host: "127.0.0.1", port: 8123, extraHosts: ["box.tail.ts.net:8123"], allowedOrigins: [] });
const texts = startTexts(ROOT);
const answer = (path: string, o: { method?: string; headers?: Record<string, string>; ip?: string; phase?: StartPhase; age?: number; auth?: "off" | "token"; body?: string } = {}) => {
  const req = new Request(`http://127.0.0.1:8123${path}`, { method: o.method ?? "GET", headers: { host: "127.0.0.1:8123", ...o.headers }, ...(o.body !== undefined ? { body: o.body } : {}) });
  const res = startingResponse(req, o.ip ?? "127.0.0.1", { phase: o.phase ?? "start", since: 1000, now: 1000 + (o.age ?? 0), hosts, authMode: o.auth ?? "off", texts: () => texts });
  return { req, res };
};

describe("startingResponse", () => {
  test("the Host and (auth off) the peer first, as the server's own checks; then constants by path", async () => {
    const noHost = startingResponse(new Request("http://x/"), "127.0.0.1", { phase: "start", since: 0, now: 0, hosts, authMode: "off", texts: () => texts });
    expect(noHost.status).toBe(400);
    expect(answer("/", { headers: { host: "evil.example:8123" } }).res.status).toBe(421);
    expect(answer("/", { headers: { host: "box.tail.ts.net:8123" } }).res.status).toBe(503);
    expect(answer("/api/version", { ip: "203.0.113.7" }).res.status).toBe(403);
    expect(answer("/api/version", { ip: "100.101.102.103" }).res.status).toBe(503); // a Tailscale peer
    expect(answer("/api/version", { ip: "203.0.113.7", auth: "token" }).res.status).toBe(503);
    // /api/*: 503 server_starting with the phase, every method (the login too: no token is taken, no cookie set)
    for (const [path, method, phase] of [["/api/version", "GET", "start"], ["/api/login", "POST", "start"], ["/api/sessions/4/messages", "POST", "deps"], ["/api/me", "GET", "stop"]] as const) {
      const { res } = answer(path, { method, phase, auth: "token" });
      expect([path, res.status, res.headers.get("retry-after"), res.headers.get("cache-control"), res.headers.get("set-cookie"), await res.json()])
        .toEqual([path, 503, "1", "private, no-store", null, { error: phase === "stop" ? "piayn is restarting" : "piayn is starting", code: "server_starting", phase }]);
    }
    // the event streams: 200, the retry time, and an end (an EventSource that gets a 503 does not try again)
    for (const path of ["/api/sessions/events", "/api/sessions/12/events"]) {
      const { res } = answer(path);
      expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([200, "text/event-stream; charset=utf-8", `retry: ${SSE_RETRY_MS}\n: starting\n\n`]);
    }
    // the rest (the app's files, the icons, the manifest, hooks): a short 503 that is never cached
    for (const path of ["/assets/web/main-abc.js", "/manifest.webmanifest", "/vendor/katex/katex.js", "/hook/x"]) {
      const { res } = answer(path);
      expect([path, res.status, res.headers.get("cache-control"), res.headers.get("retry-after")]).toEqual([path, 503, "no-store", "1"]);
    }
  });

  test("the page: 503 no-store that reloads every second, in the cookie's or Accept-Language's language, its one style allowed by hash; no request value in it; the log line after START_LONG_MS", async () => {
    for (const [headers, lang] of [[{}, "ko"], [{ "accept-language": "en-US,en;q=0.9" }, "en"], [{ "accept-language": "ja" }, "ja"], [{ "accept-language": "zh-TW" }, "zh-CN"], [{ cookie: "piayn-lang=en", "accept-language": "ja" }, "en"]] as const) {
      const { res } = answer("/", { headers });
      const html = await res.text();
      expect([res.status, res.headers.get("cache-control"), res.headers.get("content-type"), html.includes(`<html lang="${lang}">`), html.includes('<meta http-equiv="refresh" content="1">'), html.includes(texts[lang].start)])
        .toEqual([503, "no-store", "text/html; charset=utf-8", true, true, true]);
      const style = /<style>([^<]*)<\/style>/.exec(html)![1]!;
      expect(`sha256-${createHash("sha256").update(style).digest("base64")}`).toBe(STYLE_HASH);
      expect(res.headers.get("content-security-policy")).toBe(`default-src 'none'; style-src '${STYLE_HASH}'; img-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
      expect(html).not.toContain("<script");
    }
    const mark = "zq<x>\"7";
    const { res } = answer(`/index.html?${encodeURIComponent(mark)}`, { headers: { cookie: `piayn-lang=${mark}; other=${mark}`, "accept-language": `${mark},en` } });
    const html = await res.text();
    expect([html.includes("zq"), html.includes(texts.en.start)]).toEqual([false, true]);
    // each phase's words; the log line from START_LONG_MS on (the times given, not waited for)
    for (const phase of ["start", "deps", "stop"] as const) expect(await answer("/", { phase, headers: { "accept-language": "en" } }).res.text()).toContain(texts.en[phase]);
    expect(await answer("/", { age: START_LONG_MS - 1 }).res.text()).not.toContain(texts.ko.long);
    expect(await answer("/", { age: START_LONG_MS }).res.text()).toContain(texts.ko.long);
    expect(START_LONG_MS).toBe(30_000);
  });

  test("no body is read", async () => {
    const { req, res } = answer("/api/sessions", { method: "POST", headers: { origin: "http://127.0.0.1:8123", "content-type": "application/json" }, body: JSON.stringify({ title: "x" }) });
    expect([res.status, req.bodyUsed]).toEqual([503, false]);
  });
});

describe("the page's words and what loads before the packages", () => {
  test("startTexts: each locale's starting.* from its dictionary (ko and en differ); without the dictionaries en's", () => {
    for (const l of I18N_LOCALES) for (const k of ["start", "deps", "stop", "long"] as const) expect([l, k, texts[l][k].length > 10]).toEqual([l, k, true]);
    expect(texts.ko.start).not.toBe(texts.en.start);
    const none = startTexts(join(ROOT, "no-such-folder"));
    for (const l of I18N_LOCALES) expect(none[l]).toEqual(texts.en);
  });

  test("src/early-listen.ts and src/lock.ts, and all they import, import no package (they run before the dependency check); Bun.serve's body cap is the upload's", () => {
    const seen = new Set<string>(), packages: string[] = [];
    const t = new Bun.Transpiler({ loader: "ts" });
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const i of t.scanImports(readFileSync(file, "utf8"))) {
        if (i.path.startsWith(".")) { const f = resolve(dirname(file), i.path); if (existsSync(f)) walk(f); }
        else if (!/^(?:node|bun):/.test(i.path)) packages.push(`${file.slice(ROOT.length + 1)}: ${i.path}`);
      }
    };
    walk(join(ROOT, "src/early-listen.ts"));
    walk(join(ROOT, "src/lock.ts"));
    expect(packages).toEqual([]);
    expect([...seen].map((f) => f.slice(ROOT.length + 1))).toEqual(expect.arrayContaining(["src/early-listen.ts", "src/bind.ts", "src/page-basics.ts", "src/refusal.ts", "src/lock.ts"]));
    expect(EARLY_CAP).toBe(MAX_UPLOAD_BODY);
  });

  test("no reusePort in src/ or bin/ (the lock orders one home's servers; it would let another program share the port, no exit 4)", () => {
    const files = [...(readdirSync(join(ROOT, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => `src/${f}`), ...readdirSync(join(ROOT, "bin")).map((f) => `bin/${f}`)];
    expect(files.filter((f) => readFileSync(join(ROOT, f), "utf8").includes("reusePort"))).toEqual([]);
  }, TREE_LINT_MS);
});
