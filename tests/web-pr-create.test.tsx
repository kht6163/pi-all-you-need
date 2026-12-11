// PR create's UI (Stage 9.9f, D477-D478): web/features/pr-create in happy-dom with a fake api and a stand-in page — the
// Changes tab's band button (a text button, never the band's primary; only while the switch is on), a branch not pushed
// yet opens the push sheet first and its push goes on to the PR sheet (push's onPushed), the preview shown as text,
// the create sending exactly the preview's token and hash, an edit making the one button "Check" (a new preview), a
// field's refusal under its field, an open PR already there, a maybe-made one (the compare link, nothing made again),
// GitHub's branch moved, watching afterwards (POST /watch {pr}). Chrome: tests/e2e.d/pr-create.ts.
// Run: bun test tests/web-pr-create.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = { layers: [] as string[], overlays: [] as [string, Record<string, number>, () => void][], ext: [] as string[], current: "s1" };
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
await standInPage({
  on: () => {}, onSse: () => {}, command: () => {},
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  sheetOpener: () => { const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { n?.focus(); return !!n; },
  currentSession: () => page.current,
  lastState: () => null,
  notice: () => {},
  openExtension: (id: string) => page.ext.push(id),
  extSwitches: () => Promise.resolve({ extensions: [{ id: "push", on: true }] }),
  extEventBody: () => null,
});
afterAll(() => { setPage(null); });

await import("../web/features/push/index.ts");
await import("../web/features/pr-create/index.ts");
const layers = document.createElement("div");
document.body.append(layers);
await W.partsKept("layers", layers);
const PS = await import("../web/features/push/store.ts");
const slots = await import("../web/features/changes/slots.ts");
await act(async () => { await import("../web/features/push/dialog.ts"); await import("../web/features/push/Body.tsx"); await import("../web/features/pr-create/parts.tsx"); await import("../web/features/pr-create/PrSheet.tsx"); });
const S = await import("../web/features/pr-create/store.ts");

const H = "0123456789abcdef0123456789abcdef01234567";
const TOK = "0123456789abcdef0123456789abcdef";
const HASH = "ab".repeat(32);
const preview = (o: Record<string, unknown> = {}) => ({ preview: {
  token: TOK, hash: HASH, repo: "acme/api", private: true, base: "main", head: "feat/login", sha: H, pushedAt: Date.now() - 60_000,
  title: "<b>Add</b> login", body: "Adds the login form.", draft: false, warnings: { links: ["example.com"] }, firstRepo: true, watchable: true, ...o,
} });
const PUSH_READY = { preview: { stage: "ready", token: "AbCdEfGhIjKlMnOpQrStUv", repo: "acme/api", remote: "origin", remotes: ["origin"], private: false, defaultBranch: "main", branch: "feat/login", sha: H, newBranch: true,
  target: "same", ahead: 1, commits: [{ sha7: "0123456", subject: "Add login", author: "A", authorEmail: "a@x", committer: "A", committerEmail: "a@x" }], more: 0,
  diffstat: { files: 1, added: 1, removed: 0 }, warnings: [], needs: { acks: [], retype: "" }, expiresAt: 5 } };

type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let answer: (c: Call) => unknown;
beforeEach(() => {
  calls = []; page.ext = [];
  W.fakeApi({});
  const { setApi } = require("../web/core/api.ts");
  setApi(async (path: string, init?: RequestInit) => {
    const c: Call = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    return answer(c);
  });
});
afterEach(async () => { await act(async () => { S.closePr(false); PS.closePush(false); }); });
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const phase = () => { const b = $("pcr-body"); return b?.firstElementChild ? b.dataset.phase : undefined; };
const btn = (a: string) => document.querySelector(`#pcr-body [data-pcr-act="${a}"]`) as HTMLButtonElement | null;
const prPosts = () => calls.filter((c) => c.method === "POST" && c.path === "/api/sessions/s1/pr").map((c) => c.body);
const GET_PUSHED = { ok: true, enabled: true, branch: "feat/login", head: H, pushed: { repo: "acme/api", sha: H, at: 5 }, ahead: false };
/** The band as the Changes tab draws it (place changes.foot with its props). */
async function band() {
  let r: ReturnType<typeof W.render> | undefined;
  // (its GET answered inside act: the button's state lands there)
  await act(async () => { r = W.render(createElement(slots.ChangesPlace, { name: "changes.foot", props: { sid: "s1", data: null, filter: "all", file: null } })); await new Promise((f) => setTimeout(f, 0)); });
  return r!;
}

describe("Stage 9.9f: PR create (React)", () => {
  test("the band: 'Create PR' is a text button, never the band's primary (want 0), shown only while the switch is on", async () => {
    answer = () => ({ ok: true, enabled: false });
    const r = await band();
    await waitFor(() => expect(calls.length).toBe(1));
    expect([calls[0]!.path, document.getElementById("pcr-open")]).toEqual(["/api/sessions/s1/pr", null]);
    r.unmount();
    answer = () => GET_PUSHED;
    const r2 = await band();
    await waitFor(() => expect(document.getElementById("pcr-open")).not.toBe(null));
    const b = $("pcr-open");
    expect([b.className, b.textContent, slots.footPrimary()]).toEqual(["btn", tt("prCreate.button"), null]);
    r2.unmount();
  });

  test("a branch not pushed: the push sheet opens first; its push goes on to the PR sheet (onPushed), which previews", async () => {
    let pushed = false;
    answer = (c) => {
      if (c.path === "/api/sessions/s1/pr" && c.method === "GET") return pushed ? GET_PUSHED : { ok: true, enabled: true, branch: "feat/login", head: H, ahead: false };
      if (c.path === "/api/sessions/s1/push" && c.method === "GET") return { enabled: true };
      if (c.path === "/api/sessions/s1/push") {
        if (c.body.action === "preview") return PUSH_READY;
        if (c.body.action === "push") { pushed = true; return { ok: true, pushed: { repo: "acme/api", branch: "feat/login", sha: H, newBranch: true, compareUrl: "" } }; }
        return { ok: true };
      }
      if (c.path === "/api/sessions/s1/pr") return preview();
      throw new Error(`no answer for ${c.method} ${c.path}`);
    };
    await act(async () => { await S.startPr("s1"); });
    await waitFor(() => expect(PS.push.getState().open).toBe(true));
    expect(S.prc.getState().open).toBe(false);
    await waitFor(() => expect(document.querySelector('#psh-body [data-psh-act="push"]')).not.toBe(null));
    await act(async () => { fireEvent.click(document.querySelector('#psh-body [data-psh-act="push"]')!); });
    await waitFor(() => expect(phase()).toBe("ready"));
    expect([PS.push.getState().open, S.prc.getState().open, prPosts()]).toEqual([false, true, [{ action: "preview", draft: false }]]);
  });

  test("pushed: the preview as text (repository and visibility, head -> base, the commit, the title, the description, the warnings); Create sends exactly its token and hash; the link; watched afterwards", async () => {
    answer = (c) => {
      if (c.method === "GET") return GET_PUSHED;
      if (c.path === "/api/sessions/s1/watch") return { ok: true, watches: [] };
      if (c.body.action === "preview") return preview();
      return { ok: true, pr: { number: 12, url: "https://github.com/acme/api/pull/12", draft: false, headSha: H } };
    };
    await act(async () => { await S.startPr("s1"); });
    await waitFor(() => expect(phase()).toBe("ready"));
    const q = (s: string) => document.querySelector(`#pcr-body ${s}`)!;
    expect([q(".pcr-repo").textContent, (q(".pcr-vis") as HTMLElement).dataset.vis, q(".pcr-head-base").textContent, q(".pcr-sha").textContent!.includes("0123456"),
      (q('[data-ui-key="pcr-title"]') as HTMLInputElement).value, document.querySelectorAll("#pcr-body b").length, (q('[data-ui-key="pcr-body"]') as HTMLTextAreaElement).value,
      [...document.querySelectorAll("#pcr-body .pcr-warn")].map((n) => (n as HTMLElement).dataset.kind), (q('[data-ui-key="pcr-watch"]') as HTMLInputElement).checked,
      document.activeElement?.id, btn("go")!.textContent, btn("go")!.className, page.layers])
      .toEqual(["acme/api", "private", "feat/login → main", true, "<b>Add</b> login", 0, "Adds the login form.", ["first", "links"], true, "pcr-close", tt("prCreate.go"), "btn btn-primary", ["pr-create"]]);
    // Enter in the title does nothing
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    q('[data-ui-key="pcr-title"]').dispatchEvent(ev);
    expect([ev.defaultPrevented, prPosts().length]).toEqual([true, 1]);
    await act(async () => { fireEvent.click(btn("go")!); });
    await waitFor(() => expect(phase()).toBe("done"));
    expect(prPosts().at(-1)).toEqual({ action: "create", token: TOK, expect: HASH });
    const a = document.querySelector("#pcr-body .pcr-link") as HTMLAnchorElement;
    expect([document.querySelector("#pcr-body .pcr-done")!.textContent, a.href, a.target, a.rel, document.querySelector('#pcr-body .pcr-warn[data-kind="moved"]')]).toEqual([tt("prCreate.done", { n: 12 }), "https://github.com/acme/api/pull/12", "_blank", "noopener noreferrer", null]);
    await waitFor(() => expect(document.querySelector('#pcr-body [data-watched="ok"]')).not.toBe(null));
    expect(calls.filter((c) => c.path === "/api/sessions/s1/watch").map((c) => [c.method, c.body])).toEqual([["POST", { pr: "https://github.com/acme/api/pull/12" }]]);
    // Esc closes it
    fireEvent.keyDown($("pcr-body"), { key: "Escape" });
    await waitFor(() => expect($("pcr-dialog").hidden).toBe(true));
    expect(page.layers).toEqual([]);
  });

  test("an edit makes the one button Check (a new preview with the fields), a title refused under its field, then Create; GitHub's branch moved", async () => {
    answer = (c) => {
      if (c.method === "GET") return GET_PUSHED;
      if (c.body.action === "preview") {
        if (c.body.title === "bad\u200btitle") { const e: any = new Error("the title has hidden characters"); e.code = "pr_title_hidden"; e.params = { cp: "U+200B" }; throw e; }
        return preview({ title: c.body.title ?? "<b>Add</b> login", body: c.body.body ?? "Adds the login form.", draft: c.body.draft === true, watchable: false });
      }
      return { ok: true, pr: { number: 13, url: "https://github.com/acme/api/pull/13", draft: true, headSha: "f".repeat(40) }, headMoved: true };
    };
    await act(async () => { await S.startPr("s1"); });
    await waitFor(() => expect(phase()).toBe("ready"));
    expect(document.querySelector('#pcr-body [data-ui-key="pcr-watch"]')).toBe(null); // (PR watch off: no watch box)
    await act(async () => { fireEvent.change(document.querySelector('#pcr-body [data-ui-key="pcr-title"]')!, { target: { value: "bad\u200btitle" } }); });
    expect(btn("go")!.textContent).toBe(tt("prCreate.check"));
    await act(async () => { fireEvent.click(btn("go")!); });
    await waitFor(() => expect(document.getElementById("pcr-err-title")).not.toBe(null));
    expect([$("pcr-err-title").textContent, btn("go")!.textContent]).toEqual([tt("prCreate.err.text_hidden", { what: tt("prCreate.titleField") }), tt("prCreate.check")]);
    await act(async () => { fireEvent.change(document.querySelector('#pcr-body [data-ui-key="pcr-title"]')!, { target: { value: "Add login" } }); });
    await act(async () => { fireEvent.click(document.querySelector('#pcr-body [data-ui-key="pcr-draft"]')!); });
    await act(async () => { fireEvent.click(btn("go")!); });
    await waitFor(() => expect(btn("go")?.textContent).toBe(tt("prCreate.go")));
    expect(prPosts().at(-1)).toEqual({ action: "preview", title: "Add login", body: "Adds the login form.", draft: true });
    await act(async () => { fireEvent.click(btn("go")!); });
    await waitFor(() => expect(phase()).toBe("done"));
    // (Stage 10.8e; 10.1c had none) the server refuses a head moved before it writes (409 pr_head_moved), but GitHub
    // may still make the PR on a newer tip (a push between that check and the write: src/pr-create.ts headMoved) — the
    // made PR's line says so, under the link
    expect([prPosts().at(-1), document.querySelector('#pcr-body .pcr-warn[data-kind="moved"]')?.textContent, calls.some((c) => c.path.endsWith("/watch"))])
      .toEqual([{ action: "create", token: TOK, expect: HASH }, tt("prCreate.headMoved"), false]);
    expect(tt("prCreate.headMoved")).not.toBe("prCreate.headMoved");
  });

  test("an open PR already there (its link, Watch); a maybe-made one: the compare link, no retry; the switch off: a link to its card", async () => {
    answer = (c) => (c.method === "GET" ? GET_PUSHED : c.path.endsWith("/watch") ? { ok: true } : { existing: { number: 7, url: "https://github.com/acme/api/pull/7" } });
    await act(async () => { await S.startPr("s1"); });
    await waitFor(() => expect(phase()).toBe("existing"));
    expect([document.querySelector("#pcr-body .pcr-done")!.textContent, (document.querySelector("#pcr-body .pcr-link") as HTMLAnchorElement).href]).toEqual([tt("prCreate.existing", { n: 7 }), "https://github.com/acme/api/pull/7"]);
    // (Stage 10.1c) one Close (the head's ×) beside an action; Watch is PR watch's own word; no "이(가)" after a number
    expect([btn("close"), tt("prCreate.watch") === tt("prw.start"), /\(가\)|\(를\)/.test(tt("prCreate.existing", { n: 7 }) + tt("prCreate.done", { n: 7 }))]).toEqual([null, true, false]);
    await act(async () => { fireEvent.click(btn("watch")!); });
    await waitFor(() => expect(btn("watch")).toBe(null));
    expect(calls.filter((c) => c.path.endsWith("/watch")).map((c) => c.body)).toEqual([{ pr: "https://github.com/acme/api/pull/7" }]);
    await act(async () => { S.closePr(false); });
    calls = [];
    answer = (c) => {
      if (c.method === "GET") return GET_PUSHED;
      if (c.body.action === "preview") return preview();
      const e: any = new Error("maybe"); e.code = "pr_unknown"; e.params = { compareUrl: "https://github.com/acme/api/compare/main...feat/login" }; throw e;
    };
    await act(async () => { await S.startPr("s1"); });
    await waitFor(() => expect(phase()).toBe("ready"));
    await act(async () => { fireEvent.click(btn("go")!); });
    await waitFor(() => expect(phase()).toBe("unknown"));
    expect([document.querySelector("#pcr-body .pcr-error")!.textContent, (document.querySelector("#pcr-body .pcr-link") as HTMLAnchorElement).href, btn("go"), prPosts().map((b) => b.action)])
      .toEqual([tt("prCreate.unknown"), "https://github.com/acme/api/compare/main...feat/login", null, ["preview", "create"]]);
    await act(async () => { S.closePr(false); });
    answer = () => ({ ok: true, enabled: false });
    await act(async () => { await S.startPr("s1"); });
    await waitFor(() => expect(phase()).toBe("off"));
    await act(async () => { fireEvent.click(btn("extensions")!); });
    expect([page.ext, S.prc.getState().open]).toEqual([["pr-create"], false]);
  });

  test("its switch on the GitHub card of Settings > Extensions (index.ts registerExtensionGroup)", async () => {
    const { extensionGroups } = await import("../web/lib/extensions.ts");
    expect(extensionGroups([{ id: "pr-create" }])).toEqual([{ group: "github", rows: [{ id: "pr-create" }] }]);
  });

  test("the errors: every server code has a text of its own (not the bare code); a body's refusal names the description", async () => {
    const { prErrorText } = await import("../web/lib/pr-create.ts");
    const codes = ["bad_pr", "pr_off", "pr_subagent", "pr_remote_unsupported", "pr_detached", "pr_not_git", "pr_not_pushed", "pr_push_first", "pr_no_remote", "pr_host", "pr_moved", "pr_default_branch",
      "pr_archived", "pr_no_access", "pr_expired", "pr_changed", "pr_busy", "pr_gh_busy", "pr_gh_missing", "pr_gh_signed_out", "pr_refused", "pr_gh_failed", "pr_unknown",
      "pr_title_empty", "pr_title_too_long", "pr_title_bad", "pr_title_hidden", "pr_title_secret", "pr_title_secret_like", "pr_body_too_long", "pr_body_mention", "pr_body_mention_other",
      "pr_body_hidden", "pr_body_secret", "pr_body_secret_like", "pr_body_bot_command", "pr_body_command", "pr_body_image"];
    for (const c of codes) expect([c, prErrorText(c, "server words", { branch: "main", sha7: "abc1234", host: "ghe.example", what: "visibility", max: 256, name: "bob", trigger: "/deploy" })]).not.toEqual([c, "server words"]);
    expect(prErrorText("pr_moved", "", { what: "visibility" })).toBe(tt("prCreate.err.moved", { what: tt("prCreate.moved.visibility") }));
    expect(prErrorText("pr_body_mention_other", "", { name: "bob" })).toBe(tt("prCreate.err.text_mention_other", { name: "bob", what: tt("prCreate.bodyField") }));
    // (Stage 11.8a, FX4 found 1) a description's limit is the one the server names (params.what), not "too long" for all four
    const body = tt("prCreate.bodyField");
    expect(["chars", "lines", "blank", "spaces", undefined].map((what) => prErrorText("pr_body_too_long", "server words", { what, max: 7 }))).toEqual([
      tt("prCreate.err.text_too_long", { what: body, max: 7 }), tt("prCreate.err.body_lines", { what: body, max: 7 }),
      tt("prCreate.err.body_blank", { what: body, max: 7 }), tt("prCreate.err.body_spaces", { what: body, max: 7 }), tt("prCreate.err.text_too_long", { what: body, max: 7 })]);
    expect(new Set(["lines", "blank", "spaces"].map((what) => prErrorText("pr_body_too_long", "", { what, max: 7 }))).size).toBe(3);
  });

  test("review SR2 O3: the closing keywords a merge acts on (#n, owner/repo#n, an issue's address; any case, a colon), each once; not inside a word, not a PR address", async () => {
    const { prCloseRefs } = await import("../web/lib/pr-create.ts");
    expect(prCloseRefs("Fixes #12 and closes other/repo#3.\nRESOLVED: https://github.com/a/b/issues/9 fix #12 prefixes #4 close #x see #5 Closes https://github.com/a/b/pull/2")).toEqual(["#12", "other/repo#3", "a/b#9"]);
  });

  test("review SR2 O2: a default title is said to be one until edited; the workflows line under the fields; a closing keyword typed: the closes warning", async () => {
    answer = (c) => (c.method === "GET" ? GET_PUSHED : preview({ title: c.body.title ?? "Add login form", body: c.body.body ?? "", warnings: { links: [] }, firstRepo: false }));
    await act(async () => { await S.startPr("s1"); });
    await waitFor(() => expect(phase()).toBe("ready"));
    expect([$("pcr-title-default")?.textContent, $("pcr-workflows").textContent, document.querySelectorAll("#pcr-body .pcr-warn").length])
      .toEqual([tt("prCreate.titleDefault"), tt("prCreate.workflows"), 0]);
    await act(async () => { fireEvent.change(document.querySelector('#pcr-body [data-ui-key="pcr-body"]')!, { target: { value: "Fixes #12" } }); });
    expect(document.querySelector('#pcr-body .pcr-warn[data-kind="closes"]')!.textContent).toBe(tt("prCreate.closes", { count: 1, refs: "#12" }));
    await act(async () => { fireEvent.change(document.querySelector('#pcr-body [data-ui-key="pcr-title"]')!, { target: { value: "Add login" } }); });
    expect(document.getElementById("pcr-title-default")).toBe(null);
  });
});
