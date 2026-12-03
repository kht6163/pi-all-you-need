// PR comment in the UI, Stage 3.5b (D115): lib.d/pr-comment.js (a proposal read safely, the one a call's card shows —
// its id AND nonce —, its size, the warnings, the confirm dialog's rows, the error codes) and app.d/pr-comment.js's part
// under the call (its registrations, server strings as text only, no native form controls, no autofocus, the confirm
// dialog's arguments all functions and no `plain`, the requests with the hash) and css.d. Browser-less; tests/e2e.d/
// pr-comment.ts posts and rejects under the call in a real page.
// Run: bun test tests/ui-pr-comment.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hooks, hookFns, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const dicts = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;
const UI = loadLib();

const H = "a".repeat(64);
const raw = (o: Record<string, unknown> = {}) => ({
  id: 3, nonce: "0123456789ab", repo: "acme/api", private: false, number: 12, url: "https://github.com/acme/api/pull/12", title: "Fix the parser", body: "Line one\nLine two 😀\n",
  hash: H, warnings: { links: ["example.com"], mentions: [] }, counts: { links: 12, mentions: 0 }, status: "pending", createdAt: 1, masked: false, firstRepo: true, ...o,
});

describe("lib.d/pr-comment.js", () => {
  test("prCommentState reads a proposal safely; prCommentList / prCommentFind (id AND nonce); prCommentStats", () => {
    const p = UI.prCommentState(raw({ auto: "webhook", commentUrl: "https://github.com/acme/api/pull/12#issuecomment-5", error: "prc_gh_busy" }));
    expect(p).toEqual({
      id: 3, nonce: "0123456789ab", repo: "acme/api", private: false, number: 12, url: "https://github.com/acme/api/pull/12", title: "Fix the parser", body: "Line one\nLine two 😀\n", hash: H,
      links: ["example.com"], mentions: [], nLinks: 12, nMentions: 0, auto: "webhook", status: "pending", error: "prc_gh_busy", errorParams: {}, commentUrl: "https://github.com/acme/api/pull/12#issuecomment-5",
      masked: false, firstRepo: true, lines: 2, chars: 20,
    });
    // (review of 3.5b) a refusal's params as the server kept them: plain names, short strings or integers, 4 at most
    expect(UI.prCommentState(raw({ errorParams: { project: "P".repeat(100), n: 3, "<b>": "x", deep: { a: 1 } } })).errorParams).toEqual({ project: "P".repeat(80), n: 3 });
    expect(UI.prCommentState(raw({ errorParams: ["x"] })).errorParams).toEqual({});
    // links only to the PR and its comment on github.com; unknown values fall back
    const odd = UI.prCommentState(raw({ url: "javascript:alert(1)", commentUrl: "https://evil.example/acme/api/pull/12#issuecomment-5", status: "hacked", auto: "x", error: "<b>", hash: "zz", firstRepo: undefined }));
    expect([odd.url, odd.commentUrl, odd.status, odd.auto, odd.error, odd.hash, odd.firstRepo]).toEqual(["", "", "unknown", "", "", "", true]);
    // (Stage 6.0g, D332) every source the server names keeps its hint, "unknown" too
    for (const s of require("../src/pr-comment.ts").PRC_AUTO as string[]) expect([s, UI.prCommentState(raw({ auto: s })).auto]).toEqual([s, s]);
    for (const bad of [null, {}, raw({ id: 0 }), raw({ nonce: "x" }), raw({ number: "12" }), raw({ repo: "../x" }), raw({ body: 5 })]) expect(UI.prCommentState(bad)).toBeNull();
    const list = UI.prCommentList({ proposals: [raw(), null, raw({ id: 4, nonce: "ffffffffffff" })] });
    expect(list.map((x: any) => x.id)).toEqual([3, 4]);
    expect(UI.prCommentFind(list, { id: 3, nonce: "0123456789ab" })?.id).toBe(3);
    expect(UI.prCommentFind(list, { id: 3, nonce: "ffffffffffff" })).toBeNull(); // (a fork's inherited call: another nonce)
    expect(UI.prCommentFind(null, { id: 3, nonce: "0123456789ab" })).toBeNull();
    expect([UI.prCommentStats("a\nb\n"), UI.prCommentStats("a\nb"), UI.prCommentStats("")]).toEqual([{ lines: 2, chars: 4 }, { lines: 2, chars: 3 }, { lines: 0, chars: 0 }]);
  });

  test("warnings and the confirm dialog's rows (repository and visibility, PR, size, links, first time, bots); error texts", () => {
    withLocale("en", () => {
      const p = UI.prCommentState(raw());
      // (review of 3.5b) the hosts are listed once each: "…" only when 10 were listed and there are more links
      expect(UI.prCommentWarnings(p)).toEqual([["prc.links", { count: 12, hosts: "example.com" }]]);
      const ten = Array.from({ length: 10 }, (_, i) => `h${i}.example`);
      expect(UI.prCommentWarnings(UI.prCommentState(raw({ warnings: { links: ten, mentions: [] } })))).toEqual([["prc.links", { count: 12, hosts: `${ten.join(", ")}, …` }]]);
      expect(UI.prCommentWarnings(UI.prCommentState(raw({ warnings: { links: ten, mentions: [] }, counts: { links: 10, mentions: 0 } })))).toEqual([["prc.links", { count: 10, hosts: ten.join(", ") }]]);
      // one line, one character: singular in English
      expect(UI.prCommentConfirmRows(UI.prCommentState(raw({ body: "x" })))[5]).toEqual(["prc-cf-v", "1 line · 1 character"]);
      expect(UI.prCommentConfirmRows(p)).toEqual([
        ["prc-cf-k", "Repository"], ["prc-cf-v prc-cf-repo", "acme/api (public)"], ["prc-cf-k", "PR"], ["prc-cf-v", "#12 Fix the parser"],
        ["prc-cf-k", "Length"], ["prc-cf-v", "2 lines · 20 characters"], ["prc-cf-k", "Note"], ["prc-cf-v", "12 links: example.com"],
        ["cf-warn prc-cf-w", "This project has never posted to acme/api: check that this is the repository you mean (the agent's remote chose it)."],
        ["cf-warn prc-cf-w", "Once posted, this repository's comment bots and workflows may act on it with your rights."],
      ]);
      const known = UI.prCommentConfirmRows(UI.prCommentState(raw({ private: true, firstRepo: false, counts: { links: 0, mentions: 0 }, warnings: { links: [], mentions: [] } })));
      expect(known.map((r: any) => r[1])).toEqual(["Repository", "acme/api (private)", "PR", "#12 Fix the parser", "Length", "2 lines · 20 characters", "Once posted, this repository's comment bots and workflows may act on it with your rights."]);
      expect(UI.requestErrorText("prc_changed", "server text")).toBe("This is not the comment you looked at. Look again.");
      expect(UI.requestErrorText("prc_mention_other", "x", { name: "alice" })).toBe("A comment cannot mention anyone (@alice).");
      expect(UI.prCommentReason("prc_moved")).toBe("The repository changed since you looked (renamed, moved, replaced, or made public or private).");
      // (review of 3.5b) a stored refusal with params: no "{project}" left on the card
      expect(UI.prCommentReason("gh_unsafe_project", { project: "Proj A" })).toContain("Proj A");
      expect(UI.prCommentReason("gh_unsafe_project", { project: "Proj A" })).not.toContain("{");
      // every prc_* code the server answers has its text; gh_* are PR watch's (registered once)
      for (const code of ["bad_pr_comment", "prc_no_such", "prc_off", "prc_busy", "prc_decided", "prc_changed", "prc_subagent", "prc_moved", "prc_not_open", "prc_no_access", "prc_gh_busy", "prc_gh_missing",
        "prc_gh_signed_out", "prc_gh_failed", "prc_gh_refused", "prc_unknown", "prc_too_long", "prc_empty", "prc_mention", "prc_mention_other", "prc_hidden", "prc_secret", "prc_secret_like", "prc_bot_command", "prc_command", "prc_image",
        "gh_unsafe_project", "gh_unsafe_config", "gh_changed"]) {
        expect([code, UI.requestErrorText(code, "SERVER") !== "SERVER"]).toEqual([code, true]);
      }
      withLocale("ko", () => { expect(I18N.t("prc.badge.pending")).toBe("대기 중"); expect(UI.prCommentConfirmRows(UI.prCommentState(raw()))[1][1]).toBe("acme/api (공개)"); });
    });
  });

  test("i18n: the section's keys in every locale; the switch's description warns about --auth off (user decision 1)", () => {
    for (const l of I18N_LOCALES) {
      for (const k of ["ext.pr-comment.title", "ext.pr-comment.desc", "prc.botsWarn", "prc.firstRepoWarn", "note.prc_posted", "note.prc_unknown", "err.prc_gh_refused"]) expect([l, k, typeof dicts[l]?.[k]]).toEqual([l, k, "string"]);
      expect([l, dicts[l]!["ext.pr-comment.desc"]!.includes("--auth off")]).toEqual([l, true]);
    }
    expect(dicts.en!["ext.pr-comment.desc"]).toContain("tailnet peers, local processes on this machine, enabled host MCP servers");
    for (const s of ["webhook", "pr-watch", "schedule", "team", "subagent", "pip", "background", "unknown"]) for (const l of I18N_LOCALES) expect([l, s, typeof dicts[l]![`prc.auto.${s}`]]).toEqual([l, s, "string"]);
    for (const s of ["pending", "posting", "posted", "rejected", "failed", "unknown", "missing"]) for (const l of I18N_LOCALES) expect([l, s, typeof dicts[l]![`prc.badge.${s}`]]).toEqual([l, s, "string"]);
  });
});

describe("app.d/pr-comment.js and css.d", () => {
  const app = appSource();
  const frag = publicSource("app.d/pr-comment.js"), lib = publicSource("lib.d/pr-comment.js"), css = publicSource("css.d/pr-comment.css");
  test("registrations: toolCard 58, state 198, sessionOpen 198, relocalize 288", () => {
    expect(hooks(app, "toolCard").filter((h) => h.fn === "prcCallCard").map((h) => h.order)).toEqual([58]);
    expect(hooks(app, "state").filter((h) => h.fn === "syncPrcState").map((h) => h.order)).toEqual([198]);
    expect(hooks(app, "sessionOpen").filter((h) => h.fn.includes("prcCalls")).map((h) => h.order)).toEqual([198]);
    expect(hooks(app, "relocalize").filter((h) => h.fn.includes("prcRender")).map((h) => h.order)).toEqual([288]);
    expect(hookFns(app, "toolCard")).toEqual(expect.arrayContaining(["prcCallCard"])); // (memory's toolCard 53: React since Stage 8.2e)
    for (const h of ["toolCard", "state", "sessionOpen", "relocalize"]) { const o = hooks(app, h).map((x) => x.order); expect([h, o.length]).toEqual([h, new Set(o).size]); }
  });

  test("the card: server strings as text only, no native form controls, no autofocus, no inline style; a card matches by id and nonce", () => {
    for (const src of [frag, lib]) {
      for (const bad of ["innerHTML", "outerHTML", "insertAdjacentHTML", "fillMarkdown", "autofocus", ".focus()", ".style.", 'setAttribute("style"', "<select", "\"select\"", "checkbox", "\"input\""]) {
        // (the card's own line gets the focus back after a decision only: app.js lineFocus, its summary, never a button)
        if (bad === ".focus()") { expect(src.split(".focus()").length - 1).toBe(0); continue; }
        expect([bad, src.includes(bad)]).toEqual([bad, false]);
      }
    }
    expect(frag.split("lineFocus(n);").length - 1).toBe(2);
    expect(fnBody(app, "lineFocus").match(/\.focus\(\)/g)).toEqual([".focus()"]); // (sm's)
    const card = fnBody(app, "prcCallCard");
    expect(card).toContain('if (item.name !== "pr_comment" || !item.prComment || !current) return;');
    expect(card).toContain("window.PiaynLib.prCommentFind(list, item.prComment)");
    expect(card).toContain('parts.push(el("div", "prc-body", p.body));');
    expect(card).toContain('el("span", "prc-repo", p.repo)');
    expect(card).toContain("if (!n.dataset.user) n.open = true;");
    expect(card).toContain("box.__sig === sig");
    expect(card).toContain("postB.disabled = busy || p.masked || !p.hash;");
    // (review of 3.5b) the auto hint is a line of its own (a badge does not wrap at 390px); the request's error line is
    // left out when the stored outcome says it already (one reason, one alert); the redraw before a post keeps the focus
    expect(card).toContain('parts.push(el("p", "prc-auto", t("prc.auto"');
    expect(card).not.toContain('"badge prc-auto"');
    expect(card).toContain('!(p && (st === "failed" || st === "unknown" || (m0.code && p.error === m0.code)))');
    expect(card).toContain("prCommentReason(p.error, p.errorParams)");
    const act = fnBody(app, "prcAct");
    expect(act.indexOf("lineFocus(n);")).toBeGreaterThan(act.indexOf("prcRender();"));
    expect(act.indexOf("lineFocus(n);")).toBeLessThan(act.indexOf("await api("));
    expect(fnBody(app, "prcLink")).toContain('a.rel = "noopener noreferrer";');
    // a failed load is not started again by the render it ends with
    expect(fnBody(app, "prcList")).toContain("if (!prcCalls.list && !prcCalls.loading && !prcCalls.failed) void prcLoad(sid);");
    expect(fnBody(app, "prcLoad").indexOf("prcCalls.failed = true;")).toBeGreaterThan(fnBody(app, "prcLoad").indexOf("catch (err)"));
  });

  test("Post…: the confirm dialog (all arguments functions, no plain: a red button), then the hash; Reject; CSS", () => {
    const act = fnBody(app, "prcAct");
    const m = /confirmDanger\(\{([^\n]*)\}\)/.exec(act);
    expect(m).not.toBeNull();
    const args = m![1]!.split(/, (?=\w+: )/).map((x) => x.trim());
    expect(args.map((a) => a.split(":")[0])).toEqual(["title", "body", "ok", "cancel"]);
    for (const a of args) expect([a, /^\w+: \(\) => /.test(a)]).toEqual([a, true]);
    expect(m![1]).not.toContain("plain");
    expect(act).toContain('{ action: "post", id: p.id, expect: p.hash }');
    expect(act).toContain('{ action: "reject", id: p.id }');
    for (const s of [".prc-body{", "white-space:pre-wrap", "unicode-bidi:isolate", ".cf-body:has(> .prc-cf-k){", ".prc-call-badge[data-state=\"pending\"]", ".tool-body:has(> .prc-call[data-state=\"pending\"])"]) expect([s, css.includes(s)]).toEqual([s, true]);
    expect(/\.prc-body\{[^}]*(max-height|overflow:\s*(auto|scroll))/.test(css)).toBe(false); // (every line shows: no inner scroll)
    expect(cssSource()).toContain(".prc-repo{");
    expect(css).toContain("font-family:var(--font-mono)");
    expect(css).not.toContain("var(--mono");
  });
});
