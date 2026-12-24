// The Ask card as React (Stage 4.1d, D192; 4.9p, D260; Stage 8.6g: was public/app.d/ask.js — its source pins in
// tests/ask.test.ts went here): the dock above the composer from the open session's live state, picks (any number), own
// words (Enter sends once ready, never while composing), Send answer and Decline (POST /ask), the sent state, the
// answer kept in this browser and restored (a reload: the tab's drafts gone), forgotten with a send and the session;
// the state hook's row mark and prune; the call's own card (toolCard 47) at the top of its body. The browser flow:
// tests/e2e.d/ask.ts. Run: bun test tests/web-ask.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, fireEvent, render } = W;
const g = globalThis as any;
const App = W.lib.hookRegistry(["state", "sessionForget", "toolCard"]);
const rec = { notices: [] as string[], synced: 0 };
setPage({ on: App.on, handlers: (n: string) => App.handlers(n), notice: (m: () => string) => rec.notices.push(typeof m === "function" ? m() : m), syncRowStates: () => { rec.synced++; } });
const { setApi } = await import("../web/core/api.ts");
const { pageStores, stores } = await import("../web/core/store.ts");
const { pageList } = await import("../web/core/list.ts");
pageList({ api: async () => ({}), storage: () => null } as any); // (the page's list, on the page's stores)
await import("../web/features/ask/index.ts");
const { AskDock } = await import("../web/features/ask/Dock.tsx");
const S = await import("../web/features/ask/store.ts");

const CARD = {
  id: "t:1", callId: "c1",
  questions: [
    { header: "Database", question: "Which database?", options: [{ label: "Postgres", description: "One server" }, { label: "SQLite" }] },
    { header: "Parts", question: "Which parts?", options: [{ label: "API" }, { label: "UI" }] },
  ],
};
const posts: [string, any][] = [];
let answer: () => unknown = () => ({ ok: true });
const tick = () => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });

/** The dock in #ask-dock with session "s1"'s live state; waits for the lazy card. */
async function dock(asks: unknown[] = [CARD]) {
  setApi(async (path, init) => { posts.push([path, init?.body ? JSON.parse(String(init.body)) : null]); const v = answer(); if (v instanceof Error) throw v; return v; });
  stores().session.setState({ sid: "s1", state: { items: [], asks } });
  const host = document.createElement("div");
  host.id = "ask-dock";
  host.hidden = true;
  document.body.append(host);
  const r = render(<AskDock host={host} />, { container: host });
  for (let i = 0; i < 50 && asks.length && !host.querySelector(".ask-card"); i++) await act(async () => { await new Promise((res) => setTimeout(res, 5)); });
  const q = (sel: string) => host.querySelector<HTMLElement>(sel)!;
  const opt = (qi: number, label: string) => q(`.ask-q[data-q="${qi}"] .ask-opt[data-label="${label}"]`);
  const other = (qi: number) => q(`.ask-q[data-q="${qi}"] .ask-other input`) as HTMLInputElement;
  return { host, r, q, opt, other, pressed: (qi: number) => [...host.querySelectorAll(`.ask-q[data-q="${qi}"] .ask-opt[aria-pressed="true"]`)].map((b) => (b as HTMLElement).dataset.label) };
}

beforeEach(() => { S.resetAsk(); localStorage.clear(); posts.length = 0; rec.notices.length = 0; rec.synced = 0; answer = () => ({ ok: true }); document.body.replaceChildren(); });

describe("the dock", () => {
  test("the open session's cards: questions, answers as buttons, own words; hidden without a card", async () => {
    const d = await dock();
    expect(d.host.hidden).toBe(false);
    expect([d.q(".ask-title").textContent, d.q(".ask-n").textContent]).toEqual([W.I18N.t("ask.title"), W.I18N.t("ask.count", { count: 2 })]);
    expect([...d.host.querySelectorAll(".ask-legend .ask-chip")].map((n) => n.textContent)).toEqual(["Database", "Parts"]);
    expect([d.opt(0, "Postgres").querySelector(".ask-desc")!.textContent, ...[...d.host.querySelectorAll(".ask-how")].map((n) => n.textContent)]).toEqual(["One server", W.I18N.t("ask.pickAny"), W.I18N.t("ask.pickAny")]);
    expect(d.q(".ask-card").getAttribute("aria-labelledby")).toBe(d.q(".ask-title").id);
    expect([d.other(0).maxLength, d.other(0).getAttribute("enterkeyhint"), d.other(1).getAttribute("aria-label")]).toEqual([500, "done", W.I18N.t("ask.otherLabel", { header: "Parts" })]);
    expect((d.q(".ask-send") as HTMLButtonElement).disabled).toBe(true);
    // a model's text is text
    await act(() => { stores().session.setState({ state: { items: [], asks: [{ ...CARD, questions: [{ header: "<b>x</b>", question: "<i>q</i>", options: [{ label: "<u>a</u>" }] }] }] } }); });
    expect([d.host.querySelector("b"), d.q(".ask-chip").textContent]).toEqual([null, "<b>x</b>"]);
    // none waiting (or no session): hidden
    await act(() => { stores().session.setState({ state: { items: [] } }); });
    expect([d.host.hidden, d.host.querySelector(".ask-card")]).toEqual([true, null]);
  });

  // (Stage 10.6m, SR6 F1) a card asked in a turn a person did not start says where it came from, one muted line under its
  // head (the PR comment card's names); a person's card has none
  test("a card from a turn no person started: one line names its source above the questions; a person's card has none", async () => {
    const d = await dock([{ ...CARD, auto: "webhook" }, { ...CARD, id: "t:2", callId: "c2" }]);
    const cards = [...d.host.querySelectorAll(".ask-card")];
    expect(cards.map((c) => c.querySelector(".ask-auto")?.textContent ?? null)).toEqual([W.I18N.t("ask.auto", { source: W.I18N.t("prc.auto.webhook") }), null]);
    expect(W.I18N.t("ask.auto", { source: W.I18N.t("prc.auto.webhook") })).toContain(W.I18N.t("prc.auto.webhook"));
    expect(cards[0]!.querySelector(".ask-head + .ask-auto + .ask-qs > .ask-q:first-child")).not.toBeNull();
  });

  test("picks: each option toggles, a second one joins the first; own words keep the picks and a pick the own words (13.1a, D670); Send once every question has an answer", async () => {
    const d = await dock();
    await act(() => { fireEvent.click(d.opt(0, "Postgres")); });
    await act(() => { fireEvent.click(d.opt(0, "SQLite")); });
    expect(d.pressed(0)).toEqual(["Postgres", "SQLite"]);
    await act(() => { fireEvent.click(d.opt(0, "SQLite")); });
    expect(d.pressed(0)).toEqual(["Postgres"]);
    await act(() => { fireEvent.click(d.opt(0, "Postgres")); });
    expect(d.pressed(0)).toEqual([]);
    await act(() => { fireEvent.click(d.opt(0, "Postgres")); fireEvent.click(d.opt(1, "UI")); fireEvent.click(d.opt(1, "API")); });
    expect(d.pressed(1)).toEqual(["API", "UI"]);
    await act(() => { d.other(0).value = "MySQL"; fireEvent.input(d.other(0)); });
    expect(d.pressed(0)).toEqual(["Postgres"]);
    await act(() => { fireEvent.click(d.opt(0, "SQLite")); });
    expect([d.pressed(0), d.other(0).value]).toEqual([["Postgres", "SQLite"], "MySQL"]);
    expect((d.q(".ask-send") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { fireEvent.click(d.q(".ask-send")); });
    await tick();
    expect(posts).toEqual([["/api/sessions/s1/ask", { id: "t:1", answers: [{ picked: ["Postgres", "SQLite"], other: "MySQL" }, { picked: ["API", "UI"] }] }]]);
    // sent: everything off, it says so, until the card leaves the state
    expect([d.q(".ask-card").dataset.state, d.q(".ask-msg").textContent, (d.q(".ask-decline") as HTMLButtonElement).disabled, (d.opt(1, "UI") as HTMLButtonElement).disabled, d.other(0).disabled]).toEqual(["sent", W.I18N.t("ask.sent"), true, true, true]);
    expect(S.askSent.has(S.askKey("s1", "t:1"))).toBe(true);
    await act(async () => { fireEvent.click(d.q(".ask-send")); });
    expect(posts.length).toBe(1); // once
  });

  test("Enter in own words sends once ready, never while composing (IME); a refusal says why on the notice line, the card stays", async () => {
    answer = () => Object.assign(new Error("gone"), { code: "ask_gone" });
    const d = await dock([{ id: "t:2", callId: "c2", questions: [CARD.questions[0]] }]);
    await act(() => { d.other(0).value = "mine"; fireEvent.input(d.other(0)); });
    await act(() => { fireEvent.keyDown(d.other(0), { key: "Enter", isComposing: true }); });
    await act(() => { fireEvent.keyDown(d.other(0), { key: "Enter", keyCode: 229 }); });
    expect(posts).toEqual([]);
    await act(async () => { fireEvent.keyDown(d.other(0), { key: "Enter" }); });
    await tick();
    expect(posts.map(([, b]) => b)).toEqual([{ id: "t:2", answers: [{ picked: [], other: "mine" }] }]);
    expect([rec.notices.length, d.q(".ask-card").dataset.state, (d.q(".ask-send") as HTMLButtonElement).disabled]).toEqual([1, "", false]);
    expect(rec.notices[0]).toBe(W.lib.requestErrorText("ask_gone", "gone"));
  });

  test("Decline answers it without picks", async () => {
    const d = await dock();
    await act(async () => { fireEvent.click(d.q(".ask-decline")); });
    await tick();
    expect(posts).toEqual([["/api/sessions/s1/ask", { id: "t:1", decline: true }]]);
  });

  // (Stage 12.1s) a person asked for a card that folds to one line above the composer, the chat above it in sight
  test("fold: the head's button hides the body (aria-expanded), the picks and own words stay; kept per card across another session and back; a new card comes unfolded", async () => {
    const d = await dock();
    const btn = () => d.q(".ask-fold") as HTMLButtonElement;
    const body = () => [".ask-qs", ".ask-acts"].map((s) => d.q(s).hidden);
    expect([btn().getAttribute("aria-expanded"), btn().getAttribute("aria-label"), body()]).toEqual(["true", W.I18N.t("ask.fold"), [false, false]]);
    expect(btn().getAttribute("aria-controls")!.split(" ").map((id) => document.getElementById(id)!.className)).toEqual(["ask-qs", "ask-acts card-f"]);
    await act(() => { fireEvent.click(d.opt(0, "Postgres")); d.other(1).value = "and docs"; fireEvent.input(d.other(1)); });
    await act(() => { btn().focus(); fireEvent.click(btn()); });
    expect([btn().getAttribute("aria-expanded"), btn().getAttribute("aria-label"), body(), d.q(".ask-card").dataset.folded, document.activeElement === btn()]).toEqual(["false", W.I18N.t("ask.unfold"), [true, true], "1", true]);
    // the head stays one line: title, "2 questions" (one question: its header's chip), the button
    expect([d.q(".ask-title").textContent, d.q(".ask-n").textContent, d.host.querySelector(".ask-head .ask-chip")]).toEqual([W.I18N.t("ask.title"), W.I18N.t("ask.count", { count: 2 }), null]);
    // another session and back (the dock drawn again): still folded, the draft kept
    await act(() => { stores().session.setState({ sid: "s2", state: { items: [], asks: [] } }); });
    expect(d.host.querySelector(".ask-card")).toBe(null);
    await act(() => { stores().session.setState({ sid: "s1", state: { items: [], asks: [CARD] } }); });
    await tick();
    expect([btn().getAttribute("aria-expanded"), body()]).toEqual(["false", [true, true]]);
    // a state push with a new card: the new one unfolded, the old one still folded; a tap on the head's empty part unfolds
    const ONE = { id: "t:9", callId: "c9", questions: [CARD.questions[0]] };
    await act(() => { stores().session.setState({ state: { items: [], asks: [CARD, ONE] } }); });
    await tick();
    const cards = () => [...d.host.querySelectorAll<HTMLElement>(".ask-card")].map((c) => c.querySelector(".ask-fold")!.getAttribute("aria-expanded"));
    expect(cards()).toEqual(["false", "true"]);
    const second = () => d.host.querySelectorAll<HTMLElement>(".ask-card")[1]!;
    await act(() => { fireEvent.click(second().querySelector(".ask-fold")!); });
    expect([cards(), second().querySelector(".ask-head .ask-chip")!.textContent]).toEqual([["false", "false"], "Database"]);
    await act(() => { fireEvent.click(d.q(".ask-head")); });
    expect([cards(), body(), d.pressed(0), d.other(1).value]).toEqual([["true", "false"], [false, false], ["Postgres"], "and docs"]);
    expect((d.q(".ask-send") as HTMLButtonElement).disabled).toBe(false);
  });

  test("the answer not sent yet is kept in this browser and comes back after a reload; a send forgets it; so does the session's end", async () => {
    let d = await dock();
    await act(() => { fireEvent.click(d.opt(0, "Postgres")); fireEvent.click(d.opt(0, "SQLite")); d.other(0).value = "or MySQL"; fireEvent.input(d.other(0)); d.other(1).value = "and docs"; fireEvent.input(d.other(1)); });
    const kept = () => JSON.parse(localStorage.getItem("piayn.ask.s1") || "null");
    expect(kept().cards["t:1"]).toMatchObject({ callId: "c1", picked: [["Postgres", "SQLite"], []], other: ["or MySQL", "and docs"] });
    // a reload: the tab's drafts gone, the kept answer comes back into the card
    d.r.unmount();
    S.resetAsk();
    d = await dock();
    expect([d.pressed(0), d.other(0).value, d.other(1).value]).toEqual([["Postgres", "SQLite"], "or MySQL", "and docs"]);
    await act(async () => { fireEvent.click(d.q(".ask-send")); });
    await tick();
    expect(kept()).toBe(null);
    // the session deleted (sessionForget 67): its drafts and kept answers go
    localStorage.setItem("piayn.ask.s9", JSON.stringify({ v: 1, cards: { x: { at: Date.now() } } }));
    App.emit("sessionForget", "s9");
    expect(localStorage.getItem("piayn.ask.s9")).toBe(null);
  });
});

describe("the state hook and the call's card", () => {
  test("state 187: the open row asks at once (and stops), answered cards no longer waiting go, an ended call's kept answer goes", async () => {
    pageStores().list.setState({ sessions: [{ id: "s1", title: "a" } as any], loaded: true });
    stores().session.setState({ sid: "s1" });
    App.emit("state", { items: [], asks: [CARD] });
    expect([(pageList().knownSessions() as any[])[0].asking, rec.synced]).toEqual([true, 1]);
    App.emit("state", { items: [], asks: [CARD] });
    expect(rec.synced).toBe(1); // no change: no redraw
    localStorage.setItem("piayn.ask.s1", JSON.stringify({ v: 1, cards: { "t:1": { callId: "c1", picked: [["SQLite"], []], other: ["", ""], at: Date.now() } } }));
    S.askSent.add(S.askKey("s1", "t:1"));
    App.emit("state", { items: [{ type: "tool", id: "c1", status: "done" }] });
    expect([(pageList().knownSessions() as any[])[0].asking, rec.synced, S.askSent.size, localStorage.getItem("piayn.ask.s1")]).toEqual([undefined, 2, 0, null]);
  });

  test("toolCard 47: an ask call's card at the top of its body: waiting, the answers, declined (in the chat); other tools untouched", () => {
    expect(App.handlers("toolCard").map((h: { order: number }) => h.order)).toEqual([47]);
    const body = document.createElement("div");
    body.className = "tool-body";
    body.append(Object.assign(document.createElement("pre"), { className: "args" }), Object.assign(document.createElement("pre"), { className: "term" }));
    document.body.append(body);
    const fill = (item: unknown) => act(() => { App.emit("toolCard", document.createElement("details"), item, body); });
    fill({ name: "bash", status: "running" });
    expect(body.querySelector(".ask-call-host")).toBe(null);
    fill({ name: "ask", status: "running" });
    const call = () => body.querySelector<HTMLElement>(":scope > .ask-call-host > .ask-call")!;
    expect([body.firstElementChild!.className, call().dataset.state, call().textContent]).toEqual(["ask-call-host", "waiting", W.I18N.t("ask.waiting")]);
    fill({ name: "ask", status: "done", ask: { answers: [{ header: "Database", answer: "SQLite" }, { header: "<b>P</b>", answer: "API" }] } });
    expect([body.querySelectorAll(".ask-call-host").length, call().dataset.state, [...call().querySelectorAll("dt, dd")].map((n) => n.textContent), body.querySelector("b")]).toEqual([1, "answered", ["Database", "SQLite", "<b>P</b>", "API"], null]);
    fill({ name: "ask", status: "done", ask: { declined: "chat" } });
    expect([call().dataset.state, call().textContent]).toEqual(["declined", W.I18N.t("ask.inChat")]);
    fill({ name: "ask", status: "done", ask: { declined: "person" } });
    expect(call().textContent).toBe(W.I18N.t("ask.declined"));
    fill({ name: "ask", status: "done" });
    expect([call().dataset.state, call().childElementCount]).toEqual(["", 0]);
  });
});
