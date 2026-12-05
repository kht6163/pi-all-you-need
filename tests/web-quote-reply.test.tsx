// Quote reply as React (Stage 8.6j; was app.d/quote-reply.js, Stage 4.1h, D196; 5.0t, D270; 5.0u; 5.6n, D296):
// web/features/quote-reply in happy-dom on the vanilla hub's own registry (lib hookRegistry) and a stand-in page (#form
// with #attachments and #text, #log with an answer). Moved here from tests/ui-quote-reply.test.ts's source checks of
// the fragment: the box made in #form before #attachments, the Reply pill for a passage inside one answer (not two,
// not outside the log), Reply into a strip (the same one once, QUOTES_MAX: a notice), the strips (text only, their x
// and Remove all off while #form[data-sending]), the slots quoteOffer / quoteStrips with their args, the hooks
// composeText 19 (send: the passages first, the sent ones leave once taken; put: given back), submit 49 (a command
// with a quote waiting: not sent), userCard 19 (quote blocks, text only), sessionForget 69, another tab's change.
// Chrome: tests/e2e.d/quote-reply.ts, pip.ts (PiP's quotes).
// Run: bun test tests/web-quote-reply.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.body.innerHTML = `<div id="app"><section id="log"><div class="msg-assistant"><p id="a1">first answer text</p></div><div class="msg-assistant"><p id="a2">second</p></div></section>
  <div id="other">outside</div><form id="form"><ul id="attachments"></ul><textarea id="text"></textarea></form></div>`;
const page = { log: [] as string[] };
const App = g.PiaynLib.hookRegistry(["composeText", "submit", "userCard", "sessionOpen", "sessionForget", "quoteOffer", "quoteStrips"]);
setPage({
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n),
  notice: (m: string | (() => string), kind?: string) => page.log.push(`notice ${kind} ${typeof m === "function" ? m() : m}`),
});
afterAll(() => { setPage(null); });

const { pageStores } = await import("../web/core/stores.ts");
const { contribute } = await import("../web/core/slots.ts");
// what other features add beside Reply and beside the strips (PiP's, at 4 and 13): their args
const seen = { offer: [] as unknown[][], strips: [] as unknown[][] };
contribute("quoteOffer", { order: 4, id: "t", Component: ({ args }: { args: unknown[] }) => { seen.offer.push(args); return <button type="button" className="qr-offer t-offer" hidden={!args[0]}>x</button>; } });
contribute("quoteStrips", { order: 13, id: "t", Component: ({ args }: { args: unknown[] }) => { seen.strips.push(args); return <button type="button" className="qr-act t-act" hidden={!args[1]}>y</button>; } });
await act(async () => { await import("../web/features/quote-reply/index.ts"); });
// (Stage 8.9h, D438) the box is a part of place form.beforeAtts (drawn here in a box right before #attachments), kept
// for the whole file as the page keeps it
const beforeAtts = document.createElement("span");
document.getElementById("attachments")!.before(beforeAtts);
await W.partsKept("form.beforeAtts", beforeAtts);
const Q = await import("../web/features/quote-reply/store.ts");
const QUOTES_MAX = g.PiaynLib.QUOTES_MAX as number;

const $ = (id: string) => document.getElementById(id)!;
const box = () => document.querySelector(".qr-box")!;
const strips = () => [...box().querySelectorAll(".qr-strip")].map((n) => n.querySelector(".qr-text")!.textContent);
/** Selects `from`'s text through `to`'s (the whole of each), then waits out the pill's 160 ms. */
async function select(from: string, to = from) {
  const r = document.createRange();
  r.setStart($(from).firstChild!, 0);
  r.setEnd($(to).firstChild!, $(to).textContent!.length);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(r);
  await act(async () => { document.dispatchEvent(new Event("selectionchange")); await new Promise((res) => setTimeout(res, 200)); });
}

beforeEach(async () => {
  page.log = []; seen.offer = []; seen.strips = [];
  localStorage.clear();
  $("form").removeAttribute("data-sending");
  getSelection()!.removeAllRanges();
  await act(() => { Q.resetQuotes(); pageStores().session.setState({ sid: "7" }); });
});

describe("the box", () => {
  test("in #form before #attachments: the pill, the strips (a group), the actions' row; the slots in their places", () => {
    expect([box().parentElement === beforeAtts && beforeAtts.parentElement!.id, beforeAtts.nextElementSibling!.id, [...box().children].map((n) => n.className)]).toEqual(["form", "attachments", ["qr-offers", "qr-strips", "qr-acts"]]);
    const pill = box().querySelector<HTMLButtonElement>(".qr-offers > .qr-offer:first-child")!;
    expect([pill.hidden, pill.title, pill.textContent, box().querySelector(".qr-strips")!.getAttribute("role"), box().querySelector(".qr-strips")!.getAttribute("aria-label")]).toEqual([true, tt("quote.replyTitle"), tt("quote.reply"), "group", tt("quote.label")]);
    expect([box().querySelector(".qr-offers > .t-offer"), box().querySelector(".qr-acts > .qr-clear + .t-act")].map(Boolean)).toEqual([true, true]);
    expect([seen.offer.at(-1), seen.strips.at(-1)]).toEqual([[""], ["7", 0, false]]);
  });

  test("a passage inside one answer offers Reply (the other offers get it); two answers or outside the log: none; Reply adds a strip, lets the selection go, focuses the box", async () => {
    await select("a1");
    const pill = box().querySelector<HTMLButtonElement>(".qr-offer")!;
    expect([pill.hidden, seen.offer.at(-1)]).toEqual([false, ["first answer text"]]);
    // pressing it keeps the selection (the click reads it)
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    pill.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    await act(() => { fireEvent.click(pill); });
    expect([strips(), getSelection()!.rangeCount, pill.hidden, document.activeElement === $("text"), JSON.parse(localStorage.getItem("piayn.quotes.7")!)]).toEqual([["first answer text"], 0, true, true, ["first answer text"]]);
    await select("a1", "a2");
    expect(pill.hidden).toBe(true);
    await select("other" as never);
    expect(pill.hidden).toBe(true);
  });

  test("the same passage once; QUOTES_MAX at most (a notice); each strip's x removes it, Remove all from two on; both off while a message is on its way", async () => {
    await select("a1");
    await act(() => { fireEvent.click(box().querySelector(".qr-offer")!); });
    await select("a1");
    await act(() => { fireEvent.click(box().querySelector(".qr-offer")!); });
    expect(strips()).toEqual(["first answer text"]);
    await act(() => { Q.qrSet("7", Array.from({ length: QUOTES_MAX }, (_, i) => `p${i}`)); });
    await select("a2");
    await act(() => { fireEvent.click(box().querySelector(".qr-offer")!); });
    expect([strips().length, page.log]).toEqual([QUOTES_MAX, [`notice info ${tt("quote.full", { n: QUOTES_MAX })}`]]);
    const x = box().querySelectorAll<HTMLButtonElement>(".qr-remove");
    expect([x[1]!.getAttribute("aria-label"), x[1]!.title]).toEqual([tt("quote.removeN", { n: 2 }), tt("quote.remove")]);
    await act(() => { fireEvent.click(x[1]!); });
    expect(strips().includes("p1")).toBe(false);
    const clear = box().querySelector<HTMLButtonElement>(".qr-clear")!;
    expect([clear.hidden, clear.textContent]).toEqual([false, tt("quote.clearAll")]);
    // a send under way: the x and Remove all are off (and do nothing)
    await act(async () => { $("form").setAttribute("data-sending", ""); await new Promise((r) => setTimeout(r, 0)); });
    expect([clear.disabled, box().querySelector<HTMLButtonElement>(".qr-remove")!.disabled, seen.strips.at(-1)![2]]).toEqual([true, true, true]);
    Q.qrClear();
    expect(strips().length).toBe(QUOTES_MAX - 1);
    await act(async () => { $("form").removeAttribute("data-sending"); await new Promise((r) => setTimeout(r, 0)); });
    await act(() => { fireEvent.click(clear); });
    expect([strips(), box().querySelector<HTMLElement>(".qr-strips")!.hidden]).toEqual([[], true]);
  });

  test("another tab's change is read again; a deleted session's quotes go (sessionForget 69); another session shows its own", async () => {
    await act(() => { Q.qrSet("7", ["mine"]); });
    localStorage.setItem("piayn.quotes.7", JSON.stringify(["theirs"]));
    await act(() => { dispatchEvent(new StorageEvent("storage", { key: "piayn.quotes.7", storageArea: localStorage })); });
    expect(strips()).toEqual(["theirs"]);
    await act(() => { pageStores().session.setState({ sid: "8" }); });
    expect(strips()).toEqual([]);
    await act(() => { App.emit("sessionForget", "7"); });
    expect([Q.qrGet("7"), localStorage.getItem("piayn.quotes.7")]).toEqual([[], null]);
  });
});

describe("the composer's hooks", () => {
  test("composeText 19: send puts the passages first and takes the sent ones once the server took them (one added meanwhile stays); put gives them back", async () => {
    await act(() => { Q.qrSet("7", ["a", "b"]); });
    const x = { phase: "send", sid: "7", text: "why?", sent: [] as ((sid: string) => void)[] };
    App.emit("composeText", x);
    expect(x.text).toBe(g.PiaynLib.withQuotes(["a", "b"], "why?"));
    await act(() => { Q.qrSet("7", ["a", "b", "c"]); for (const f of x.sent) f("7"); });
    expect(Q.qrGet("7")).toEqual(["c"]);
    const y = { phase: "put", sid: "7", text: g.PiaynLib.withQuotes(["z"], "back"), sent: [] };
    await act(() => { App.emit("composeText", y); });
    expect([y.text, Q.qrGet("7")]).toEqual(["back", ["z", "c"]]);
  });

  test("submit 49: a command with a quote waiting is not sent (a notice); without a quote, or plain words: let through", async () => {
    expect(App.first("submit", { value: "/compact" })).toBeFalsy();
    await act(() => { Q.qrSet("7", ["a"]); });
    expect([App.first("submit", { value: "/compact" }), page.log]).toEqual([true, [`notice info ${tt("quote.noCommand")}`]]);
    expect(App.first("submit", { value: "just words" })).toBeFalsy();
  });

  test("userCard 19: a message that starts with quote lines shows each passage as a quote block over the words (text only)", () => {
    const n = document.createElement("div");
    n.innerHTML = '<div class="bubble">x</div>';
    App.emit("userCard", n, { text: g.PiaynLib.withQuotes(["<b>one</b>", "two"], "and so") });
    expect([...n.querySelector(".bubble")!.children].map((c) => [c.className, c.textContent])).toEqual([["qr-quote", "<b>one</b>"], ["qr-quote", "two"], ["qr-rest", "and so"]]);
    expect(n.querySelector("b")).toBe(null);
    const m = document.createElement("div");
    m.innerHTML = '<div class="bubble">plain</div>';
    App.emit("userCard", m, { text: "plain" });
    expect(m.querySelector(".bubble")!.textContent).toBe("plain");
  });
});
