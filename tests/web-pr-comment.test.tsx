// related: whole-tree web/features/pr-comment/
// PR comment's part under the call as React (Stage 3.5b, D115; React since Stage 8.3g): web/features/pr-comment in
// happy-dom with a fake api and a fake vanilla page (its hub, the confirm dialog, the tool group's opening). Replaces the
// "app.d/pr-comment.js and css.d" tests of tests/ui-pr-comment.test.ts (registrations, the card's source checks, the
// confirm dialog's arguments): the same things, run. Security: Post… goes through the confirm dialog (every argument a
// function, no `plain`: the red button) and sends the hash the card showed; Cancel posts nothing; server strings are
// text; a card shows a proposal only for the call's id AND nonce. Chrome: tests/e2e.d/pr-comment.ts.
// Run: bun test tests/web-pr-comment.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { decls, rulesFor } from "./helpers/sheet.ts";
import { code } from "./helpers/code-ast.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = { hooks: new Map<string, (...a: any[]) => any>(), current: "s1", confirms: [] as any[], yes: true, groups: 0 };
setPage({
  on: (name: string, fn: any, order: number) => page.hooks.set(`${name} ${order}`, fn),
  currentSession: () => page.current,
  confirmDanger: async (o: any) => { page.confirms.push(o); return page.yes; },
  openToolGroup: () => { page.groups++; },
});
afterAll(() => { setPage(null); });
await import("../web/features/pr-comment/index.ts");
const C = await import("../web/features/pr-comment/calls.ts");
const { domUnmountAll: unmountAll } = await import("../web/core/dom-root.ts");
const { setApi } = await import("../web/core/api.ts");
afterEach(() => { act(() => unmountAll()); document.getElementById("log")?.remove(); });

const H = "a".repeat(64);
const raw = (o: Record<string, unknown> = {}) => ({
  id: 3, nonce: "0123456789ab", repo: "acme/api", private: false, number: 12, url: "https://github.com/acme/api/pull/12", title: "<i>Fix</i> the parser", body: "Line one\n<b>two</b>\n",
  hash: H, warnings: { links: ["example.com"], mentions: [] }, counts: { links: 1, mentions: 0 }, status: "pending", createdAt: 1, masked: false, firstRepo: true, ...o,
});
type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let proposals: any[] = [];
let fail: Error | null = null;
beforeEach(() => {
  calls = []; page.confirms = []; page.yes = true; page.groups = 0; page.current = "s1"; fail = null;
  proposals = [raw()];
  C.resetPrc();
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (c.method === "POST") {
      if (fail) { const e = fail; fail = null; throw e; }
      proposals = proposals.map((p) => (p.id !== c.body.id ? p : c.body.action === "post" ? { ...p, status: "posted", commentUrl: "https://github.com/acme/api/pull/12#issuecomment-5" } : { ...p, status: "rejected" }));
    }
    return { proposals };
  });
});

/** A pr_comment tool card as fillTool makes it (details > summary with its chevron, a body), the hook run on it. */
function card(item: Record<string, unknown> = {}) {
  let log = document.getElementById("log");
  if (!log) { log = document.createElement("div"); log.id = "log"; document.body.append(log); }
  const group = document.createElement("div");
  group.className = "tool-group";
  const n = document.createElement("details");
  n.className = "tool";
  const sm = document.createElement("summary");
  sm.tabIndex = 0;
  const chev = document.createElement("span");
  chev.className = "chev";
  sm.append(chev);
  const body = document.createElement("div");
  body.className = "tool-body";
  n.append(sm, body);
  group.append(n);
  log.append(group);
  const it = { id: "call-1", name: "pr_comment", prComment: { id: 3, nonce: "0123456789ab" }, ...item };
  act(() => { page.hooks.get("toolCard 58")!(n, it, body); });
  return { n, body, it, box: () => body.querySelector(":scope > .prc-call") as HTMLElement };
}

describe("Stage 8.3g: PR comment under the call (React)", () => {
  test("registrations at pr-comment.js's orders (toolCard 58, state 198, sessionOpen 198); text only in the sources; CSS kept", () => {
    expect([...page.hooks.keys()].sort()).toEqual(["sessionOpen 198", "state 198", "toolCard 58"]);
    // (Stage 11.7e, D585) the feature's code parsed (tests/helpers/code-ast.ts: names, JSX tags and keys included) and
    // its CSS as rules (tests/helpers/sheet.ts)
    const dir = "web/features/pr-comment", names = code(readdirSync(join(ROOT, dir)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`)).names;
    for (const bad of ["innerHTML", "dangerouslySetInnerHTML", "autoFocus", "style", "select", "input", "plain"]) expect([bad, names.has(bad)]).toEqual([bad, false]);
    const PRC = { file: "features/pr-comment/pr-comment.css" }, body = decls(".prc-body", PRC) ?? {};
    expect([body["white-space"], body["unicode-bidi"], body["max-height"], /^(auto|scroll)$/.test(body.overflow ?? "")]).toEqual(["pre-wrap", "isolate", undefined, false]); // (every line shows: no inner scroll)
    expect([decls(".cf-body:has(> .prc-cf-k)", PRC)?.display, !!decls('.prc-call-badge[data-state="pending"]', PRC), decls('.tool-body:has(> .prc-call[data-state="pending"])', PRC)?.["max-height"], decls(".prc-call[hidden]", PRC)]).toEqual(["grid", true, "none", { display: "none" }]);
    expect(rulesFor(".prc-repo").map((r) => r.file)).toEqual([PRC.file]);
  });

  test("a waiting proposal: the box first in the body, the target on its own, text only, the badge, the card and its group opened; nothing focused", async () => {
    const c = card();
    await waitFor(() => expect(c.box().dataset.state).toBe("pending"));
    expect([c.body.firstElementChild === c.box(), c.box().hidden, c.n.dataset.prcCall, c.n.open, page.groups > 0]).toEqual([true, false, "3", true, true]);
    const b = c.box();
    expect({
      repo: b.querySelector(".prc-repo")!.textContent, num: b.querySelector(".prc-num")!.textContent, first: !!b.querySelector(".prc-first"), title: b.querySelector(".prc-title")!.textContent,
      body: b.querySelector(".prc-body")!.textContent, tags: b.querySelectorAll(".prc-body b, .prc-title i").length, warns: [...b.querySelectorAll(".prc-warn")].map((x) => x.textContent),
      badge: c.n.querySelector("summary > .prc-call-badge")!.textContent, badgeBeforeChev: c.n.querySelector("summary > .prc-call-badge")!.nextElementSibling!.className, focus: document.activeElement === document.body,
      post: (b.querySelector(".prc-post") as HTMLButtonElement).disabled,
    }).toEqual({
      repo: "acme/api", num: "#12", first: true, title: "<i>Fix</i> the parser", body: "Line one\n<b>two</b>\n", tags: 0, warns: [tt("prc.botsWarn"), tt("prc.links", { count: 1, hosts: "example.com" })],
      badge: tt("prc.badge.pending"), badgeBeforeChev: "chev", focus: true, post: false,
    });
    // a folded card stays folded; a masked one or one without a hash cannot be posted
    act(() => unmountAll());
    proposals = [raw({ masked: true })];
    C.resetPrc();
    const d = card();
    d.n.dataset.user = "1";
    d.n.open = false;
    await waitFor(() => expect(d.box().dataset.state).toBe("pending"));
    expect([(d.box().querySelector(".prc-post") as HTMLButtonElement).disabled, !!d.box().querySelector(".prc-note")]).toEqual([true, true]);
  });

  test("Post…: the confirm dialog (every argument a function, no plain), then the hash; Cancel posts nothing; Reject; the focus on the card's line", async () => {
    const c = card();
    await waitFor(() => expect(c.box().dataset.state).toBe("pending"));
    page.yes = false;
    (c.box().querySelector(".prc-post") as HTMLButtonElement).focus();
    await act(async () => { fireEvent.click(c.box().querySelector(".prc-post")!); });
    expect([page.confirms.length, calls.filter((x) => x.method === "POST").length]).toEqual([1, 0]);
    const o = page.confirms[0];
    expect(Object.keys(o)).toEqual(["title", "body", "ok", "cancel"]);
    for (const k of Object.keys(o)) expect([k, typeof o[k]]).toEqual([k, "function"]);
    expect([o.title(), o.ok(), o.body()[1]]).toEqual([tt("prc.confirmTitle"), tt("prc.post"), ["prc-cf-v prc-cf-repo", `acme/api (${tt("prc.public")})`]]);
    page.yes = true;
    await act(async () => { fireEvent.click(c.box().querySelector(".prc-post")!); });
    await waitFor(() => expect(c.box().dataset.state).toBe("posted"));
    expect(calls.filter((x) => x.method === "POST").map((x) => x.body)).toEqual([{ action: "post", id: 3, expect: H }]);
    const a = c.box().querySelector(".prc-link") as HTMLAnchorElement;
    expect([a.href, a.target, a.rel, c.box().querySelectorAll("button").length, document.activeElement === c.n.querySelector("summary"), c.n.querySelector("summary > .prc-call-badge")!.textContent])
      .toEqual(["https://github.com/acme/api/pull/12#issuecomment-5", "_blank", "noopener noreferrer", 0, true, tt("prc.badge.posted")]);
    // Reject (no dialog)
    act(() => unmountAll());
    proposals = [raw()];
    C.resetPrc();
    const d = card();
    await waitFor(() => expect(d.box().dataset.state).toBe("pending"));
    await act(async () => { fireEvent.click(d.box().querySelector(".prc-reject")!); });
    await waitFor(() => expect(d.box().dataset.state).toBe("rejected"));
    expect([page.confirms.length, calls.filter((x) => x.method === "POST").at(-1)!.body, d.box().querySelector(".prc-outcome")!.textContent]).toEqual([2, { action: "reject", id: 3 }, tt("prc.rejected")]);
  });

  test("a refused request: its line (unless the stored outcome says it), the proposals loaded again; a failed load is not tried again by drawing; the state's rev loads them again", async () => {
    const c = card();
    await waitFor(() => expect(c.box().dataset.state).toBe("pending"));
    fail = Object.assign(new Error("x"), { code: "prc_changed" });
    await act(async () => { fireEvent.click(c.box().querySelector(".prc-reject")!); });
    await waitFor(() => expect(c.box().querySelector(".prc-msg")?.textContent).toBe(W.I18N.t("err.prc_changed")));
    expect(calls.map((x) => x.method)).toEqual(["GET", "POST", "GET"]);
    // (Stage 13.0k) the masking switch changed: the proposals asked for again, as they are masked now
    const { maskingChanged } = await import("../web/features/transcript/earlier.ts");
    proposals = [raw({ body: "[REDACTED]", masked: true })];
    await act(async () => { maskingChanged(); });
    await waitFor(() => expect(c.box().textContent).toContain("[REDACTED]"));
    expect(calls.map((x) => x.method)).toEqual(["GET", "POST", "GET", "GET"]);
    // a failed load: no new GET from drawing; the state's new rev asks again
    act(() => unmountAll());
    C.resetPrc();
    calls = [];
    setApi(async (path, init) => { calls.push({ path, method: init?.method ?? "GET", body: null }); throw new Error("net"); });
    const d = card();
    await waitFor(() => expect(C.prcCalls.failed).toBe(true));
    act(() => { C.prcRender(); });
    act(() => { page.hooks.get("toolCard 58")!(d.n, d.it, d.body); });
    expect([calls.length, d.box().hidden]).toEqual([1, true]);
    act(() => { page.hooks.get("state 198")!({ prComments: { rev: 4 } }); });
    expect(calls.length).toBe(2);
    act(() => { page.hooks.get("state 198")!({ prComments: { rev: 4 } }); });
    expect(calls.length).toBe(2);
  });

  test("(Stage 9.3m) a decision's answer older than a read during it: the outcome at once, then read again (a newer proposal keeps its card); window.__piayn.prcBusy while it runs", async () => {
    const { exposed } = await import("../web/core/test-window.ts");
    const c = card();
    await waitFor(() => expect(c.box().dataset.state).toBe("pending"));
    // the POST's answer held: the list as it was when the server answered (3 posted, 4 not made yet)
    let release = () => {};
    const answered = { proposals: [raw({ status: "posted", commentUrl: "https://github.com/acme/api/pull/12#issuecomment-5" })] };
    setApi(async (path, init) => {
      const x = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
      calls.push(x);
      if (x.method === "POST") { await new Promise<void>((r) => { release = r; }); return answered; }
      return { proposals };
    });
    await act(async () => { fireEvent.click(c.box().querySelector(".prc-reject")!); });
    expect((exposed().prComment as any).busy).toBe(3);
    // meanwhile the state's rev: 3's outcome and a new proposal 4 (its card)
    proposals = [answered.proposals[0], raw({ id: 4, nonce: "bbbbbbbbbbbb", firstRepo: false })];
    act(() => { page.hooks.get("state 198")!({ prComments: { rev: 7 } }); });
    const d = card({ id: "call-2", prComment: { id: 4, nonce: "bbbbbbbbbbbb" } });
    await waitFor(() => expect([c.box().dataset.state, d.box().dataset.state]).toEqual(["posted", "pending"]));
    // a click on 4 while 3's request runs is not taken
    await act(async () => { fireEvent.click(d.box().querySelector(".prc-reject")!); });
    expect(calls.filter((x) => x.method === "POST").length).toBe(1);
    await act(async () => { release(); });
    await waitFor(() => expect([(exposed().prComment as any).busy, c.box().dataset.state, d.box().dataset.state, calls.at(-1)!.method]).toEqual([0, "posted", "pending", "GET"]));
    expect(!!d.box().querySelector(".prc-reject")).toBe(true);
  });

  test("a call of another session's proposal (another nonce): one line, no buttons; no session open: nothing", async () => {
    const c = card({ prComment: { id: 3, nonce: "ffffffffffff" } });
    await waitFor(() => expect(c.box().dataset.state).toBe("missing"));
    expect([c.box().textContent, c.box().querySelectorAll("button").length, c.n.querySelector("summary > .prc-call-badge")!.textContent]).toEqual([tt("prc.missing"), 0, tt("prc.badge.missing")]);
    page.current = "";
    const d = card();
    expect([d.box(), d.n.dataset.prcCall]).toEqual([null, undefined]);
    // fillTool rebuilds the body: the box goes back at its top
    page.current = "s1";
    const e = card();
    await waitFor(() => expect(e.box().dataset.state).toBe("pending"));
    e.body.replaceChildren();
    act(() => { page.hooks.get("toolCard 58")!(e.n, e.it, e.body); });
    await waitFor(() => expect(e.box()?.dataset.state).toBe("pending"));
  });
});
