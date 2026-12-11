// related: whole-tree web/features/schedules/
// Scheduled messages (Stage 2.5k; Stage 5.0m, D268; React since Stage 8.2k, D418): web/features/schedules in happy-dom
// with a fake api and a fake vanilla page (its hub, overlay registry, command registry, back stack, sheetOpener /
// focusBack, the open session and its state). Replaces tests/ui-schedules.test.ts's source checks of
// app.d/schedules.js and index.html's chip. Chrome: tests/e2e.d/schedules.ts. Run: bun test tests/web-schedules.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { missingKeys, withLocale } from "./helpers/source.ts";
import { names, tsFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";
import { pageCommands } from "../web/core/commands.ts";

const W = await webEnv();
const { act, waitFor } = W;
const app = document.createElement("div");
app.id = "app";
const chipHost = document.createElement("button");
chipHost.id = "sched-chip";
chipHost.hidden = true;
document.body.append(app, chipHost);
const g = globalThis as any;

const page = {
  hooks: [] as [string, number][],
  fns: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>][],
  layers: [] as [string, () => void][],
  notices: [] as string[],
  log: [] as unknown[][],
  // (Stage 8.8r) the open session and its state are the session store's (sid, state); the stores are fresh after
  // each test: W.keep puts the sid back
  sid: "5",
  get current() { return this.sid; },
  set current(sid: string) { this.sid = sid; stores().session.setState({ sid }); },
  get state(): any { return stores().session.getState().state; },
  set state(state: any) { stores().session.setState({ state }); },
};
W.keep(() => stores().session.setState({ sid: page.sid }));
/** The page's slash command runners (web/core/commands.ts): /schedule registers there. */
const commands = () => pageCommands();
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.fns.set(name, fn); },
  overlay: (name: string, o: { closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn]),
  backStack: { open: (k: string, c: () => void) => { page.layers.push([k, c]); }, close: async (k: string) => { page.layers = page.layers.filter(([x]) => x !== k); }, has: () => false },
  sheetOpener: () => { const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { page.log.push(["focusBack", n?.id]); n?.focus(); return true; },
  syncInert: () => {},
  notice: (msg: () => string, kind: string) => page.notices.push(`${kind}:${msg()}`),
  sessionName: (id: string) => `Session ${id}`,
  leaveSettings: () => page.log.push(["leaveSettings"]),
});
afterAll(() => { setPage(null); });
await act(async () => { await import("../web/features/schedules/index.ts"); });
// (Stage 8.9f, D438) the chip in #sched-chip and the sheet in the layers (it portals itself to the body's end)
await W.partsKept("sched-chip", chipHost); await W.partsKept("layers", document.createElement("div"));
const store = await import("../web/features/schedules/store.ts");
const { port } = await import("../web/core/ports.ts");
const { exposed } = await import("../web/core/test-window.ts");
const B = { install: () => ({ provided: { openSchedules: exposed().openSchedules, noteServerClock: port("noteServerClock") } as Record<string, unknown> }) };
const { setApi } = await import("../web/core/api.ts");
const { sch, chip, closeSchedules, openSchedules } = store;

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const q = (sel: string) => document.querySelector(sel) as HTMLElement;
const S = (id: string, more: Record<string, unknown> = {}) => ({ id, text: `message ${id}`, next: Date.now() + 30 * 60_000, zone: "UTC", revision: 0, ...more });
const pushState = (state: any) => { page.state = state; act(() => { page.fns.get("state")!(state); }); };
const close = () => act(() => closeSchedules(false));
const type = (el: HTMLElement, v: string) => act(() => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
/** A fake api that also keeps the requests' methods and bodies. */
function fakeApi(answer: (path: string, init?: RequestInit) => unknown) {
  const got: { path: string; method: string; body: any }[] = [];
  setApi(async (path: string, init?: RequestInit) => {
    got.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const v = await answer(path, init);
    if (v instanceof Error) throw v;
    return v;
  });
  return got;
}

describe("scheduled messages (React)", () => {
  test("registered: hooks state 150, sessionOpen 190, sessionClose 150, the session menu 110, the launcher 113; /schedule; the overlay's occasions; given to the page by name", () => {
    expect(page.hooks).toEqual([["state", 150], ["sessionOpen", 190], ["sessionClose", 150], ["sessionMenu", 110], ["launcher", 113]]);
    expect(page.overlays).toEqual([["schedules", { login: 73, hashchange: 33, "open:overlay": 23, "open:launcher": 33, "open:settings": 33, settings: 33 }]]);
    expect(commands().commandNames()).toEqual(["schedule"]);
    const P = B.install().provided;
    expect([typeof P.openSchedules, typeof P.noteServerClock]).toEqual(["function", "function"]);
    const box = $("sched-sheet");
    expect([box.parentElement, box.className, box.hidden, q("#sched-sheet .cf-panel").className, q("#sched-sheet .cf-panel").getAttribute("aria-labelledby")]).toEqual([document.body, "confirm sch-board", true, "cf-panel sch-pnl", "sch-title"]);
  });

  test("the chip: hidden without schedules; \"N scheduled\" and a countdown to the soonest one not paused on the server's clock; all paused: \"N paused\", no countdown; hidden when the session goes", async () => {
    pushState({ schedules: [] });
    expect(chipHost.hidden).toBe(true);
    // the server's clock is 10 minutes ahead of this browser's: the countdown follows it
    act(() => { (B.install().provided.noteServerClock as (at: number) => void)(Date.now() + 10 * 60_000); });
    pushState({ schedules: [S("1", { next: Date.now() + 40 * 60_000 }), S("2", { paused: 1 })] });
    expect([chipHost.hidden, $("sched-chip-text").textContent, chipHost.title, chipHost.getAttribute("aria-label")]).toEqual([false, tt("sched.chip", { count: 2 }), tt("sched.chipTitle", { count: 2 }), tt("sched.chipTitle", { count: 2 })]);
    expect([$("sched-chip-count").hidden, /^(29|30):\d\d$/.test($("sched-chip-count").textContent!)]).toEqual([false, true]);
    pushState({ schedules: [S("2", { paused: 1 })] });
    expect([$("sched-chip-text").textContent, $("sched-chip-count").hidden]).toEqual([tt("sched.chipPaused", { count: 1 }), true]);
    act(() => { page.fns.get("sessionOpen")!("6"); });
    expect(chipHost.hidden).toBe(true);
    page.current = "";
    pushState({ schedules: [S("1")] }); // (no session open: nothing)
    expect(chipHost.hidden).toBe(true);
    page.current = "5";
    act(() => { (B.install().provided.noteServerClock as (at: number) => void)(Date.now()); });
  });

  test("its ways in: the chip, the session menu (that session), the launcher (only with a session, leaving settings), /schedule alone; /schedule <when> posts with this browser's zone and says when it goes", async () => {
    pushState({ schedules: [S("1")] });
    await act(async () => { chipHost.click(); });
    expect([sch.getState().open, sch.getState().sid]).toEqual([true, "5"]);
    close();
    let item: any;
    page.fns.get("sessionMenu")!({ item: (o: any) => { item = o; } });
    expect([item.act, item.icon, item.label]).toEqual(["schedules", "clock", "menu.schedules"]);
    const got = fakeApi((p) => (p === "/api/sessions/7/state" ? { schedules: [S("3")] } : { schedules: [S("4")], schedule: S("4") }));
    await act(async () => { await item.run({ id: 7 }); });
    expect([sch.getState().sid, sch.getState().items.map((s) => s.id), got.map((r) => r.path)]).toEqual(["7", ["3"], ["/api/sessions/7/state"]]);
    close();
    let acts: any[] = [];
    page.fns.get("launcher")!({ act: (...a: any[]) => acts.push(a) });
    expect(acts.map((a) => [a[0], a[1]])).toEqual([[tt("sched.launcher"), "clock"]]);
    await act(async () => { acts[0][2](); });
    expect([sch.getState().open, page.log.some((l) => l[0] === "leaveSettings")]).toEqual([true, true]);
    close();
    page.current = "";
    acts = [];
    page.fns.get("launcher")!({ act: (...a: any[]) => acts.push(a) });
    expect(acts).toEqual([]);
    page.current = "5";
    await act(async () => { await commands().commandRun("schedule")!("  ", "5"); });
    expect(sch.getState().open).toBe(true);
    close();
    page.notices.length = 0;
    await act(async () => { await commands().commandRun("schedule")!("in 30m check", "5"); });
    expect(got.at(-1)).toMatchObject({ path: "/api/sessions/5/schedules", method: "POST", body: { when: "in 30m check", zone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
    expect([page.notices.length, page.notices[0]!.startsWith("info:"), page.state.schedules.map((s: any) => s.id)]).toEqual([1, true, ["4"]]);
  });

  test("the sheet: a layer with #app inert, the quick field focused; empty: \"none\"; quick add (empty: refused in words) makes a card and the field empties; Esc closes, the focus back", async () => {
    pushState({ schedules: [] });
    const opener = document.createElement("button");
    opener.id = "opener";
    document.body.append(opener);
    opener.focus();
    await act(async () => { await openSchedules("5"); });
    await waitFor(() => expect(document.activeElement?.id).toBe("sch-quick-text"));
    expect([$("sched-sheet").hidden, app.inert, page.layers.map(([k]) => k), $("sch-title").textContent, q("#sch-list .sch-empty").textContent]).toEqual([false, true, ["schedules"], tt("sched.title", { title: "Session 5" }), tt("sched.none")]);
    await act(async () => { $("sch-add").click(); });
    expect($("sch-msg").textContent).toBe(tt("err.bad_schedule"));
    const got = fakeApi(() => ({ schedules: [S("1", { text: "check" })], schedule: S("1") }));
    await type($("sch-quick-text"), "in 30m check");
    await act(async () => { $("sch-add").click(); });
    await waitFor(() => expect(q('#sch-list .sch-card[data-id="1"] .sch-text')?.textContent).toBe("check"));
    expect([($("sch-quick-text") as HTMLInputElement).value, $("sch-msg").textContent, got[0]!.body.when]).toEqual(["", "", "in 30m check"]);
    await act(async () => { $("sched-sheet").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([$("sched-sheet").hidden, app.inert, document.activeElement?.id]).toEqual([true, false, "opener"]);
    opener.remove();
  });

  test("a card: when (and its repeat), the countdown, skipped, compacts, the message as text; paused: the badge, and a past one-time message says Resume sends it now; Pause posts", async () => {
    pushState({ schedules: [S("1", { text: "<b>x</b>" }), S("2", { every: { minutes: 120 }, compactBefore: true, skipped: 2, skippedAt: Date.now() - 60_000 }), S("3", { paused: 1, next: Date.now() - 1000 })] });
    await act(async () => { await openSchedules("5"); });
    const card = (id: string) => q(`#sch-list .sch-card[data-id="${id}"]`);
    await waitFor(() => expect(card("3")).not.toBeNull());
    expect([card("1").querySelector(".sch-text")!.textContent, card("1").querySelector("b"), /^\d+:\d\d$/.test(card("1").querySelector(".sch-count")!.textContent!)]).toEqual(["<b>x</b>", null, true]);
    expect([!!card("2").querySelector(".sch-skipped"), card("2").querySelector(".sch-compacts")!.textContent, card("2").querySelector(".sch-when")!.textContent!.includes(tt("sched.everyHours", { count: 2 }))]).toEqual([true, tt("sched.compacts"), true]);
    expect([card("3").hasAttribute("data-paused"), card("3").querySelector(".sch-badge")!.textContent, card("3").querySelector(".sch-count"), card("3").querySelector(".sch-late")!.textContent, card("3").querySelector(".sch-pause")!.getAttribute("aria-describedby")]).toEqual([true, tt("sched.paused"), null, tt("sched.resumeSendsNow"), "sch-late-3"]);
    const got = fakeApi(() => ({ schedules: [S("1", { paused: 5 })], schedule: S("1", { paused: 5 }) }));
    page.notices.length = 0;
    await act(async () => { (card("1").querySelector(".sch-pause") as HTMLElement).click(); });
    await waitFor(() => expect(page.notices).toEqual([`info:${tt("sched.pausedNote")}`]));
    expect(got[0]).toMatchObject({ path: "/api/sessions/5/schedules/1", method: "POST", body: { paused: true } });
    close();
  });

  test("a card opens its editor in its place (the message focused, Once pressed, a preview); Save sends only what changed with the revision; another revision turns Save off", async () => {
    pushState({ schedules: [S("1"), S("2", { revision: 3 })] });
    await act(async () => { await openSchedules("5"); });
    await waitFor(() => expect(q('#sch-list [data-sch-edit="2"]')).not.toBeNull());
    await act(async () => { q('#sch-list [data-sch-edit="2"]').click(); });
    const ed = () => q("#sch-list .sch-editing");
    await waitFor(() => expect(document.activeElement).toBe(ed().querySelector(".sch-ed-text")));
    expect([...q("#sch-list").children].map((n) => (n as HTMLElement).dataset.id ?? "editor")).toEqual(["1", "editor"]);
    expect([ed().querySelector(".sch-ed-text")!.getAttribute("rows"), ed().querySelector('[data-ui-key="sch-kind:once"]')!.getAttribute("aria-pressed"), ed().querySelector(".sch-ed-preview")!.textContent!.length > 0]).toEqual(["6", "true", true]);
    await type(ed().querySelector(".sch-ed-text") as HTMLElement, "edited");
    const got = fakeApi(() => ({ schedules: [S("1"), S("2", { text: "edited", revision: 4 })], schedule: S("2") }));
    await act(async () => { (ed().querySelector(".sch-save") as HTMLElement).click(); });
    await waitFor(() => expect(ed()).toBeNull());
    expect(got[0]).toEqual({ path: "/api/sessions/5/schedules/2", method: "PUT", body: { revision: 3, text: "edited" } });
    await waitFor(() => expect(document.activeElement).toBe(q('#sch-list [data-sch-edit="2"]')));
    // edited elsewhere while open: said, Save off (the draft kept)
    await act(async () => { q('#sch-list [data-sch-edit="1"]').click(); });
    await type(ed().querySelector(".sch-ed-text") as HTMLElement, "mine");
    pushState({ schedules: [S("1", { revision: 1 })] });
    expect([ed().querySelector(".sch-ed-warn")!.textContent, (ed().querySelector(".sch-save") as HTMLButtonElement).disabled, (ed().querySelector(".sch-ed-text") as HTMLTextAreaElement).value]).toEqual([tt("sched.ed.changed"), true, "mine"]);
    // gone: said; Pause and Delete off
    pushState({ schedules: [] });
    expect([ed().querySelector(".sch-ed-warn")!.textContent, (ed().querySelector(".sch-delete") as HTMLButtonElement).disabled]).toEqual([tt("sched.ed.gone"), true]);
    close();
  });

  test("New: a repeat every 2 hours, compacting first, posted with the time as data; Esc leaves an editor first (its card or New focused), then the sheet", async () => {
    pushState({ schedules: [] });
    await act(async () => { await openSchedules("5"); });
    await waitFor(() => expect($("sch-new")).not.toBeNull());
    await act(async () => { $("sch-new").click(); });
    const ed = () => q("#sch-list .sch-editing");
    await type(ed().querySelector(".sch-ed-text") as HTMLElement, "repeat");
    // (days: the day buttons, Monday first, named as dayNames names them in the UI language)
    await act(async () => { (ed().querySelector('[data-ui-key="sch-kind:days"]') as HTMLElement).click(); });
    const names = W.lib.dayNames(W.I18N.locale());
    expect([...ed().querySelectorAll(".sch-day")].map((b) => b.textContent)).toEqual([1, 2, 3, 4, 5, 6, 0].map((d) => names[d]));
    await act(async () => { (ed().querySelector('[data-ui-key="sch-kind:every"]') as HTMLElement).click(); });
    expect(ed().querySelector('[data-ui-key="sch-compact"]')).not.toBeNull();
    await type(ed().querySelector('[data-ui-key="sch-amount"]') as HTMLElement, "2");
    await act(async () => { (ed().querySelector('[data-ui-key="sch-unit:hours"]') as HTMLElement).click(); });
    await act(async () => { (ed().querySelector('[data-ui-key="sch-compact"]') as HTMLElement).click(); });
    expect([ed().querySelector('[data-ui-key="sch-unit:hours"]')!.getAttribute("aria-pressed"), (ed().querySelector(".sch-save") as HTMLButtonElement).disabled, ed().querySelector(".sch-ed-preview")!.classList.contains("bad")]).toEqual(["true", false, false]);
    const got = fakeApi(() => ({ schedules: [S("9", { every: { minutes: 120 } })], schedule: S("9") }));
    await act(async () => { (ed().querySelector(".sch-save") as HTMLElement).click(); });
    await waitFor(() => expect(got.length).toBe(1));
    expect(got[0]).toMatchObject({ path: "/api/sessions/5/schedules", method: "POST", body: { text: "repeat", every: { minutes: 120 }, compactBefore: true } });
    await waitFor(() => expect(q('#sch-list .sch-card[data-id="9"]')).not.toBeNull());
    await act(async () => { q('#sch-list [data-sch-edit="9"]').click(); });
    await act(async () => { $("sched-sheet").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([ed(), $("sched-sheet").hidden, document.activeElement]).toEqual([null, false, q('#sch-list [data-sch-edit="9"]')]);
    await act(async () => { $("sched-sheet").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect($("sched-sheet").hidden).toBe(true);
  });

  test("Delete is asked again in the editor, then deletes; opened at a card (the incoming sheet), that card is focused; Back closes it", async () => {
    pushState({ schedules: [S("1"), S("2")] });
    await act(async () => { await openSchedules("5", "2"); });
    await waitFor(() => expect(document.activeElement).toBe(q('#sch-list [data-sch-edit="2"]')));
    await act(async () => { q('#sch-list [data-sch-edit="2"]').click(); });
    const del = () => q("#sch-list .sch-editing .sch-delete");
    const got = fakeApi(() => ({ schedules: [S("1")] }));
    await act(async () => { del().click(); });
    expect([del().textContent, del().classList.contains("sch-danger"), got.length]).toEqual([tt("sched.ed.deleteSure"), true, 0]);
    await act(async () => { del().click(); });
    await waitFor(() => expect(q('#sch-list .sch-card[data-id="2"]')).toBeNull());
    expect(got[0]).toMatchObject({ path: "/api/sessions/5/schedules/2", method: "DELETE" });
    await waitFor(() => expect(document.activeElement?.id).toBe("sch-new"));
    await act(async () => { page.layers.find(([k]) => k === "schedules")![1](); });
    expect($("sched-sheet").hidden).toBe(true);
  });

  test("a language switch redraws the chip and the sheet (no relocalize handler)", async () => {
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      pushState({ schedules: [S("1", { paused: 1 })] });
      await act(async () => { await openSchedules("5"); });
      await waitFor(() => expect($("sch-new")).not.toBeNull());
      expect([$("sched-chip-text").textContent, q("#sch-new span").textContent]).toEqual(["1 paused", "New"]);
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect(q("#sch-new span").textContent).toBe(withLocale("ko", () => tt("sched.new")));
      close();
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("no vanilla fragment; its keys in the dictionary; server strings as text only", () => {
    expect(existsSync(join(ROOT, "public/app.d/schedules.js"))).toBe(false);
    // (Stage 11.7d, D585) the feature's code parsed: its names and string literals (comments never count)
    const n = names(tsFiles("web/features/schedules"));
    expect(["innerHTML", "insertAdjacentHTML", "dangerouslySetInnerHTML"].filter((w) => n.ids.has(w))).toEqual([]);
    const keys = [...n.strings].filter((k) => /^(?:sched|menu|err|ctx)\.[\w.]+$/.test(k) && !k.endsWith("."));
    expect(keys.length).toBeGreaterThan(30);
    expect(missingKeys(keys)).toEqual([]);
  });
});
