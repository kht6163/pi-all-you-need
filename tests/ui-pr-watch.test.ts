// PR watch in the UI (Stage 3.3j; several PRs 3.4k): lib.d/pr-watch.js (the state's watches read safely, the pill's
// summary of several, status and checks keys, /watch's argument, the PR address that may become a link, the error codes), the prw.* / note.prw_* / err.prw_* /
// ext.pr-watch.* / cmd.watch texts in every language with the same placeholders, and the "pr-event" transcript card
// (app.d/pr-event.js) rendered on a fake DOM. The pill, the dialog, /watch and their registrations (app.d/pr-watch.js
// until Stage 8.3g): tests/web-pr-watch.test.tsx.
// Browser-less (tests/e2e.d/pr-watch.ts uses it in Chrome). Run: bun test tests/ui-pr-watch.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { isHost } from "../src/github.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, fnBody, itemTypeRegs, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
// (the words the feature and the transcript card name: web/features/pr-watch since Stage 8.3g, app.d/pr-event.js)
const frag = [publicSource("app.d/pr-event.js"), ...readdirSync(join(ROOT, "web/features/pr-watch")).map((f) => readFileSync(join(ROOT, "web/features/pr-watch", f), "utf8"))].join("\n");
const CODES = ["prw_off", "prw_subagent", "prw_bad_pr", "prw_not_session_repo", "prw_no_remote", "prw_no_pr", "prw_ambiguous", "prw_not_open", "prw_no_access",
  "prw_too_many", "prw_gh_missing", "prw_gh_signed_out", "prw_gh_busy", "prw_gh_failed", "prw_unavailable", "gh_unsafe_project",
  "gh_unsafe_config", "gh_changed", "prw_host_signed_out", "prw_session_full", "prw_which"];
/** A state with these watches (Stage 3.4k: `prWatches`, each with its id). */
const st = (...ws: any[]) => ({ prWatches: ws });
/** The first watch of a state, or null (Stage 5.3a: lib's prWatchView, which only these tests called, is gone; the app reads prWatchViews). */
const first = (s: any) => UI.prWatchViews(s)[0] ?? null;

describe("lib.d/pr-watch.js", () => {
  test("prWatchViews: well-formed watches, unknown values defaulted, only a PR's github.com address as a link", () => {
    const w = { id: 41, repo: "o/n", number: 12, url: "https://github.com/o/n/pull/12", title: "T", branch: "b", status: "merged", by: "agent", checks: "failed", sent: 2, max: 10, note: "n", unchecked: true, ignored: 3, createdAt: 5 };
    expect(first(st(w))).toEqual({ id: 41, number: 12, repo: "o/n", url: "https://github.com/o/n/pull/12", title: "T", branch: "b", status: "merged", by: "agent", checks: "failed", sent: 2, max: 10, note: "n", unchecked: true, ignored: 3, host: "", createdAt: 5 });
    expect(first(st({ id: 2, number: 3, url: "javascript:alert(1)", status: "x", checks: "y", sent: -1 }))).toEqual({ id: 2, number: 3, repo: "", url: "", title: "", branch: "", status: "watching", by: "user", checks: "", sent: 0, max: 10, note: "", unchecked: false, ignored: 0, host: "", createdAt: 0 });
    // Stage 3.4j: an Enterprise watch: its host, its address on that host; a host that is not one is left out
    expect(first(st({ ...w, host: "ghe.example.com", url: "https://ghe.example.com/o/n/pull/12" }))).toMatchObject({ host: "ghe.example.com", url: "https://ghe.example.com/o/n/pull/12" });
    for (const h of ["github.com", "GHE.example.com", "x.github.com", "ghe.example.com:8443", "<b>x</b>", 5]) expect([h, first(st({ ...w, host: h })).host]).toEqual([h, ""]);
    // the browser's host check is the server's (src/github.ts isHost) over the same list: they must not drift
    for (const h of ["ghe.example.com", "acme.ghe.com", "a.b.c.example", "xn--bcher-kva.example", "github.com", "www.github.com", "api.github.com", "x.githubusercontent.com", "GHE.example.com", "ghe.example.com:8443",
      "10.0.0.1", "ghe", "ghe.example.com.", "ghe..example.com", "-x.example.com", "x-.example.com", "ghe.example.c0m", `${"a".repeat(64)}.com`, `${"a.".repeat(130)}com`, "", 5, null]) {
      { const got = first(st({ ...w, host: h })).host; expect([h, got !== "" && got === h]).toEqual([h, isHost(h)]); }
    }
    for (const s of [null, {}, { prWatches: [] }, st({ id: 1, number: 0 }), st({ id: 1, number: "1" }), st({ number: 1 }), st({ id: 0, number: 1 }), st({ id: "1", number: 1 }), st("x"), { prWatches: "x" }, { prWatch: { ...w } }]) {
      expect([s, first(s), UI.prWatchViews(s)]).toEqual([s, null, []]);
    }
    // Stage 3.4k: several, in the server's order; malformed ones and a repeated id left out; at most 10
    const many = Array.from({ length: 14 }, (_, i) => ({ ...w, id: 100 + i, number: 20 + i }));
    expect(UI.prWatchViews(st({ ...w, id: 7 }, null, { number: 3 }, { ...w, id: 7, number: 99 }, ...many)).map((v: any) => [v.id, v.number])).toEqual([[7, 12], ...many.slice(0, 9).map((m) => [m.id, m.number])]);
    expect(first(st({ ...w, id: 7 }, { ...w, id: 8, number: 13 })).number).toBe(12);
    for (const [u, ok] of [["https://github.com/o/n/pull/1", true], ["https://github.com/o/n/pull/1/files", false], ["http://github.com/o/n/pull/1", false], ["https://github.com/o/n/pull/1?x", false],
      // Stage 3.4j: a PR's address on an Enterprise host (a lowercase DNS name, no port; never *.github.com)
      ["https://ghe.example.com/o/n/pull/3", true], ["https://github.com.evil/o/n/pull/1", true] /* (a host like any other: the server names it only for a watch on a host its gh is signed in to) */, ["https://ghe.example.com:8443/o/n/pull/3", false], ["http://ghe.example.com/o/n/pull/3", false],
      ["https://x.github.com/o/n/pull/3", false], ["https://GHE.example.com/o/n/pull/3", false], ["https://ghe.example.com/o/n/pull/3/files", false], ["https://u@ghe.example.com/o/n/pull/3", false],
      ["https://10.0.0.1/o/n/pull/3", false], ["javascript:alert(1)//https://ghe.example.com/o/n/pull/3", false]] as [string, boolean][]) {
      expect([u, UI.prWatchUrl(u) === u]).toEqual([u, ok]);
    }
  });

  test("Stage 3.4k: prWatchSummary: the first watching one by age (else the newest ended), how many more, the worst checks among the watching", () => {
    const v = (id: number, number: number, status: string, checks: string, createdAt: number) => ({ id, number, status, checks, createdAt });
    expect([UI.prWatchSummary([]), UI.prWatchSummary(null), UI.prWatchSummary([null])]).toEqual([null, null, null]);
    expect(UI.prWatchSummary([v(1, 7, "watching", "passed", 1)])).toEqual({ number: 7, more: 0, status: "watching", checks: "passed" });
    expect(UI.prWatchSummary([v(1, 7, "merged", "failed", 1), v(2, 8, "watching", "passed", 2), v(3, 9, "watching", "pending", 3)])).toEqual({ number: 8, more: 2, status: "watching", checks: "pending" });
    expect(UI.prWatchSummary([v(1, 7, "watching", "", 1), v(2, 8, "watching", "failed", 2), v(3, 9, "watching", "pending", 3)])).toEqual({ number: 7, more: 2, status: "watching", checks: "failed" });
    expect(UI.prWatchSummary([v(1, 7, "watching", "none", 1), v(2, 8, "watching", "", 2)]).checks).toBe("none");
    expect(UI.prWatchSummary([v(1, 7, "watching", "", 1)]).checks).toBe("");
    // none watching: the newest ended; checks of ended ones do not count
    expect(UI.prWatchSummary([v(5, 7, "merged", "failed", 1), v(6, 8, "closed", "passed", 9), v(4, 9, "expired", "", 3)])).toEqual({ number: 8, more: 2, status: "closed", checks: "" });
    // (the same age: by id)
    expect(UI.prWatchSummary([v(9, 7, "watching", "passed", 1), v(3, 8, "watching", "passed", 1)]).number).toBe(8);
  });

  test("keys and /watch's argument", () => {
    expect([UI.prWatchStatusKey("gave-up"), UI.prWatchStatusKey("nope"), UI.prWatchChecksKey("pending"), UI.prWatchChecksKey("")]).toEqual(["prw.status.gave-up", "prw.status.watching", "prw.checks.pending", "prw.checks.unknown"]);
    expect([UI.prWatchArg(""), UI.prWatchArg(" 12 "), UI.prWatchArg("STOP"), UI.prWatchArg("https://github.com/o/n/pull/1"), UI.prWatchArg("a b"), UI.prWatchArg("x".repeat(301))])
      .toEqual([{ start: "" }, { start: "12" }, { stop: "" }, { start: "https://github.com/o/n/pull/1" }, { usage: true }, { usage: true }]);
    // Stage 3.4k: list; stop <pr> (a number, #n, o/n#n, host/o/n#n, an address); anything else after stop: usage
    for (const [arg, want] of [["list", { list: true }], [" LIST ", { list: true }], ["stop 12", { stop: "12", number: 12 }], ["stop #12", { stop: "#12", number: 12 }], ["Stop  o/n#3", { stop: "o/n#3", repo: "o/n", number: 3 }],
      ["stop ghe.example.com/o/n#3", { stop: "ghe.example.com/o/n#3", host: "ghe.example.com", repo: "o/n", number: 3 }], ["stop https://GitHub.com/o/n/pull/4/files", { stop: "https://GitHub.com/o/n/pull/4/files", host: "github.com", repo: "o/n", number: 4 }],
      ["stop x", { usage: true }], ["stop 1 2", { usage: true }], ["stop #", { usage: true }], ["stop 1234567890", { usage: true }], ["stop o/n", { usage: true }], ["list x", { usage: true }], ["stopx", { start: "stopx" }]] as [string, unknown][]) {
      expect([arg, UI.prWatchArg(arg)]).toEqual([arg, want]);
    }
    const cmd = UI.COMMANDS.find((c: any) => c.name === "watch");
    expect(cmd).toMatchObject({ name: "watch", args: true, session: true });
  });

  test("every error code has its text (with its placeholders)", () => {
    withLocale("en", () => {
      for (const code of CODES) expect([code, UI.requestErrorText(code, "server text", { number: 7, max: 20, state: "closed", project: "q", host: "ghe.example.com" })]).toEqual([code, I18N.t(`err.${code}`, { number: 7, max: 20, state: "closed", project: "q", host: "ghe.example.com" })]);
      // Stage 3.4k: the session's cap; several watched and none named (params.numbers as the server sends it)
      expect(UI.requestErrorText("prw_session_full", "x", { max: 5 })).toBe("This session watches 5 PRs at most. Stop one first.");
      expect(UI.requestErrorText("prw_which", "x", { numbers: "#7, #8" })).toBe("This session watches several PRs (#7, #8). Say which one, e.g. /watch stop 12.");
      expect(I18N.t("err.prw_already")).toBe("err.prw_already"); // (retired: the same PR is that watch, another PR another watch)
      // Stage 3.4z: the project's name in the text
      expect(UI.requestErrorText("gh_unsafe_project", "x", { project: "dotfiles" })).toContain("“dotfiles”");
      // Stage 3.4j: the host in the text (twice: the sign-in command names it)
      expect(UI.requestErrorText("prw_host_signed_out", "x", { host: "ghe.example.com" })).toBe("The server's gh is not signed in to ghe.example.com. Run gh auth login --hostname ghe.example.com on the server, then try again.");
    });
  });
});

describe("the page", () => {
  test("every language has the texts, with the same placeholders as English; every key the fragment uses exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => /^(prw\.|note\.prw_|err\.prw_|err\.gh_(?:unsafe_project|unsafe_config|changed)$|ext\.pr-watch\.|cmd\.watch)/.test(k));
    for (const k of [...CODES.map((c) => `err.${c}`), ...["started", "merged", "closed", "expired", "gave_up", "failed", "stopped"].map((e) => `note.prw_${e}`), "ext.pr-watch.title", "ext.pr-watch.desc", "cmd.watch", "cmd.watch.args"]) {
      expect([k, keys.includes(k)]).toEqual([k, true]);
    }
    const used = [...frag.matchAll(/t\("((?:prw)\.[\w.-]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
    for (const s of ["watching", "merged", "closed", "gave-up", "expired", "failed"]) expect(`prw.status.${s}` in dicts.en!).toBe(true);
    for (const s of ["pending", "passed", "failed", "none", "unknown"]) expect(`prw.checks.${s}` in dicts.en!).toBe(true);
  });
});

describe("the card on a fake DOM", () => {
  class El extends FakeEl {
    href = ""; target = ""; rel = ""; title = "";
    querySelector(sel: string): El | null {
      for (const c of this.children as El[]) {
        if (sel.startsWith(".") ? (c.className || "").split(" ").includes(sel.slice(1)) : c.nodeName === sel.toUpperCase()) return c;
        const d = c.querySelector?.(sel);
        if (d) return d;
      }
      return null;
    }
  }
  const doc = { ...fakeDoc, createElement: (t: string) => new El(t.toUpperCase()) };
  const el = (tag: string, cls?: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const texts: Record<string, string> = { "prw.card": "PR watch · PR #{number}", "prw.cardFailed": "{count} failed", "prw.cardConflict": "Conflict", "prw.cardRemarks": "{count} comments", "prw.cardMore": "{count} more", "prw.openPr": "Open on GitHub", "prw.cardCut": "cut" };
  const t = (k: string, p: any = {}) => (texts[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p[n]));
  const icon = (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`);
  const fill = new Function("el", "icon", "t", "timeNode", "prWatchUrl", `"use strict";\n${fnBody(app, "fillPrEvent")}\n}\nreturn fillPrEvent;`)(el, icon, t, () => null, UI.prWatchUrl);

  test("what was found in the summary, the PR link, the text folded, cut when clipped; a bad address is no link", () => {
    expect(itemTypeRegs(app).find((r) => r.type === "pr-event")).toMatchObject({ make: "makeFoldCard", fill: "fillPrEvent" });
    expect(publicSource("app.d/pr-event.js")).not.toMatch(/\.style\b|style=|setProperty|innerHTML/);
    const n = el("details");
    fill(n, { type: "pr-event", number: 12, url: "https://github.com/o/n/pull/12", failed: ["test", "lint"], conflict: true, remarks: 3, more: 2, text: "[via PR watch] PR #12 …", clipped: true });
    expect(n.className).toBe("tool prw-card");
    const s = ser(n);
    expect(s).toContain('<summary><svg class="i git-pull-request ti"></svg><span class="prw-card-title">PR watch · PR #12</span><span class="chip prw-card-chip">2 failed</span><span class="chip prw-card-chip">Conflict</span><span class="chip prw-card-chip">3 comments</span><svg class="i chevron chev"></svg></summary>');
    expect(s).toContain('<a class="prw-card-link">Open on GitHub</a>');
    expect([(n.querySelector(".prw-card-link") as any).href, (n.querySelector(".prw-card-link") as any).rel]).toEqual(["https://github.com/o/n/pull/12", "noopener noreferrer"]);
    expect(s).toContain('<p class="prw-card-failed">test, lint</p><p class="prw-card-more">2 more</p><pre class="term prw-card-text">[via PR watch] PR #12 …</pre><p class="prw-cut">cut</p>');
    const m = el("details");
    fill(m, { type: "pr-event", number: 1, url: "javascript:alert(1)", failed: [], text: "x" });
    expect(ser(m)).not.toContain("prw-card-link");
    expect(ser(m)).not.toContain("prw-card-chip");
    // Stage 3.4j: a PR on an Enterprise host links to that host; a port there is no link
    const g = el("details");
    fill(g, { type: "pr-event", number: 12, url: "https://ghe.example.com/o/n/pull/12", failed: [], remarks: 1, text: "x" });
    expect([(g.querySelector(".prw-card-link") as any)?.href, (g.querySelector(".prw-card-link") as any)?.rel]).toEqual(["https://ghe.example.com/o/n/pull/12", "noopener noreferrer"]);
    const q = el("details");
    fill(q, { type: "pr-event", number: 12, url: "https://ghe.example.com:8443/o/n/pull/12", failed: [], text: "x" });
    expect(ser(q)).not.toContain("prw-card-link");
  });
});
