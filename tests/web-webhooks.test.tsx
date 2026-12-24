// related: whole-tree web/features/webhooks/
// Settings > Webhooks as React (Stage 3.2g, 3.4x, 3.4y, 3.5j, 5.6l; React since Stage 8.2d): web/features/webhooks in
// happy-dom with a fake api and fake app.js functions (confirmDanger, openSettings, copyText, the open session). Replaces
// tests/ui-webhooks.test.ts's index.html, "app.d/webhooks.js: its registrations; the requests; the secret shown once",
// Stage 3.5j and openWebhook tests (source regexes and function-body runs of the vanilla tab). tests/e2e.d/webhooks.ts drives
// it in Chrome.
// Run: bun test tests/web-webhooks.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { loadLib, settingsTabIcon, settingsTabs, withLocale } from "./helpers/source.ts";
import { decls, pageDoc, spriteDoc } from "./helpers/sheet.ts";
import { code } from "./helpers/code-ast.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const { default: WebhooksPane } = await import("../web/features/webhooks/WebhooksPane.tsx");
const M = await import("../web/features/webhooks/model.ts");
const { want, openWebhook, openWebhookNew } = await import("../web/features/webhooks/want.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");

type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let did: string[] = [];
let confirmAnswer = true;
/** The server: GET /api/webhooks answers `list`; a change answers `change(path, method, body)` (an Error: thrown). */
function server(list: () => any, change: (c: Call) => any = () => list()) {
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (c.method === "GET") {
      if (path === "/api/webhooks") return list();
      if (path === "/api/sessions") return { sessions: [{ id: "1", title: "(untitled)", projectId: "p1" }, { id: "5", title: "Five", projectId: "p1" }, { id: "9", title: "Loose", projectId: "" }] };
      if (path === "/api/projects") return { projects: [{ id: "p1", name: "proj", path: "/w/proj" }] };
    }
    const a = change(c);
    if (a instanceof Error) throw a;
    return a;
  });
}
const limits = { name: 60, instructions: 2000, hooks: 20 };
const hook = (id: string, name: string, o: Record<string, unknown> = {}) => ({ id, name, kind: "generic", session: "5", sessionTitle: "Five", instructions: "", events: [], posts: 0, ...o });
const gone = () => Object.assign(new Error("no such webhook"), { code: "no_such_webhook" });
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T | null;
const act$ = (scope: string, a: string) => q<HTMLButtonElement>(`${scope} [data-wh-act="${a}"]`)!;

beforeEach(() => {
  calls = []; did = []; confirmAnswer = true;
  M.wh.setState(M.initial());
  want.setState({ want: null });
  stores().session.setState({ sid: "5" }); // (Stage 8.8r) the open session: the session store's sid
  setPage({
    confirmDanger: async (o: any) => { did.push(`confirm:${o.title()}`); return confirmAnswer; },
    openSettings: (tab: string) => did.push(`settings:${tab}`),
    copyText: async (s: string) => { did.push(`copy:${s}`); return true; },
  });
});

/** The pane in #st-webhooks, the tab shown (its load). */
async function pane() {
  const host = document.createElement("section");
  host.id = "st-webhooks";
  document.body.append(host);
  const r = render(<WebhooksPane />, { container: host });
  act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: "webhooks", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(!!q("#swh-list .swh-hook, #swh-list .swh-empty")).toBe(true));
  return r;
}

describe("Stage 8.2d: Settings > Webhooks (React)", () => {
  test("index.html keeps the tab before general and an empty panel; the pane draws the same ids, classes and limits; CSS kept", async () => {
    expect(settingsTabIcon("webhooks")).toBe("link"); // (Stage 8.7g, D426: the settings dialog draws the tab, web/features/settings/Frame.tsx)
    expect(settingsTabs().indexOf("webhooks")).toBeLessThan(settingsTabs().indexOf("general"));
    expect(pageDoc().getElementById("st-webhooks")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    expect(spriteDoc().querySelectorAll("#i-link").length).toBe(1); // (Stage 11.7e, D585: the markup and the sprite parsed)
    server(() => ({ enabled: false, limits: { ...limits, name: 40 }, hooks: [] }));
    await pane();
    expect(calls.map((c) => c.path)).toEqual(["/api/webhooks", "/api/sessions", "/api/projects"]);
    expect([q("#swh-off")!.hidden, q("#swh-off")!.className, q("#swh-off")!.textContent]).toEqual([false, "pv-banner", W.I18N.t("hook.off")]);
    expect([q("#swh-made")!.className, q("#swh-made")!.hidden]).toEqual(["card st-card swh-made", true]);
    expect([q("#swh-list")!.tagName, q("#swh-list")!.getAttribute("aria-label")]).toEqual(["UL", W.I18N.t("settings.webhooks")]);
    expect([q<HTMLInputElement>("#swh-name")!.maxLength, q<HTMLTextAreaElement>("#swh-instr")!.maxLength, q("#swh-events")!.getAttribute("aria-describedby")]).toEqual([40, 2000, "swh-events-hint"]);
    expect([q("#swh-add")!.tagName, q("#swh-add-ok")!.getAttribute("type"), q("#swh-msg")!.getAttribute("role"), q("#swh-msg")!.hidden]).toEqual(["FORM", "submit", "status", true]);
    // (Stage 11.7e, D585) the CSS as rules (tests/helpers/sheet.ts)
    const pick = (sel: string, ...ps: string[]) => ps.map((p) => decls(sel)?.[p]);
    expect([pick(".swh-editing", "background"), pick(".swh-edit", "display", "flex-direction"), pick(".swh-addr", "display"), pick(".swh-copy-row", "display"), pick(".swh-actions", "display", "flex-wrap")])
      .toEqual([["var(--active)"], ["flex", "column"], ["block"], ["flex"], ["flex", "wrap"]]);
    // a secret is never kept in the browser (the code's names, parsed); the code is the pane's (pi-pocket's) adaptation
    const dir = "web/features/webhooks", files = readdirSync(join(ROOT, dir)).map((f) => `${dir}/${f}`);
    const names = code(files.filter((f) => /\.tsx?$/.test(f))).names;
    expect([names.has("localStorage"), names.has("sessionStorage")]).toEqual([false, false]);
    // (stays text: the licence credit is a comment, which a parse drops)
    expect(files.map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n")).toContain("adapted from pi-pocket (MIT)");
  });

  test("the picker: the open session first chosen, sessions named as the cards name them and grouped by project; the events field only for GitHub", async () => {
    server(() => ({ enabled: true, limits, hooks: [] }));
    await pane();
    const sel = q<HTMLSelectElement>("#swh-session")!;
    expect(sel.value).toBe("5");
    const opts = [...sel.querySelectorAll("option")].map((o) => [o.value, o.parentElement!.tagName, o.textContent!.includes("(untitled)")]);
    expect(opts).toEqual([["9", "SELECT", false], ["1", "OPTGROUP", false], ["5", "OPTGROUP", false]]);
    expect(sel.querySelector("optgroup")!.getAttribute("label")).toBe(loadLib().projectLabel({ id: "p1", name: "proj", path: "/w/proj" }));
    expect([q("#swh-events-field")!.hidden, q("#swh-events-hint")!.hidden]).toEqual([false, false]);
    fireEvent.change(q("#swh-kind")!, { target: { value: "generic" } });
    await waitFor(() => expect([q("#swh-events-field")!.hidden, q("#swh-events-hint")!.hidden]).toEqual([true, true]));
  });

  test("a card's line: its last post as fullTime", async () => {
    const at = Date.UTC(2026, 9, 5, 5, 32), h = hook("aaaaaaaa", "one", { count: 2, lastAt: at });
    server(() => ({ enabled: true, limits, hooks: [h] }));
    await pane();
    const L = loadLib();
    expect(q("#swh-list .swh-meta")!.textContent).toBe(L.webhookMeta(h, L.fullTime(at)));
    expect(q("#swh-list .swh-meta")!.textContent).toContain(L.fullTime(at));
  });

  test("create: the fields sent (events only for GitHub), the address and secret shown once with Copy, Done; an empty name asks first", async () => {
    let hooks: any[] = [];
    server(() => ({ enabled: true, limits, hooks }), (c) => {
      const h = hook("aaaaaaaa", c.body.name, { kind: c.body.kind, events: c.body.events });
      hooks = [h];
      return { enabled: true, limits, hooks, hook: h, path: "/hook/aaaaaaaa/s3cr3t", secret: "s3cr3t" };
    });
    await pane();
    fireEvent.submit(q("#swh-add")!);
    await waitFor(() => expect(q("#swh-msg")!.textContent).toBe(W.I18N.t("err.bad_webhook_name", { max: 60 })));
    expect([calls.length, document.activeElement?.id]).toEqual([3, "swh-name"]);
    fireEvent.change(q("#swh-name")!, { target: { value: "gh" } });
    fireEvent.change(q("#swh-events")!, { target: { value: " Push, push " } });
    fireEvent.change(q("#swh-instr")!, { target: { value: "do it" } });
    fireEvent.submit(q("#swh-add")!);
    await waitFor(() => expect(q("#swh-made")!.hidden).toBe(false));
    expect(calls.at(-1)).toEqual({ path: "/api/webhooks", method: "POST", body: { name: "gh", session: "5", kind: "github", instructions: "do it", events: ["push"] } });
    expect(q<HTMLInputElement>("#swh-copy-copy-url")!.value).toBe(`${location.origin}/hook/aaaaaaaa/s3cr3t`);
    expect(q<HTMLInputElement>("#swh-copy-copy-secret")!.value).toBe("s3cr3t");
    expect([q<HTMLInputElement>("#swh-name")!.value, q<HTMLInputElement>("#swh-events")!.value, document.activeElement?.getAttribute("data-wh-act")]).toEqual(["", "", "copy-url"]);
    // the list shows the hook's address without a generic hook's secret (this GitHub one: in full)
    expect(q("#swh-list .swh-addr")!.textContent).toBe(`${location.origin}/hook/aaaaaaaa`);
    fireEvent.click(act$("#swh-made", "copy-secret"));
    await waitFor(() => expect(q("#swh-msg")!.textContent).toBe(W.I18N.t("hook.copied")));
    expect(did).toEqual(["copy:s3cr3t"]);
    fireEvent.click(act$("#swh-made", "done"));
    await waitFor(() => expect([q("#swh-made")!.hidden, q("#swh-made")!.childElementCount, document.activeElement?.id]).toEqual([true, 0, "swh-name"]));
    // a generic hook sends no events
    fireEvent.change(q("#swh-kind")!, { target: { value: "generic" } });
    fireEvent.change(q("#swh-name")!, { target: { value: "g" } });
    fireEvent.change(q("#swh-events")!, { target: { value: "push" } });
    fireEvent.submit(q("#swh-add")!);
    await waitFor(() => expect(calls.at(-1)!.body).toEqual({ name: "g", session: "5", kind: "generic", instructions: "", events: [] }));
  });

  test("edit: the form from the hook, typing kept through a render, only the changed fields saved; a session gone: the hook's own one", async () => {
    const h = hook("aaaaaaaa", "alpha", { kind: "github", events: ["push"], instructions: "x" });
    server(() => ({ enabled: true, limits, hooks: [h] }), (c) => ({ enabled: true, limits, hooks: [{ ...h, ...c.body }] }));
    await pane();
    fireEvent.click(act$("#swh-list", "edit"));
    await waitFor(() => expect(document.activeElement?.id).toBe("swh-e-name"));
    expect([q<HTMLInputElement>("#swh-e-name")!.value, q<HTMLSelectElement>("#swh-e-session")!.value, q<HTMLInputElement>("#swh-e-events")!.value]).toEqual(["alpha", "5", "push"]);
    fireEvent.change(q("#swh-e-name")!, { target: { value: "beta" } });
    act(() => M.render());
    expect(q<HTMLInputElement>("#swh-e-name")!.value).toBe("beta");
    // a chosen session no longer listed: the select and the draft agree on the hook's own one
    M.wh.getState().draft!.session = "999";
    act(() => M.render());
    expect([q<HTMLSelectElement>("#swh-e-session")!.value, M.wh.getState().draft!.session]).toEqual(["5", "5"]);
    fireEvent.change(q("#swh-e-events")!, { target: { value: "push,Issues" } });
    fireEvent.click(act$("#swh-edit", "save"));
    await waitFor(() => expect(!!q("#swh-edit")).toBe(false));
    expect(calls.at(-1)).toEqual({ path: "/api/webhooks/aaaaaaaa", method: "POST", body: { name: "beta", events: ["push", "issues"] } });
    expect([q("#swh-msg")!.textContent, document.activeElement?.getAttribute("data-wh-act")]).toEqual([W.I18N.t("hook.saved"), "edit"]);
    // nothing changed ("push, issues" for "push,issues" is no change): the form closes, nothing sent
    const n = calls.length;
    fireEvent.click(act$("#swh-list", "edit"));
    await waitFor(() => expect(!!q("#swh-edit")).toBe(true));
    fireEvent.change(q("#swh-e-events")!, { target: { value: "push, issues" } });
    fireEvent.click(act$("#swh-edit", "cancel"));
    await waitFor(() => expect(!!q("#swh-edit")).toBe(false));
    expect(calls.length).toBe(n);
    expect(document.activeElement?.getAttribute("data-wh-act")).toBe("edit");
  });

  test("Stage 3.5j: a Save refused with no_such_webhook closes the form, drops the card, loads once, focuses the create form; another refusal keeps the draft", async () => {
    const a = hook("aaaaaaaa", "alpha"), b = hook("bbbbbbbb", "beta");
    let fail: Error | null = gone();
    let listed = [a, b];
    server(() => ({ enabled: true, limits, hooks: listed }), () => fail ?? { enabled: true, limits, hooks: listed });
    await pane();
    listed = [b]; // the server's list: wa is gone
    fireEvent.click(act$('#swh-list [data-hook="aaaaaaaa"]', "edit"));
    await waitFor(() => expect(!!q("#swh-edit")).toBe(true));
    fireEvent.change(q("#swh-e-name")!, { target: { value: "alpha 2" } });
    fireEvent.click(act$("#swh-edit", "save"));
    await waitFor(() => expect([!!q("#swh-edit"), [...document.querySelectorAll("#swh-list .swh-hook")].map((n) => n.getAttribute("data-hook")), document.activeElement?.id]).toEqual([false, ["bbbbbbbb"], "swh-name"]));
    await waitFor(() => expect(calls.filter((c) => c.path === "/api/webhooks").length).toBe(2)); // loaded again, once
    expect([q("#swh-msg")!.className, q("#swh-msg")!.textContent]).toEqual(["pv-meta error", W.I18N.t("err.no_such_webhook")]);
    // Rotate and Delete refused so: loaded again, the focus on the create form's name
    for (const a2 of ["rotate", "delete"]) {
      listed = [];
      const loads = calls.filter((c) => c.path === "/api/webhooks").length;
      fireEvent.click(act$('#swh-list [data-hook="bbbbbbbb"]', a2));
      await waitFor(() => expect(calls.filter((c) => c.path === "/api/webhooks").length).toBe(loads + 1));
      await waitFor(() => expect([q("#swh-list .swh-empty") !== null, document.activeElement?.id]).toEqual([true, "swh-name"]));
      listed = [b];
      act(() => { void M.load(); });
      await waitFor(() => expect(!!q('#swh-list [data-hook="bbbbbbbb"]')).toBe(true));
    }
    expect(did).toEqual([`confirm:${W.I18N.t("hook.rotateTitle")}`, `confirm:${W.I18N.t("hook.deleteTitle")}`]);
    // another refusal: the draft stays, nothing loaded, the focus on the form's name
    fail = Object.assign(new Error("bad name"), { code: "bad_webhook_name", params: { max: 60 } });
    const loads = calls.filter((c) => c.path === "/api/webhooks").length;
    fireEvent.click(act$('#swh-list [data-hook="bbbbbbbb"]', "edit"));
    await waitFor(() => expect(!!q("#swh-edit")).toBe(true));
    fireEvent.change(q("#swh-e-name")!, { target: { value: "x" } });
    fireEvent.click(act$("#swh-edit", "save"));
    await waitFor(() => expect([q("#swh-msg")!.className, document.activeElement?.id]).toEqual(["pv-meta error", "swh-e-name"]));
    expect([M.wh.getState().draft?.id, calls.filter((c) => c.path === "/api/webhooks").length]).toEqual(["bbbbbbbb", loads]);
    // Delete asks first: No sends nothing
    confirmAnswer = false;
    const n = calls.length;
    await act(() => M.remove(b as any));
    expect(calls.length).toBe(n);
  });

  test("Stage 5.6l: openWebhook / openWebhookNew open the tab; the card in view and its Edit focused, or the form set to a session (once)", async () => {
    server(() => ({ enabled: true, limits, hooks: [hook("aaaaaaaa", "alpha")] }));
    openWebhook("aaaaaaaa");
    expect([did, want.getState().want]).toEqual([["settings:webhooks"], { hook: "aaaaaaaa" }]);
    (HTMLElement.prototype as any).scrollIntoView ??= () => {};
    await pane();
    await waitFor(() => expect(document.activeElement?.getAttribute("data-wh-act")).toBe("edit"));
    expect(want.getState().want).toBeNull();
    openWebhookNew("1");
    await waitFor(() => expect([q<HTMLSelectElement>("#swh-session")!.value, document.activeElement?.id]).toEqual(["1", "swh-name"]));
    // a session the picker does not list: the picker as it was, the form still focused
    (document.activeElement as HTMLElement).blur();
    act(() => openWebhookNew("77"));
    await waitFor(() => expect([q<HTMLSelectElement>("#swh-session")!.value, document.activeElement?.id]).toEqual(["1", "swh-name"]));
  });

  test("texts follow the language without a redraw call; server strings stay text", async () => {
    server(() => ({ enabled: true, limits, hooks: [hook("aaaaaaaa", "<b>x</b>", { instructions: "<img src=x>" }), hook("bbbbbbbb", "y", { refused: { count: 3, at: Date.UTC(2026, 9, 20), why: "ask" } })] }));
    await pane();
    // (Stage 13.2n) only a hook with refused posts says so: how many, when, why
    const refused = [...document.querySelectorAll("#swh-list .swh-refused")].map((e) => [e.closest(".swh-hook")!.getAttribute("data-hook"), e.textContent]);
    expect(refused).toEqual([["bbbbbbbb", expect.stringMatching(/^3 posts refused since the server started, last .*2026.*: a question card was waiting for your answer$/)]]);
    expect([q("#swh-list .swh-name")!.textContent, q("#swh-list .swh-instr-text")!.textContent, document.querySelector("#swh-list b, #swh-list img")]).toEqual(["<b>x</b>", "<img src=x>", null]);
    act(() => { W.I18N.setLocale("ko", { persist: false }); });
    expect(q("#swh-add .card-title")!.textContent).toBe(W.I18N.t("hook.addTitle"));
    act(() => { W.I18N.setLocale("en", { persist: false }); });
    expect(q("#swh-add .card-title")!.textContent).toBe("New webhook");
  });
});
