// Push in the UI, Stage 3.5e (D116): lib.d/push.js (a preview read safely at its target check or ready, a push's
// result and its compare link only on github.com, the warnings grouped by kind, the typed confirmation, "/push"'s
// argument, a refusal's params made flat, the error codes) and app.d/push.js (its registrations with design push.md
// §9.2's orders, the dialog's overlay, "/push", the SSE switch handlers, server strings as text only, the shared form
// controls with the busy flag, no native controls, no autofocus, no Enter that pushes), the i18n section in four
// languages (the switch's --auth off warning, user decision 2), the sprite's upload icon and css.d. Browser-less;
// tests/e2e.d/push.ts pushes through the dialog in Chrome.
// Run: bun test tests/ui-push.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, commandRunner, cssSource, extSwitchSource, fnBody, hooks, htmlSource, loadLib, menuEntry, overlayRegs, publicSource, sseRegs, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const dicts = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;
const UI = loadLib();
const H = "0123456789abcdef0123456789abcdef01234567";
const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const ready = (o: Record<string, unknown> = {}) => ({ preview: {
  stage: "ready", token: TOKEN, repo: "acme/api", remote: "origin", remotes: ["origin", "upstream"], private: false, defaultBranch: "main", branch: "feat/login", sha: H, newBranch: true,
  target: "same", ahead: 3, commits: [{ sha7: "0123456", subject: "Add login", author: "A", authorEmail: "a@x", committer: "C", committerEmail: "c@y" }], more: 2,
  diffstat: { files: 12, added: 340, removed: 21 }, warnings: [{ kind: "secret_like", sha7: "0123456", path: "src/x.ts" }, { kind: "ci_config", path: ".gitmodules" }], needs: { acks: ["secret_like", "ci_config"] }, expiresAt: 5, ...o,
} });
const CODES = ["bad_push", "push_off", "push_subagent", "push_busy", "push_running", "push_detached", "push_branch_name", "push_no_remote", "push_host_unsupported", "push_moved", "push_no_access",
  "push_archived", "push_too_large", "push_default_branch", "push_branch_exists", "push_empty_remote", "push_up_to_date", "push_behind", "push_no_commits", "push_not_ff", "push_unrelated",
  "push_ci_files", "push_secret", "push_lfs", "push_unscannable", "push_bad_objects", "push_retype", "push_ack", "push_no_preview", "push_expired", "push_changed", "push_remote_changed",
  "push_rejected", "push_gh_busy", "push_gh_missing", "push_gh_signed_out", "push_git_missing", "push_git_changed", "push_failed"];

describe("lib.d/push.js", () => {
  test("pushPreview reads a target check and a ready preview safely; pushResult and the compare link (github.com only)", () => {
    expect(UI.pushPreview({ preview: { stage: "target", token: TOKEN, repo: "acme/api", private: true, target: "changed", previousRepo: "acme/old", needs: { retype: "repo", acks: [] }, expiresAt: 9 } }))
      .toEqual({ stage: "target", token: TOKEN, repo: "acme/api", private: true, target: "changed", previousRepo: "acme/old", needs: { retype: "repo", acks: [] }, expiresAt: 9 });
    const p = UI.pushPreview(ready());
    expect(p).toMatchObject({ stage: "ready", branch: "feat/login", sha: H, ahead: 3, more: 2, newBranch: true, remote: "origin", remotes: ["origin", "upstream"], diffstat: { files: 12, added: 340, removed: 21 },
      warnings: [{ kind: "secret_like", sha7: "0123456", path: "src/x.ts" }, { kind: "ci_config", sha7: "", path: ".gitmodules" }], needs: { retype: "", acks: ["secret_like", "ci_config"] } });
    // odd values fall back or drop; what is not a preview is null
    const odd = UI.pushPreview(ready({ remote: "fork", remotes: ["x", "upstream"], warnings: [{ kind: "other" }, null], needs: { retype: "x", acks: ["all", "large_change"] }, commits: [{ sha7: "<b>" }], previousRepo: "../x" }));
    expect([odd.remote, odd.remotes, odd.warnings, odd.needs, odd.commits, odd.previousRepo]).toEqual(["origin", ["upstream"], [], { retype: "", acks: ["large_change"] }, [], ""]);
    for (const bad of [null, {}, { preview: null }, ready({ stage: "done" }), ready({ token: "x" }), ready({ repo: "../x" }), ready({ repo: "a/b/c" }), ready({ sha: "zz" }), ready({ ahead: 0 }), ready({ branch: "a b" })]) expect(UI.pushPreview(bad)).toBeNull();
    expect(UI.pushResult({ ok: true, pushed: { repo: "acme/api", branch: "feat/login", sha: H, newBranch: true, compareUrl: "https://github.com/acme/api/compare/main...feat/login" } }))
      .toEqual({ repo: "acme/api", branch: "feat/login", sha: H, sha7: "0123456", newBranch: true, compareUrl: "https://github.com/acme/api/compare/main...feat/login" });
    for (const u of ["javascript:alert(1)//https://github.com/a/b/compare/m...f", "https://evil.example/acme/api/compare/main...f", "http://github.com/acme/api/compare/main...f", "https://github.com/acme/api/pull/1", "https://github.com/acme/api/compare/main...f?x=1", "https://u@github.com/acme/api/compare/m...f"]) {
      expect([u, UI.pushCompareUrl(u)]).toEqual([u, ""]);
    }
    expect(UI.pushResult({ ok: true, pushed: { repo: "acme/api", branch: "f", sha: H, compareUrl: "https://evil.example/x" } }).compareUrl).toBe("");
    for (const bad of [null, { ok: false, pushed: {} }, { ok: true, pushed: { repo: "x", branch: "f", sha: H } }, { ok: true, pushed: { repo: "a/b", branch: "f", sha: "x" } }]) expect(UI.pushResult(bad)).toBeNull();
  });

  test("warnings by kind (one acknowledgement each, review B7), the typed confirmation, /push's argument", () => {
    const p = UI.pushPreview(ready({ warnings: [...Array.from({ length: 12 }, (_, i) => ({ kind: "secret_like", sha7: "0123456", path: `f${i}` })), { kind: "large_change" }], needs: { acks: ["secret_like", "large_change"] } }));
    const g = UI.pushWarningGroups(p);
    expect(g.map((x: any) => [x.kind, x.places.length, x.more])).toEqual([["secret_like", 10, 2], ["large_change", 0, 0]]);
    expect(g[0].places[0]).toBe("0123456 f0");
    expect(UI.pushWarningGroups(UI.pushPreview(ready({ warnings: [], needs: { acks: [] } })))).toEqual([]);
    const target = UI.pushPreview({ preview: { stage: "target", token: TOKEN, repo: "acme/api", needs: { retype: "repo" } } });
    expect([UI.pushRetypeOk(target, " ACME/API "), UI.pushRetypeOk(target, "acme/ap"), UI.pushRetypeOk(target, ""), UI.pushRetypeOk(null, "acme/api")]).toEqual([true, false, false, false]);
    const rb = UI.pushPreview(ready({ branch: "release/1", needs: { retype: "branch", acks: [] } }));
    expect([UI.pushRetypeOk(rb, "release/1"), UI.pushRetypeOk(rb, "RELEASE/1")]).toEqual([true, false]); // (a branch exactly)
    expect([UI.pushArg(""), UI.pushArg(" upstream "), UI.pushArg("origin"), UI.pushArg("fork")]).toEqual([{}, { remote: "upstream" }, { remote: "origin" }, { usage: true }]);
    expect(UI.COMMANDS.find((c: any) => c.name === "push")).toMatchObject({ name: "push", args: "[origin|upstream]", session: true });
  });

  test("every error code has its text; a refusal's lists made flat (paths, places, kinds, the reason)", () => {
    withLocale("en", () => {
      for (const code of CODES) expect([code, UI.requestErrorText(code, "SERVER") !== "SERVER"]).toEqual([code, true]);
      expect(UI.pushErrorText("push_ci_files", "x", { paths: [".github/workflows/a.yml", ".github/actions/b", 5] })).toBe("The commits change GitHub Actions workflows or actions (.github/workflows/a.yml, .github/actions/b): piayn does not push those.");
      // (Stage 3.7x) a branch from an older commit of the default branch: its own text (rebase), not "the commits change"
      expect(UI.pushErrorText("push_ci_files", "x", { paths: [".github/workflows/deploy.yml"], stale: 1 })).toBe("This branch starts from an older commit of the default branch, and its GitHub Actions workflows or actions (.github/workflows/deploy.yml) are not the default branch's now: rebase it onto the default branch, then check again.");
      withLocale("ko", () => expect(UI.pushErrorText("push_ci_files", "x", { paths: ["a"], stale: 1 })).toContain("rebase"));
      expect(UI.pushErrorText("push_ci_files", "x", { paths: ["a"], stale: "1" })).toContain("The commits change");
      expect(UI.pushErrorText("push_secret", "x", { where: [{ sha7: "0123456", path: "src/k.ts" }, { sha7: "89abcde" }, { sha7: "<b>" }] })).toBe("The commits hold a secret (a known value, the login token or a GitHub token) at 0123456 src/k.ts, 89abcde: remove it from the history.");
      // push_lfs: where the pointer is when the server found it (GitHub's own GH008 names none)
      expect(UI.pushErrorText("push_lfs", "x", { where: [{ sha7: "0123456", path: "big.bin" }] })).toBe("The commits use Git LFS (0123456 big.bin): push them from a terminal with git-lfs.");
      expect(UI.pushErrorText("push_lfs", "x", {})).toBe("The commits use Git LFS: push them from a terminal with git-lfs.");
      expect(UI.pushErrorText("push_ack", "x", { acks: ["secret_like", "ci_config", "evil"] })).toBe("Check every warning first (text that looks like a secret, configuration files).");
      expect(UI.pushErrorText("push_rejected", "x", { reason: "non-fast-forward" })).toBe("GitHub refused the push: GitHub's branch moved on (not a fast-forward).");
      expect(UI.pushErrorText("push_rejected", "x", { reason: "<b>" })).toBe("GitHub refused the push: GitHub gave no reason the server could read.");
      expect(UI.pushErrorText("push_default_branch", "x", { branch: "main" })).toContain("(main)");
      expect(UI.pushErrorText("gh_unsafe_project", "x", { project: "Proj A" })).toContain("Proj A");
      expect(UI.pushErrorText("project_unavailable", "x", { reason: "project_removed" })).not.toContain("{");
      expect(UI.pushErrorText("nope", "server words")).toBe("server words");
      // a kind acknowledged with no place listed (=0) and the plural forms
      expect([0, 1, 2].map((n) => I18N.t("push.warnLine.ci_config", { count: n }))).toEqual(["Configuration files change", "1 configuration file changes", "2 configuration files change"]);
      withLocale("ko", () => expect([0, 3].map((n) => I18N.t("push.warnLine.secret_like", { count: n }))).toEqual(["비밀 값처럼 보이는 글자", "비밀 값처럼 보이는 글자 3곳"]));
      // (the codes the server answers without params leave no placeholder)
      const withParams = new Set(["push_no_remote", "push_host_unsupported", "push_moved", "push_default_branch", "push_branch_exists", "push_ci_files", "push_secret", "push_ack", "push_rejected"]);
      for (const code of CODES.filter((x) => !withParams.has(x))) expect([code, UI.pushErrorText(code, "x", {}).includes("{")]).toEqual([code, false]);
    });
  });

  test("i18n: the same keys and placeholders in every language; the switch's description warns about --auth off (user decision 2)", () => {
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("push.") || k.startsWith("err.push_") || k === "err.bad_push" || k.startsWith("ext.push.") || k === "note.push_done" || k.startsWith("cmd.push"));
    expect(keys.length).toBeGreaterThan(90);
    const holes = (s: string) => [...s.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]).filter((x, i, a) => a.indexOf(x) === i).sort();
    for (const l of I18N_LOCALES) for (const k of keys) expect([l, k, typeof dicts[l]![k], holes(dicts[l]![k] ?? "")]).toEqual([l, k, "string", holes(dicts.en![k]!)]);
    for (const l of I18N_LOCALES) expect([l, dicts[l]!["ext.push.desc"]!.includes("--auth off")]).toEqual([l, true]);
    expect(dicts.en!["ext.push.desc"]).toContain("anyone who can reach this server (tailnet peers, local processes on this machine, enabled host MCP servers) can push under your GitHub account");
    // every key the fragment names exists
    const frag = publicSource("app.d/push.js") + publicSource("lib.d/push.js");
    for (const m of frag.matchAll(/"(push\.[\w.-]+)"/g)) expect([m[1], typeof dicts.en![m[1]!]]).toEqual([m[1], "string"]);
    for (const k of ["secret_like", "ci_config", "large_change"]) for (const p of ["push.warnLine.", "push.ack.", "push.warn."]) expect([p + k, typeof dicts.en![p + k]]).toEqual([p + k, "string"]);
    for (const r of ["non-fast-forward", "stale", "protected", "other"]) expect(typeof dicts.en![`push.rejected.${r}`]).toBe("string");
  });
});

describe("app.d/push.js, css.d/push.css, the sprite", () => {
  const app = appSource();
  const frag = publicSource("app.d/push.js"), lib = publicSource("lib.d/push.js"), css = publicSource("css.d/push.css");
  test("registrations (design §9.2): sessionMenu 68, launcher 68, sessionOpen 178, sessionClose 168, relocalize 278; the overlay; SSE extensions 108 and open 118; /push", () => {
    for (const [hook, fn, order] of [["sessionOpen", "pushOpened", 178], ["sessionClose", "pushClosed", 168], ["relocalize", "pushRelocalized", 278]] as const) expect([hook, hooks(app, hook).filter((x) => x.fn === fn).map((x) => x.order)]).toEqual([hook, [order]]);
    for (const hook of ["launcher", "sessionMenu"]) expect([hook, hooks(frag, hook).map((h) => h.order)]).toEqual([hook, [68]]);
    for (const h of ["sessionOpen", "sessionClose", "relocalize", "launcher", "sessionMenu"]) { const o = hooks(app, h).map((x) => x.order); expect([h, o.length]).toEqual([h, new Set(o).size]); }
    const entry = menuEntry(app, "sessionMenu", "push");
    expect(entry).toContain('hidden: !pushMenuShown(s)');
    expect(entry).toContain("askPushSwitch();"); // (Stage 3.7w: not known yet, asked when the menu opens, joining a GET under way)
    expect(fnBody(app, "askPushSwitch")).toContain("if (pushOn === null && !pushSwitchLoading) void loadPushSwitch();");
    expect(fnBody(app, "pushMenuShown")).toContain("return !!s && s.id === current && pushOn === true && !pushIsSub();");
    expect(entry).toContain('icon: "upload", label: "push.menu"');
    expect(hooks(frag, "launcher")[0]!.fn).toContain('if (current && pushOn === true && !pushIsSub())');
    const ov = overlayRegs(app).find((o) => o.name === "push");
    expect(ov?.closeOn).toEqual({ login: 68, hashchange: 28, "open:overlay": 18, "open:menu": 18, "open:launcher": 38, "open:settings": 48, settings: 38 });
    const sse = sseRegs(app).filter((r) => r.fn === "onPushSwitch" || r.fn === "loadPushSwitch").map((r) => [r.event, r.fn, r.stream, r.order]);
    expect(sse).toEqual([["extensions", "onPushSwitch", "both", 108], ["open", "loadPushSwitch", "both", 118]]);
    expect(commandRunner(app, "push")).toContain("openPush(a.remote)");
    expect(fnBody(app, "openPush")).toContain('App.closeOverlays("open:overlay");');
    // (Stage 5.3k) a stream's open reads it with the GET the other switches and Settings > Extensions share (one request,
    // tests/e2e.d/ext-switches.ts), also while that tab shows; the next session opened asks when it is still not known
    expect(fnBody(app, "loadPushSwitch")).toContain("try { r = await extSwitches(); }");
    expect(fnBody(app, "loadPushSwitch")).not.toContain('settingsTab === "extensions"');
    expect(fnBody(app, "pushOpened")).toContain("askPushSwitch();");
  });

  test("server strings as text only; the shared form controls with the busy flag; no native controls, no autofocus, no Enter that pushes, no inline style", () => {
    for (const src of [frag, lib]) {
      for (const bad of ["innerHTML", "outerHTML", "insertAdjacentHTML", "fillMarkdown", "autofocus", ".style.", 'setAttribute("style"', "<select", '"select"', '"checkbox"', 'el("input"', "confirmDanger(", "mcpSeg(", "mcpCheck(", "mcpInput("]) {
        expect([bad, src.includes(bad)]).toEqual([bad, false]);
      }
    }
    // every shared control gets the busy flag (a request under way disables it)
    const calls = [...frag.matchAll(/\bui(Seg|Check|Input)\(([^\n]*)/g)].map((m) => [m[1], m[2]!]);
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const [k, args] of calls) expect([k, /busy\)|disabled: (?:busy|pshBusy\(d\))/.test(args!)]).toEqual([k, true]);
    // Enter in a field never pushes or goes on; the first focus is never Push
    expect(fnBody(app, "buildPush")).toContain('if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") { e.preventDefault(); return; }');
    expect(fnBody(app, "pshFocus")).toContain(':not([data-psh-act="push"])');
    // the compare link: a new tab, no opener; the push sends exactly the previewed commit with the acknowledged kinds
    const render = fnBody(app, "renderPush");
    expect(render).toContain('a.rel = "noopener noreferrer";');
    expect(render).toContain("if (r.compareUrl) {");
    expect(fnBody(app, "pshPush")).toContain('{ action: "push", token: p.token, sha: p.sha, acks: p.needs.acks, ...(p.needs.retype === "branch" ? { retype: d.typed.trim() } : {}) }');
    expect(fnBody(app, "pshPush")).toContain("if (!d || pshBusy(d) || !pshReadyOk(d)) return;");
    // closing: a check under way is aborted (the server stops its git), a shown preview cancelled on the server
    expect(fnBody(app, "closePush")).toContain('if (d.phase === "checking" && d.ctl) d.ctl.abort();');
    expect(fnBody(app, "closePush")).toContain("void pshCancel(d.sid, d.preview.token);");
    expect(fnBody(app, "pshCancel")).toContain('JSON.stringify({ action: "cancel", token })');
    // a preview let go of otherwise is cancelled too: another remote or Check again (awaited, before the new preview),
    // an answer not read, the switch turned off (review fix)
    expect(fnBody(app, "pshPreview")).toContain("if (old) { await pshCancel(d.sid, old); if (pshDlg !== d || d.ctl !== ctl) return; }");
    expect(fnBody(app, "pshPreview")).toContain("if (tok) void pshCancel(d.sid, tok);");
    expect(fnBody(app, "takePushOn")).toContain("if (d.preview) void pshCancel(d.sid, d.preview.token); d.phase = \"off\"; d.preview = null;");
    // a ready preview opens at its top (Close focused without scrolling); a push refused after the dialog closed goes to
    // the notice line; the opener redrawn meanwhile: the open session's ⋯ (review fixes)
    expect(fnBody(app, "pshFocus")).toContain('if (pshDlg && pshDlg.phase === "ready") { $("psh-close").focus({ preventScroll: true }); b.closest(".psh-panel").scrollTop = 0; return; }');
    expect(fnBody(app, "pshPush")).toContain('if (!r && e) notice(() => t("push.closedFailed", { repo: p.repo, error: pushErrorText(e.code, e.message, e.params) }));');
    expect(fnBody(app, "pshPost")).toContain("if (pshDlg === d) d.phase = \"error\";");
    expect(fnBody(app, "closePush")).toContain('document.querySelector("#sessions .s-row.active .s-more") || $("text")');
    // up to date, behind, no commits: a neutral status line; the terminal hint says CI or LFS
    expect(render).toContain('p.setAttribute("role", info ? "status" : "alert");');
    expect(render).toContain('if (e.code === "push_ci_files" && e.params?.stale !== 1) kids.push(el("p", "field-hint", t("push.terminalHintCi")));');
    expect(render).toContain('t("push.terminalHintLfs")');
    expect(css).toContain(".psh-error[data-tone=info]{ color:var(--fg); }");
    // the upload icon in index.html's sprite (not injected by the fragment)
    expect(htmlSource()).toContain('<symbol id="i-upload" viewBox="0 0 24 24">');
    expect(frag).not.toContain("createElementNS");
    // CSS: server strings bidi-isolated, phone-width buttons, colours by data-*
    for (const rule of [".psh-repo-name{", ".psh-subject{", ".psh-error{", ".psh-vis[data-vis=public]{", ".psh-kind[data-kind=new]{"]) expect([rule, css.includes(rule)]).toEqual([rule, true]);
    expect(css).toContain("unicode-bidi:isolate");
    expect(cssSource()).toContain(".psh-actions .btn{ flex:1 1 auto; justify-content:center; height:44px; }");
  });

  test("Stage 3.7w: the open session menu's Push entry follows the switch as it becomes known or changes (shown, hidden, the menu placed again, a focused entry's focus to the first); Settings > Extensions' own list sets it", () => {
    const btn = (act: string, hidden = false) => ({ act, hidden, focus() { active = this; } }) as any;
    let active: any = null;
    const run = new Function("menu", "doc", "placeMenu", `
      let pushOn = null, pshDlg = null, current = "s1", lastState = null, pushSwitchSeq = 0;
      const $ = () => menu, document = doc;
      const menuItems = () => menu.items.filter((b) => !b.hidden);
      const pushIsSub = () => !!(lastState && (lastState.prWatchRefused || lastState.subagentOf));
      ${fnBody(app, "pushMenuShown")}
}
      ${fnBody(app, "pushMenuFollow")}
}
      ${fnBody(app, "takePushOn")}
}
      ${fnBody(app, "takePushSwitch")}
}
      ${fnBody(app, "pushFromExtList")}
}
      return { on: takePushOn, tab: pushFromExtList, sub: (v) => { lastState = v ? { subagentOf: "p" } : null; }, seq: () => pushSwitchSeq };`);
    const placed: unknown[] = [];
    const items = [btn("rename"), btn("find"), btn("push", true)];
    const opener = { isConnected: true };
    const menu: any = { hidden: false, __s: { id: "s1" }, __btn: opener, items, querySelector: (q: string) => items.find((b) => q === `button[data-act="${b.act}"]`) ?? null };
    const doc = { get activeElement() { return active; } };
    const h = run(menu, doc, (_m: unknown, b: unknown) => placed.push(b));
    // the menu opened before the switch was known: on -> Push shows, the menu placed again
    h.on(true);
    expect([items[2].hidden, placed]).toEqual([false, [opener]]);
    // the focused entry hides (off): the focus goes to the first entry
    items[2].focus();
    h.on(false);
    expect([items[2].hidden, active === items[0], placed.length]).toEqual([true, true, 2]);
    // Settings > Extensions' list (not an event) sets it too, and counts as the newest answer
    h.tab({ extensions: [{ id: "push", on: true }] });
    expect([items[2].hidden, h.seq()]).toEqual([false, 1]);
    // another session's menu (a card's ⋯), a subagent's, a closed menu: no Push
    menu.__s = { id: "s2" };
    h.on(false); h.on(true);
    expect(items[2].hidden).toBe(true);
    menu.__s = { id: "s1" };
    h.sub(true); h.on(false); h.on(true);
    expect(items[2].hidden).toBe(true);
    h.sub(false); menu.hidden = true; h.on(false); h.on(true);
    expect(items[2].hidden).toBe(true);
    // the hook in Settings > Extensions' takeExtensions, as spend's
    expect(fnBody(app, "takeExtensions")).toContain('if (!event && typeof pushFromExtList === "function") pushFromExtList(body);');
    expect(fnBody(app, "takePushOn")).toContain("pushOn = on;\n  pushMenuFollow();");
    // the session menu's placement shared with openMenu
    expect(fnBody(app, "openMenu")).toContain("placeMenu(m, btn);");
  });

  test("Stage 3.7w review: a menu opened while the switch is not known joins the GET under way (one request), and its late answer shows Push in the open menu; a failed GET is asked again at the next open", async () => {
    const items = [{ act: "rename", hidden: false }, { act: "push", hidden: true }] as any[];
    const menu: any = { hidden: false, __s: { id: "s1" }, __btn: { isConnected: true }, items, querySelector: (q: string) => items.find((b) => q === `button[data-act="${b.act}"]`) ?? null };
    const calls: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
    const api = (path: string) => { expect(path).toBe("/api/extensions"); return new Promise((resolve, reject) => calls.push({ resolve, reject })); };
    const run = new Function("menu", "api", `
      let pushOn = null, pshDlg = null, current = "s1", lastState = null, pushSwitchSeq = 0, pushSwitchLoading = 0, page = "chat", settingsTab = null;
      const $ = () => menu, document = { activeElement: null };
      const menuItems = () => menu.items.filter((b) => !b.hidden), placeMenu = () => {};
      const pushIsSub = () => false;
      ${fnBody(app, "pushMenuShown")}
}
      ${fnBody(app, "pushMenuFollow")}
}
      ${fnBody(app, "takePushOn")}
}
      ${fnBody(app, "takePushSwitch")}
}
      ${extSwitchSource(app)}
      ${fnBody(app, "loadPushSwitch")}
}
      ${fnBody(app, "askPushSwitch")}
}
      const hook = () => askPushSwitch();
      return { open: () => loadPushSwitch(), hook, on: () => pushOn };`);
    const h = run(menu, api);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    // the stream's open GET runs; the menu opened twice meanwhile sends nothing more
    const first = h.open();
    h.hook(); h.hook();
    expect(calls.length).toBe(1);
    calls[0]!.resolve({ extensions: [{ id: "push", on: true }] });
    await first;
    expect([h.on(), items[1].hidden]).toEqual([true, false]);
    // a failed first GET: the next menu open asks once more
    const h2 = run(menu, api);
    items[1].hidden = true;
    const f2 = h2.open();
    calls[1]!.reject(new Error("net"));
    await f2;
    h2.hook(); h2.hook();
    expect(calls.length).toBe(3);
    calls[2]!.resolve({ extensions: [{ id: "push", on: true }] });
    await tick();
    expect([h2.on(), items[1].hidden]).toEqual([true, false]);
  });
});
