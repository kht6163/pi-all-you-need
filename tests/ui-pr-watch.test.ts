// PR watch in the UI (Stage 3.3j): lib.d/pr-watch.js (the state's watch read safely, status and checks keys, /watch's
// argument, the PR address that may become a link, the error codes), the prw.* / note.prw_* / err.prw_* /
// ext.pr-watch.* / cmd.watch texts in every language with the same placeholders, and app.d/pr-watch.js: its
// registrations (state 196, sessionOpen 196, sessionClose 166, relocalize 286, sessionMenu 66, launcher 66; the dialog
// overlay "pr-watch"; the "/watch" command; the "pr-event" card), the dialog's open / close / keyboard, the pill and the
// icon built by the fragment (no index.html edit), the card rendered on a fake DOM, CSS and no inline style.
// Browser-less (tests/e2e.d/pr-watch.ts uses it in Chrome). Run: bun test tests/ui-pr-watch.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { isHost } from "../src/github.ts";
import { appSource, commandRunner, cssSource, fnBody, hooks, itemTypeRegs, loadLib, menuEntry, overlayRegs, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/pr-watch.js");
const CODES = ["prw_off", "prw_subagent", "prw_bad_pr", "prw_not_session_repo", "prw_no_remote", "prw_no_pr", "prw_ambiguous", "prw_not_open", "prw_already", "prw_no_access",
  "prw_too_many", "prw_gh_missing", "prw_gh_signed_out", "prw_gh_busy", "prw_gh_failed", "prw_unavailable", "gh_unsafe_project",
  "gh_unsafe_config", "gh_changed", "prw_host_signed_out"];

describe("lib.d/pr-watch.js", () => {
  test("prWatchView: a well-formed watch, unknown values defaulted, only a PR's github.com address as a link", () => {
    const w = { repo: "o/n", number: 12, url: "https://github.com/o/n/pull/12", title: "T", branch: "b", status: "merged", by: "agent", checks: "failed", sent: 2, max: 10, note: "n", unchecked: true, ignored: 3 };
    expect(UI.prWatchView({ prWatch: w })).toEqual({ number: 12, repo: "o/n", url: "https://github.com/o/n/pull/12", title: "T", branch: "b", status: "merged", by: "agent", checks: "failed", sent: 2, max: 10, note: "n", unchecked: true, ignored: 3, host: "" });
    expect(UI.prWatchView({ prWatch: { number: 3, url: "javascript:alert(1)", status: "x", checks: "y", sent: -1 } })).toEqual({ number: 3, repo: "", url: "", title: "", branch: "", status: "watching", by: "user", checks: "", sent: 0, max: 10, note: "", unchecked: false, ignored: 0, host: "" });
    // Stage 3.4j: an Enterprise watch: its host, its address on that host; a host that is not one is left out
    expect(UI.prWatchView({ prWatch: { ...w, host: "ghe.example.com", url: "https://ghe.example.com/o/n/pull/12" } })).toMatchObject({ host: "ghe.example.com", url: "https://ghe.example.com/o/n/pull/12" });
    for (const h of ["github.com", "GHE.example.com", "x.github.com", "ghe.example.com:8443", "<b>x</b>", 5]) expect([h, UI.prWatchView({ prWatch: { ...w, host: h } }).host]).toEqual([h, ""]);
    // the browser's host check is the server's (src/github.ts isHost) over the same list: they must not drift
    for (const h of ["ghe.example.com", "acme.ghe.com", "a.b.c.example", "xn--bcher-kva.example", "github.com", "www.github.com", "api.github.com", "x.githubusercontent.com", "GHE.example.com", "ghe.example.com:8443",
      "10.0.0.1", "ghe", "ghe.example.com.", "ghe..example.com", "-x.example.com", "x-.example.com", "ghe.example.c0m", `${"a".repeat(64)}.com`, `${"a.".repeat(130)}com`, "", 5, null]) {
      { const got = UI.prWatchView({ prWatch: { ...w, host: h } }).host; expect([h, got !== "" && got === h]).toEqual([h, isHost(h)]); }
    }
    for (const s of [null, {}, { prWatch: { number: 0 } }, { prWatch: { number: "1" } }, { prWatch: "x" }]) expect(UI.prWatchView(s)).toBeNull();
    for (const [u, ok] of [["https://github.com/o/n/pull/1", true], ["https://github.com/o/n/pull/1/files", false], ["http://github.com/o/n/pull/1", false], ["https://github.com/o/n/pull/1?x", false],
      // Stage 3.4j: a PR's address on an Enterprise host (a lowercase DNS name, no port; never *.github.com)
      ["https://ghe.example.com/o/n/pull/3", true], ["https://github.com.evil/o/n/pull/1", true] /* (a host like any other: the server names it only for a watch on a host its gh is signed in to) */, ["https://ghe.example.com:8443/o/n/pull/3", false], ["http://ghe.example.com/o/n/pull/3", false],
      ["https://x.github.com/o/n/pull/3", false], ["https://GHE.example.com/o/n/pull/3", false], ["https://ghe.example.com/o/n/pull/3/files", false], ["https://u@ghe.example.com/o/n/pull/3", false],
      ["https://10.0.0.1/o/n/pull/3", false], ["javascript:alert(1)//https://ghe.example.com/o/n/pull/3", false]] as [string, boolean][]) {
      expect([u, UI.prWatchUrl(u) === u]).toEqual([u, ok]);
    }
  });

  test("keys and /watch's argument", () => {
    expect([UI.prWatchStatusKey("gave-up"), UI.prWatchStatusKey("nope"), UI.prWatchChecksKey("pending"), UI.prWatchChecksKey("")]).toEqual(["prw.status.gave-up", "prw.status.watching", "prw.checks.pending", "prw.checks.unknown"]);
    expect([UI.prWatchArg(""), UI.prWatchArg(" 12 "), UI.prWatchArg("STOP"), UI.prWatchArg("https://github.com/o/n/pull/1"), UI.prWatchArg("a b"), UI.prWatchArg("x".repeat(301))])
      .toEqual([{ start: "" }, { start: "12" }, { stop: true }, { start: "https://github.com/o/n/pull/1" }, { usage: true }, { usage: true }]);
    const cmd = UI.COMMANDS.find((c: any) => c.name === "watch");
    expect(cmd).toMatchObject({ name: "watch", args: true, session: true });
  });

  test("every error code has its text (with its placeholders)", () => {
    withLocale("en", () => {
      for (const code of CODES) expect([code, UI.requestErrorText(code, "server text", { number: 7, max: 20, state: "closed", project: "q", host: "ghe.example.com" })]).toEqual([code, I18N.t(`err.${code}`, { number: 7, max: 20, state: "closed", project: "q", host: "ghe.example.com" })]);
      expect(UI.requestErrorText("prw_already", "x", { number: 7 })).toBe("This session watches PR #7 already. Stop that first.");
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
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    for (const l of Object.keys(dicts)) for (const k of keys) {
      expect([l, k, typeof dicts[l]![k]]).toEqual([l, k, "string"]);
      expect([l, k, holes(dicts[l]![k]!)]).toEqual([l, k, holes(dicts.en![k]!)]);
    }
  });

  test("registrations: the track's orders (ending in 6), the dialog an overlay, /watch, the card after its fill", () => {
    const mine: [string, string, number][] = [["state", "syncPrWatch", 196], ["sessionOpen", "() => { closePrWatch(); prwWatch = null; prwSyncChip(); }", 196],
      ["sessionClose", "() => { closePrWatch(); prwWatch = null; prwSyncChip(); }", 166], ["relocalize", "() => { labelPrWatch(); prwSyncChip(); renderPrWatch(); }", 286]];
    for (const [hook, fn, order] of mine) expect([hook, hooks(app, hook).find((x) => x.fn === fn)?.order]).toEqual([hook, order]);
    for (const hook of ["launcher", "sessionMenu"]) expect([hook, hooks(frag, hook).map((h) => h.order)]).toEqual([hook, [66]]);
    expect(menuEntry(app, "sessionMenu", "pr-watch")).toBe('(menu, s) => menu.item({ act: "pr-watch", icon: "git-pull-request", label: "prw.menu", hidden: s.id !== current || prwIsSub(), run: () => openPrWatch() })');
    const ov = overlayRegs(app).find((o) => o.name === "pr-watch");
    expect(ov).toMatchObject({ close: "() => closePrWatch()", closeOn: { login: 66, hashchange: 26, "open:overlay": 16, "open:menu": 16, "open:launcher": 36, "open:settings": 46, settings: 36 } });
    const cmd = commandRunner(app, "watch");
    for (const s of ["prWatchArg(arg)", 'prwRequest(sid, "DELETE")', 'prwRequest(sid, "POST", a.start ? { pr: a.start } : {})', 'return () => t("prw.cmdUsage");']) expect([s, cmd.includes(s)]).toEqual([s, true]);
    const card = itemTypeRegs(app).find((r) => r.type === "pr-event");
    expect(card).toMatchObject({ make: "makeFoldCard", fill: "fillPrEvent" });
    expect(app).toContain(`${fnBody(app, "fillPrEvent")}\n}\n${card!.line}\n`);
    // opening: the menus close, Back closes it, the page behind goes inert; closing undoes both; Esc, Enter, Tab
    const open = fnBody(app, "openPrWatch");
    for (const s of ['App.closeOverlays("open:overlay");', 'backStack.open("pr-watch", () => closePrWatch(true));', '$("app").inert = true;']) expect([s, open.includes(s)]).toEqual([s, true]);
    const close = fnBody(app, "closePrWatch");
    for (const s of ['backStack.close("pr-watch");', '$("app").inert = false;', "syncInert();"]) expect([s, close.includes(s)]).toEqual([s, true]);
    const build = fnBody(app, "buildPrWatch");
    for (const s of ['if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePrWatch(true); return; }', 'e.target.id === "prw-pr"', 'e.key === "Tab"', 'panel.setAttribute("aria-modal", "true");']) expect([s, build.includes(s)]).toEqual([s, true]);
    // Stop asks first, in the dialog (Cancel / Stop); the switch's button opens Settings > Extensions
    const act = fnBody(app, "prwDo");
    expect(act).toContain('if (act === "stop" || act === "keep") {');
    expect(fnBody(app, "renderPrWatch")).toContain('row.append(prwButton("keep", "prw.cancel", "btn-outline"), prwButton("stop-yes", "prw.stop", "sp-danger"));');
    // Stage 3.4j: an Enterprise watch's label names its host before o/n (the link: prWatchUrl's address on that host)
    expect(fnBody(app, "renderPrWatch")).toContain('t("prw.pr", { number: w.number, repo: w.host ? `${w.host}/${w.repo}` : w.repo })');
    expect(act).toContain('openSettings("extensions")');
  });

  test("the pill and the icon are the fragment's own (no index.html edit); links open GitHub safely; CSS; no inline style", () => {
    expect(fnBody(app, "prwChipNode")).toContain('$("sched-chip").before(b);');
    expect(publicSource("index.html")).not.toContain("prw-");
    expect(frag).toContain('sym.id = "i-git-pull-request";');
    for (const f of ["renderPrWatch", "fillPrEvent"]) {
      const body = fnBody(app, f);
      expect([f, body.includes('a.rel = "noopener noreferrer";'), body.includes('a.target = "_blank";')]).toEqual([f, true, true]);
    }
    expect(fnBody(app, "fillPrEvent")).toContain("const url = prWatchUrl(item.url);");
    expect(frag).not.toMatch(/\.style\b|style=|setProperty|innerHTML/);
    expect(frag).not.toMatch(/ans-copy|tool-full|msg-edit|q-withdraw/);
    const css = cssSource();
    for (const sel of [".prw-chip{", ".prw-chip[data-checks=failed]::after{", ".prw-panel{", ".tool.prw-card .prw-card-text{", ".prw-facts{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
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
