// Update check (Stage 10.9o, D548): src/update.ts (versions, the kept releases, the source, GitHub's GET and its
// failure codes, the book's timers / file / status), src/features/update.ts (/api/update, /api/update/check) with
// /api/me `update` and SSE `update`. Offline: tests/helpers/fake-github.ts on 127.0.0.1 only (PIAYN_UPDATE_SOURCE on a
// stub server); the real GitHub API is never asked, and a test server without that value checks nothing (NO_UPDATE).
// Run: bun run t tests/update.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  cleanNotes, compareVersions, createUpdateBook, getGithubJson, MAX_RELEASES, NOTES_MAX, parseVersion, pickReleases, UPDATE_CHECK_MIN_MS,
  UPDATE_FIRST_MS, UPDATE_MAX_WAIT_MS, UPDATE_REPO, updateRoot, updateSource, type UpdateBadge,
} from "../src/update.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { fakeGithub, ghRelease, type FakeGithub } from "./helpers/fake-github.ts";
import { client } from "./helpers/http.ts";
import { sseEvents } from "./helpers/http.ts";
import { serverEnv, startServer, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-update-");
let gh: FakeGithub;
beforeAll(() => { gh = fakeGithub(); });
afterAll(() => gh?.stop());
let n = 0;
const file = () => join(tmp, `update-${++n}.json`);

describe("versions", () => {
  test("YYYY.M.D[-n]: -n counted from 1; anything else is not a version", () => {
    expect(parseVersion("2026.12.9")).toEqual([2026, 12, 9, 1]);
    expect(parseVersion("2026.12.9-3")).toEqual([2026, 12, 9, 3]);
    for (const v of ["0.0.0", "1.2.3", "2026.12.9-rc1", "v2026.12.9", "2026.12", "2026.123.1", ""]) expect(parseVersion(v)).toBeUndefined();
    expect(compareVersions("2026.12.9-2", "2026.12.9")).toBeGreaterThan(0);
    expect(compareVersions("2026.12.9-1", "2026.12.9")).toBe(0);
    expect(compareVersions("2026.12.10", "2026.12.9-5")).toBeGreaterThan(0);
    expect(compareVersions("2026.2.1", "2026.10.1")).toBeLessThan(0); // numbers, not text
    expect(compareVersions("0.0.0", "2026.1.1")).toBeLessThan(0); // an unknown version is below every release
  });
});

describe("pickReleases: the kept fields only", () => {
  test("drafts, prereleases and other tags dropped; notes plain text; newest first, one per tag, at most 20; not an array: undefined", () => {
    const list = [
      ghRelease("v2026.12.9", "a\r\nb\u0007c\td\u202Ee\u2066f\u0000"),
      ghRelease("v2026.12.10", "x".repeat(NOTES_MAX + 10), { name: "line\none\u202E" }),
      ghRelease("v2026.12.10", "dup"),
      ghRelease("v2026.12.11", "draft", { draft: true }),
      ghRelease("v2026.12.12", "pre", { prerelease: true }),
      ghRelease("v1.2.3", "semver"), ghRelease("2026.12.13", "no v"), ghRelease("v2026.12.9-rc1", "rc"),
      { ...ghRelease("v2026.12.9-2"), body: 7, published_at: "not a date" },
      "a string", null, [],
    ];
    const got = pickReleases("o/n", list)!;
    expect(got.map((r) => r.tag)).toEqual(["v2026.12.10", "v2026.12.9-2", "v2026.12.9"]);
    expect(Object.keys(got[0]!).sort()).toEqual(["name", "notes", "publishedAt", "tag", "url", "version"]);
    expect(got[0]).toMatchObject({ version: "2026.12.10", name: "line one", url: "https://github.com/o/n/releases/tag/v2026.12.10", publishedAt: Date.parse("2026-12-09T01:02:03Z") });
    expect(got[0]!.notes.length).toBe(NOTES_MAX + 1);
    expect(got[0]!.notes.endsWith("…")).toBe(true);
    expect(got[1]).toEqual({ tag: "v2026.12.9-2", version: "2026.12.9-2", name: "piayn 2026.12.9-2", notes: "", url: "https://github.com/o/n/releases/tag/v2026.12.9-2" });
    expect(got[2]!.notes).toBe("a\nbc\tdef");
    expect(JSON.stringify(got)).not.toContain("evil.example");
    const many = Array.from({ length: 30 }, (_, i) => ghRelease(`v2026.1.${i + 1}`));
    expect(pickReleases("o/n", many)!.map((r) => r.tag)).toEqual(Array.from({ length: MAX_RELEASES }, (_, i) => `v2026.1.${30 - i}`));
    expect(pickReleases("o/n", { message: "Not Found" })).toBeUndefined();
    expect(cleanNotes(undefined)).toBe("");
  });

  test("(Stage 10.9w, SR13 O3) format characters gone too — bidi marks, zero widths, BOM, soft hyphen — and the line and paragraph separators; tab and newline stay", () => {
    expect(cleanNotes("a\u200Eb\u200Fc\u061Cd\u200Be\u200Cf\u200Dg\uFEFFh\u2028i\u2029j\u00ADk\tl\nm\u{E0001}n")).toBe("abcdefghijk\tl\nmn");
  });
});

describe("the source and the checkout", () => {
  test("PIAYN_UPDATE_SOURCE's values — the official repository, off, a fork; loopback on a stub server only; a stub with none checks nothing", () => {
    expect(updateSource(undefined, false).source).toEqual({ repo: UPDATE_REPO, api: `https://api.github.com/repos/${UPDATE_REPO}`, git: `https://github.com/${UPDATE_REPO}.git`, loopback: false });
    expect(updateSource("", false).source?.repo).toBe(UPDATE_REPO);
    expect(updateSource(undefined, true)).toEqual({});
    expect(updateSource("off", false)).toEqual({});
    expect(updateSource(" OFF ", true)).toEqual({});
    expect(updateSource("me/piayn-fork", false).source).toEqual({ repo: "me/piayn-fork", api: "https://api.github.com/repos/me/piayn-fork", git: "https://github.com/me/piayn-fork.git", loopback: false });
    expect(updateSource("http://127.0.0.1:4000/o/n", true).source).toEqual({ repo: "o/n", api: "http://127.0.0.1:4000/repos/o/n", git: "http://127.0.0.1:4000/git/o/n.git", loopback: true });
    expect(updateSource("http://localhost:4000/o/n/", true).source?.api).toBe("http://localhost:4000/repos/o/n");
    for (const [v, stub] of [
      ["http://127.0.0.1:4000/o/n", false], ["https://example.com/o/n", true], ["http://example.com/o/n", true], ["http://127.0.0.1.nip.io/o/n", true],
      ["http://u:p@127.0.0.1/o/n", true], ["http://127.0.0.1/o/n?x=1", true], ["http://127.0.0.1/o", true], ["http://127.0.0.1/o/n/x", true],
      ["o/n/x", false], ["../n", false], ["o/..", false], ["o/n.git", false], ["git@github.com:o/n.git", false], ["file:///tmp/x", true],
    ] as const) expect([v, stub, updateSource(v, stub)]).toEqual([v, stub, { error: "bad_source" }]);
  });
  test("the checkout: the server's own, but on a stub server only PIAYN_UPDATE_ROOT (absolute) — never the worktree a test runs from", () => {
    expect(updateRoot(undefined, false, "/srv/piayn")).toBe("/srv/piayn");
    expect(updateRoot("/tmp/other", false, "/srv/piayn")).toBe("/srv/piayn");
    expect(updateRoot(undefined, true, ROOT)).toBeUndefined();
    expect(updateRoot("relative/dir", true, ROOT)).toBeUndefined();
    expect(updateRoot("/tmp/x/checkout", true, ROOT)).toBe("/tmp/x/checkout");
  });
});

describe("GitHub's GET: no credentials, no redirects, caps, failure codes", () => {
  const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return [e.code, e.status, e.params ?? null]; } };
  test("each failure's code", async () => {
    const url = (p: string) => `${gh.origin}/x/${p}`;
    const now = () => 1_000_000;
    gh.answer = async (_req, u) => {
      const p = u.pathname.slice(3);
      if (p === "redirect") return new Response(null, { status: 302, headers: { location: "/repos/o/n/releases" } });
      if (p === "500") return new Response("no", { status: 500 });
      if (p === "403") return new Response("no", { status: 403 });
      if (p === "403-limit") return new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1100" } });
      if (p === "429") return new Response("{}", { status: 429, headers: { "retry-after": "30" } });
      if (p === "429-far") return new Response("{}", { status: 429, headers: { "x-ratelimit-reset": "99999999999" } });
      if (p === "big") return new Response("[" + " ".repeat(5000) + "]");
      if (p === "big-chunked") return new Response(new ReadableStream({ start(c) { for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode(" ".repeat(100))); c.close(); } }));
      if (p === "not-json") return new Response("<html>");
      if (p === "slow") { await Bun.sleep(400); return Response.json([]); }
      if (p === "ok") return Response.json([1]);
      return undefined;
    };
    try {
      const o = { maxBytes: 1000, timeoutMs: 150, now };
      expect(await code(getGithubJson(url("redirect"), o))).toEqual(["update_redirect", 502, null]);
      expect(await code(getGithubJson(url("500"), o))).toEqual(["update_http", 502, { status: 500 }]);
      expect(await code(getGithubJson(url("403"), o))).toEqual(["update_http", 502, { status: 403 }]);
      expect(await code(getGithubJson(url("403-limit"), o))).toEqual(["update_rate_limited", 502, { resetAt: 1_100_000 }]);
      expect(await code(getGithubJson(url("429"), o))).toEqual(["update_rate_limited", 502, { resetAt: 1_030_000 }]);
      expect(await code(getGithubJson(url("429-far"), o))).toEqual(["update_rate_limited", 502, { resetAt: 1_000_000 + 24 * 3600_000 }]);
      expect(await code(getGithubJson(url("big"), o))).toEqual(["update_too_large", 502, null]);
      expect(await code(getGithubJson(url("big-chunked"), o))).toEqual(["update_too_large", 502, null]); // no length: counted while read
      expect(await code(getGithubJson(url("not-json"), o))).toEqual(["update_bad_answer", 502, null]);
      expect(await code(getGithubJson(url("slow"), o))).toEqual(["update_timeout", 502, null]);
      expect(await getGithubJson(url("ok"), { ...o, userAgent: "piayn/2026.1.1" })).toEqual([1]);
      const free = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
      const dead = free.port;
      free.stop(true);
      expect(await code(getGithubJson(`http://127.0.0.1:${dead}/x`, o))).toEqual(["update_unreachable", 502, null]);
      const last = gh.requests.at(-1)!;
      expect([last.ua, last.auth, last.cookie]).toEqual(["piayn/2026.1.1", false, false]);
    } finally { gh.answer = undefined; }
  });
});

describe("the book", () => {
  const clock = () => { let t = 10_000_000; return { now: () => t, add: (ms: number) => { t += ms; } }; };
  const timers = () => {
    const set: Array<{ kind: string; ms: number; fn: () => void; stopped: boolean }> = [];
    const add = (kind: string) => (ms: number, fn: () => void) => { const e = { kind, ms, fn, stopped: false }; set.push(e); return () => { e.stopped = true; }; };
    return { set, t: { after: add("after"), every: add("every") } };
  };
  const book = (o: Partial<Parameters<typeof createUpdateBook>[0]> & { file: string }) =>
    createUpdateBook({ stub: true, source: gh.source, current: () => ({ version: "2026.12.9", commit: "abc1234" }), ...o });

  test("start: the first look 60 s after listen, then hourly; close stops them", () => {
    const tm = timers();
    const g0 = gh.releaseGets();
    const b = book({ file: file(), timers: tm.t, source: "off" }); // the timers only (a look here checks nothing)
    b.start();
    expect(tm.set.map((x) => [x.kind, x.ms])).toEqual([["after", UPDATE_FIRST_MS]]);
    tm.set[0]!.fn();
    expect(tm.set.map((x) => [x.kind, x.ms])).toEqual([["after", UPDATE_FIRST_MS], ["every", 3600_000]]);
    b.close();
    expect(tm.set.every((x) => x.stopped)).toBe(true);
    expect(gh.releaseGets()).toBe(g0); // nothing at start
  });

  test("a check: newer releases only, the badge, the file (600); a day later again; a failure waits an hour, a rate limit its reset, across a restart", async () => {
    gh.releases = [ghRelease("v2026.12.10", "<script>alert(1)</script>"), ghRelease("v2026.12.9"), ghRelease("v2026.12.8"), ghRelease("v2026.12.11", "d", { draft: true })];
    const c = clock();
    const f = file();
    const lines: string[] = [];
    const badges: UpdateBadge[] = [];
    let b = book({ file: f, now: c.now, log: (l) => lines.push(String(l)) });
    b.onChange((x) => badges.push(x));
    expect(b.status()).toMatchObject({ source: gh.repo, auto: true, checking: false, available: false, releases: [], restartNeeded: false, current: { version: "2026.12.9", commit: "abc1234" } });
    expect(b.status().disk).toBeUndefined(); // no PIAYN_UPDATE_ROOT: no checkout
    const g0 = gh.releaseGets();
    await b.tick();
    expect(gh.releaseGets()).toBe(g0 + 1);
    const s = b.status();
    expect(s).toMatchObject({ available: true, checkedAt: c.now(), latest: { tag: "v2026.12.10", version: "2026.12.10" } });
    expect(s.releases.map((r) => [r.tag, r.notes])).toEqual([["v2026.12.10", "<script>alert(1)</script>"]]);
    expect(s.latest).not.toHaveProperty("notes");
    expect(b.badge()).toEqual({ available: true, version: "2026.12.10" });
    expect(badges).toEqual([{ available: true, version: "2026.12.10", restartNeeded: false }]);
    expect(lines.filter((l) => l.includes("newest release"))).toEqual(["update: the newest release is v2026.12.10 (newer than this checkout)"]);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(f, "utf8"));
    expect(Object.keys(saved).sort()).toEqual(["auto", "checkedAt", "releases", "repo", "v"]);
    expect(saved.releases.map((r: any) => r.tag)).toEqual(["v2026.12.10", "v2026.12.9", "v2026.12.8"]);
    // fresh: no look for a day (within half a look)
    c.add(23 * 3600_000);
    expect(b.tick()).toBeUndefined();
    c.add(3600_000 / 2 + 1);
    gh.answer = () => new Response("no", { status: 500 });
    await b.tick();
    expect(b.status().lastError).toEqual({ code: "update_http", at: c.now() });
    expect(b.status().available).toBe(true); // the last good list stays
    // a failure waits about an hour, also after a restart (the file)
    c.add(10 * 60_000);
    b.close();
    b = book({ file: f, now: c.now });
    expect(b.tick()).toBeUndefined();
    c.add(3600_000);
    gh.answer = () => new Response("{}", { status: 429, headers: { "retry-after": "7200" } });
    await b.tick();
    expect(b.status().lastError).toEqual({ code: "update_rate_limited", at: c.now(), resetAt: c.now() + 7200_000 });
    c.add(3600_000 + 1);
    b.close();
    b = book({ file: f, now: c.now });
    expect(b.tick()).toBeUndefined(); // the reset is an hour away still
    await expect(b.check()).rejects.toMatchObject({ code: "update_rate_limited", status: 429 });
    c.add(3600_000);
    gh.answer = undefined;
    await b.tick();
    expect(b.status().lastError).toBeUndefined();
    b.close();
  });

  test("[Check for updates]: coalesced, at most once a minute (429), also with the daily look off; off is kept in the file", async () => {
    gh.releases = [ghRelease("v2026.12.9")];
    const c = clock();
    const f = file();
    const b = book({ file: f, now: c.now });
    let release: () => void = () => {};
    gh.answer = async () => { await new Promise<void>((r) => { release = r; }); return undefined; };
    const g0 = gh.releaseGets();
    const p1 = b.check(), p2 = b.check();
    expect(p1).toBe(p2);
    await Bun.sleep(0);
    for (let i = 0; i < 50 && gh.releaseGets() === g0; i++) await Bun.sleep(10);
    expect(b.status().checking).toBe(true);
    gh.answer = undefined;
    release();
    const s = await p1;
    expect([s.checking, s.available, gh.releaseGets() - g0]).toEqual([false, false, 1]);
    await expect(b.check()).rejects.toMatchObject({ code: "update_too_soon", status: 429 });
    c.add(UPDATE_CHECK_MIN_MS);
    expect(b.setAuto(false).auto).toBe(false);
    expect(JSON.parse(readFileSync(f, "utf8")).auto).toBe(false);
    expect(b.tick()).toBeUndefined(); // the daily look is off
    await b.check(); // the button still works
    expect(gh.releaseGets() - g0).toBe(2);
    b.close();
    expect(book({ file: f, now: c.now }).status().auto).toBe(false);
  });

  test("off: a stub server without a source, \"off\", a refused value — no check, 409 update_off", async () => {
    for (const source of [undefined, "off", "https://example.com/o/n"]) {
      const lines: string[] = [];
      const b = book({ file: file(), source, log: (l) => lines.push(String(l)) });
      expect([b.status().source, b.tick(), b.source]).toEqual(["off", undefined, undefined]);
      await expect(b.check()).rejects.toMatchObject({ code: "update_off", status: 409 });
      expect(lines.some((l) => l.includes("PIAYN_UPDATE_SOURCE refused"))).toBe(source === "https://example.com/o/n");
    }
  });

  test("a broken or foreign file: the defaults; the kept list checked again; equal or older is not an update; an unknown version is", async () => {
    const f = file();
    writeFileSync(f, "{not json");
    expect(book({ file: f }).status()).toMatchObject({ auto: true, releases: [] });
    writeFileSync(f, JSON.stringify({ v: 1, auto: false, repo: "other/repo", checkedAt: 5, releases: [{ tag: "v2099.1.1" }] }));
    expect(book({ file: f }).status()).toMatchObject({ auto: false, releases: [], available: false });
    expect(book({ file: f }).status().checkedAt).toBeUndefined();
    writeFileSync(f, JSON.stringify({ v: 1, repo: gh.repo, checkedAt: 5, lastError: { code: "Bad Code!", at: 1 }, releases: [{ tag: "v2099.1.1", notes: "a\u202Eb", name: 3 }, { tag: "nope" }, { tag: "v2026.12.9" }] }));
    const s = book({ file: f }).status();
    expect([s.checkedAt, s.lastError, s.releases.map((r) => [r.tag, r.notes, r.name])]).toEqual([5, undefined, [["v2099.1.1", "ab", ""]]]);
    expect(book({ file: f, current: () => ({ version: "2099.1.1" }) }).status()).toMatchObject({ available: false, releases: [] });
    expect(book({ file: f, current: () => ({ version: "2099.1.1-2" }) }).status()).toMatchObject({ available: false, ahead: true });
    expect(book({ file: f, current: () => ({ version: "0.0.0" }) }).status()).toMatchObject({ available: true, latest: { tag: "v2099.1.1" } });
  });

  test("(Stage 10.9w, SR13 O4) a file's rate limit reset far ahead (its `at` in the future): at most UPDATE_MAX_WAIT_MS from now", async () => {
    const c = clock();
    const f = file();
    const far = c.now() + 30 * 24 * 3600_000;
    writeFileSync(f, JSON.stringify({ v: 1, repo: gh.repo, lastError: { code: "update_rate_limited", at: far, resetAt: far + 3600_000 }, releases: [] }));
    const b = book({ file: f, now: c.now });
    expect(b.status().lastError).toEqual({ code: "update_rate_limited", at: far, resetAt: c.now() + UPDATE_MAX_WAIT_MS });
    c.add(UPDATE_MAX_WAIT_MS);
    gh.releases = [];
    await b.tick(); // not held back past a day
    expect(b.status().lastError).toBeUndefined();
    b.close();
  });

  test("(Stage 10.9w, SR13 O1) the last [Update] as written before its check (pending) survives the file; an unknown pending is dropped", () => {
    const f = file();
    const from = { sha: "a".repeat(40), version: "2026.1.1", branch: "main" }, to = { sha: "b".repeat(40), tag: "v2026.1.2" };
    writeFileSync(f, JSON.stringify({ v: 1, last: { at: 5, ok: false, pending: true, code: "update_unchecked", from, to, restart: "manual" } }));
    expect(book({ file: f }).status().last).toEqual({ at: 5, ok: false, pending: true, code: "update_unchecked", from, to, restart: "manual" });
    writeFileSync(f, JSON.stringify({ v: 1, last: { at: 5, ok: true, pending: "yes", from, to } }));
    expect(book({ file: f }).status().last).toEqual({ at: 5, ok: true, from, to });
    // (Stage 13.2f) dependencies not restored; a package's spec to go back to, only one that is a spec
    writeFileSync(f, JSON.stringify({ v: 1, last: { at: 5, ok: false, rolledBack: true, depsRestored: false, from, to } }));
    expect(book({ file: f }).status().last).toEqual({ at: 5, ok: false, rolledBack: true, depsRestored: false, from, to });
    const pkg = { at: 5, ok: false, rolledBack: false, from: { version: "2026.1.1", spec: "^2026.1.1" }, to: { tag: "v2026.1.2", spec: "pi-all-you-need@2026.1.2" } };
    for (const [back, kept] of [["pi-all-you-need@2026.1.1", { back: "pi-all-you-need@2026.1.1" }], ["x; rm y", {}]] as const) {
      writeFileSync(f, JSON.stringify({ v: 1, last: { ...pkg, back } }));
      expect(book({ file: f }).status().last).toEqual({ ...pkg, ...kept });
    }
  });

  test("the checkout on disk: its package.json version; another than at the start says restartNeeded", () => {
    const root = join(tmp, "checkout");
    require("node:fs").mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ version: "2026.12.10" }));
    const b = book({ file: file(), root });
    expect([b.status().disk?.version, b.status().restartNeeded]).toEqual(["2026.12.10", false]);
    writeFileSync(join(root, "package.json"), JSON.stringify({ version: "2026.12.11" }));
    b.refreshDisk();
    expect([b.status().disk?.version, b.status().restartNeeded]).toEqual(["2026.12.11", true]);
  });
});

describe("HTTP: /api/update, /api/update/check, /api/me, event: update", () => {
  let srv: Srv, off: Srv;
  beforeAll(async () => {
    gh.answer = undefined;
    gh.releases = [ghRelease("v2099.1.2", "second <img src=x onerror=alert(1)>"), ghRelease("v2099.1.1"), ghRelease("v2000.1.1")];
    [srv, off] = await Promise.all([
      startServer({ home: join(tmp, "home-on"), env: { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh.port}/piayn-test/piayn` } }),
      startServer({ home: join(tmp, "home-off") }),
    ]);
  }, 40_000);
  // (Stage 11.9f) awaited: a server still exiting writes into its home (log, database, data/background) while the file's
  // tmpHome afterAll removes it — the folder stayed (macOS CI)
  afterAll(async () => { await Promise.all([srv?.stop(), off?.stop()]); });

  test("NO_UPDATE: a test server's source is off; check 409 update_off, /api/me has no update", async () => {
    expect(serverEnv(join(tmp, "env")).PIAYN_UPDATE_SOURCE).toBe("off");
    const c = client(off.base);
    const g = await c.get("/api/update");
    expect([g.status, g.j.source, g.j.available, g.j.disk]).toEqual([200, "off", false, undefined]);
    expect(await c.post("/api/update/check", {})).toMatchObject({ status: 409, j: { code: "update_off" } });
    expect((await c.get("/api/me")).j).not.toHaveProperty("update");
  });

  test("a check against the fake: the newer releases with plain notes, /api/me's dot, event: update; the switch; a second check 429", async () => {
    const c = client(srv.base);
    const before = await c.get("/api/update");
    expect(before.j).toMatchObject({ source: "piayn-test/piayn", auto: true, available: false, releases: [], supervised: false });
    expect(before.j.checkedAt).toBeUndefined(); // no look at start (60 s after listen)
    expect(before.j.disk).toBeUndefined(); // stub without PIAYN_UPDATE_ROOT: the worktree is not read
    const ac = new AbortController();
    const ev = await sseEvents(`${srv.base}/api/sessions/events`, { signal: ac.signal });
    try {
      const g0 = gh.releaseGets();
      const r = await c.post("/api/update/check", {});
      expect(r.status).toBe(200);
      expect(gh.releaseGets()).toBe(g0 + 1);
      expect(r.j.status).toMatchObject({ available: true, latest: { tag: "v2099.1.2", url: "https://github.com/piayn-test/piayn/releases/tag/v2099.1.2" } });
      expect(r.j.status.releases.map((x: any) => x.tag)).toEqual(["v2099.1.2", "v2099.1.1"]);
      expect(r.j.status.releases[0].notes).toBe("second <img src=x onerror=alert(1)>");
      expect(JSON.stringify(r.j)).not.toContain("evil.example");
      const got = await ev.until("event: update", (es) => es.find((e) => e.event === "update"));
      expect(JSON.parse(got.data)).toEqual({ available: true, version: "2099.1.2", restartNeeded: false });
      expect((await c.get("/api/me")).j.update).toEqual({ available: true, version: "2099.1.2" });
      expect(await c.post("/api/update/check", {})).toMatchObject({ status: 429, j: { code: "update_too_soon" } });
      expect(await c.post("/api/update", { auto: "no" })).toMatchObject({ status: 400, j: { code: "update_bad_body" } });
      const a = await c.post("/api/update", { auto: false });
      expect([a.status, a.j.status.auto]).toEqual([200, false]);
      expect(JSON.parse(readFileSync(join(tmp, "home-on", "data", "update.json"), "utf8")).auto).toBe(false);
      expect((await c.post("/api/update", { auto: true })).j.status.auto).toBe(true);
      expect((await c.call("/api/update/check")).status).toBe(405);
      expect(existsSync(join(tmp, "home-off", "data", "update.json"))).toBe(false);
    } finally { ac.abort(); }
  });
});
