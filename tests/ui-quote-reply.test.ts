// Quote reply (Stage 4.1h, D196; lib.d/quote-reply.js, app.d/quote-reply.js): the quote lines a reply goes out with,
// their split for the transcript, what a quote stops (commands), and the hooks the fragment takes. The selection, the
// strip and the send run in the browser: tests/e2e.d/quote-reply.ts.
// Run: bun test tests/ui-quote-reply.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, hooks, loadLib } from "./helpers/source.ts";

const L = loadLib();

describe("quote lines (lib.d/quote-reply.js)", () => {
  test("withQuote: the passage as > lines (empty lines >, CRLF normalized), a blank line, the reply; none: the reply as it is", () => {
    expect(L.withQuote("one\r\ntwo\n\nthree", "why?")).toBe("> one\n> two\n>\n> three\n\nwhy?");
    expect(L.withQuote("  passage  ", "")).toBe("> passage");
    expect(L.withQuote("", "just text")).toBe("just text");
    expect(L.withQuote(null, "x")).toBe("x");
  });
  test("cut at QUOTE_MAX characters with …", () => {
    const q = L.withQuote("a".repeat(L.QUOTE_MAX + 50), "r");
    expect(q).toBe(`> ${"a".repeat(L.QUOTE_MAX)}…\n\nr`);
  });
  test("splitQuote: the passage back and the rest; null without leading quote lines; round trip", () => {
    expect(L.splitQuote("> one\n>\n> two\n\nwhy?\nmore")).toEqual({ passage: "one\n\ntwo", rest: "why?\nmore" });
    expect(L.splitQuote(">tight\nrest")).toEqual({ passage: "tight", rest: "rest" });
    expect(L.splitQuote("> only")).toEqual({ passage: "only", rest: "" });
    expect(L.splitQuote("no quote\n> later")).toBeNull();
    expect(L.splitQuote("")).toBeNull();
    for (const [p, r] of [["a\nb", "c"], ["x", "line1\n\nline2"], ["<img src=x onerror=alert(1)>", "&amp;"]]) {
      expect(L.splitQuote(L.withQuote(p, r))).toEqual({ passage: p, rest: r });
    }
  });
  test("splitQuote: a long run of > lines (one pass over the lines, no regex backtracking)", () => {
    expect(L.splitQuote(`${"> x\n".repeat(200_000)}\nend`)!.rest).toBe("end");
  });
  test("(5.0t) withQuotes / splitQuotes: several passages in order, each its own block; round trip; 4.1h's splitQuote reads the second as words", () => {
    expect(L.withQuotes(["one", "two\n\nlines", "  "], "why?")).toBe("> one\n\n> two\n>\n> lines\n\nwhy?");
    expect(L.withQuotes([], "x")).toBe("x");
    expect(L.withQuotes(["a"], "")).toBe("> a");
    expect(L.splitQuotes("> one\n\n> two\n>\n> lines\n\nwhy?")).toEqual({ passages: ["one", "two\n\nlines"], rest: "why?" });
    expect(L.splitQuotes("> a\n\n\n> b")).toEqual({ passages: ["a", "b"], rest: "" });
    expect(L.splitQuotes("no\n> x")).toBeNull();
    for (const [ps, r] of [[["a"], "b"], [["x", "y\nz", "<b>w</b>"], "r1\n\nr2"], [["p"], ""]] as [string[], string][]) expect(L.splitQuotes(L.withQuotes(ps, r))).toEqual({ passages: ps, rest: r });
    // the one-passage split (kept for 4.1h's callers) takes the second block for the words: the strips use splitQuotes
    expect(L.splitQuote(L.withQuotes(["a", "b"], "r"))).toEqual({ passage: "a", rest: "> b\n\nr" });
    expect(L.splitQuotes(`${"> x\n\n".repeat(50_000)}end`)!.passages.length).toBe(50_000);
  });
  test("(5.0t) the waiting passages: cut, repeated ones once, QUOTES_MAX at most; stored per session; a send takes its own first ones only", () => {
    expect(L.QUOTES_MAX).toBe(10);
    const many = Array.from({ length: 12 }, (_, i) => `p${i}`);
    expect(L.cleanQuotes(["a", " a ", "", 5, null, "b", "x".repeat(L.QUOTE_MAX + 9)])).toEqual(["a", "b", `${"x".repeat(L.QUOTE_MAX)}…`]);
    expect(L.cleanQuotes(many)).toEqual(many.slice(0, 10));
    expect(L.addQuote(["a"], "b")).toEqual({ list: ["a", "b"], why: "" });
    expect(L.addQuote(["a"], " a\r\n")).toEqual({ list: ["a"], why: "same" });
    expect(L.addQuote(many.slice(0, 10), "new")).toEqual({ list: many.slice(0, 10), why: "full" });
    expect(L.addQuote([], "  ")).toEqual({ list: [], why: "empty" });
    expect(L.quotesAfterSend(["a", "b", "c"], ["a", "b"])).toEqual(["c"]); // (c added meanwhile stays)
    expect(L.quotesAfterSend(["b", "a"], ["a", "b"])).toEqual(["b", "a"]); // (changed otherwise: left as it is)
    expect(L.quotesAfterSend(["a"], ["a"])).toEqual([]);
    const m = new Map<string, string>();
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null };
    expect(L.writeQuotes(st, "7", ["one", "two"])).toBe(true);
    expect([m.get("piayn.quotes.7"), L.readQuotes(st, "7")]).toEqual(['["one","two"]', ["one", "two"]]);
    m.set("piayn.quotes.8", "{broken");
    m.set("piayn.quotes.9", '{"a":1}');
    expect([L.readQuotes(st, "8"), L.readQuotes(st, "9"), L.readQuotes(st, "10"), L.readQuotes(null, "7")]).toEqual([[], [], [], []]);
    L.writeQuotes(st, "7", []);
    expect(m.has("piayn.quotes.7")).toBe(false);
    // pruneDrafts takes the quotes of sessions that are gone with their drafts (the kept ones stay)
    L.writeQuotes(st, "1", ["kept"]);
    L.writeQuotes(st, "2", ["gone"]);
    expect(L.pruneDrafts(st, ["1"])).toBe(3); // (2's, and the broken 8 and 9)
    expect([...m.keys()]).toEqual(["piayn.quotes.1"]);
  });
  test("quoteBlocks: what a quote in front would stop (an app command, a template / skill, a ! command), not a path", () => {
    for (const s of ["/help", "  /review this", "/skill:x do", "!ls", "/stop"]) expect([s, L.quoteBlocks(s)]).toEqual([s, true]);
    for (const s of ["/usr/bin/x is broken", "why?", "a /help", ""]) expect([s, L.quoteBlocks(s)]).toEqual([s, false]);
  });
});

describe("the fragment (app.d/quote-reply.js) and its seams", () => {
  const app = appSource();
  test("the new hook composeText: send (the form's submit, before the body is made; x.sent after the server took it) and put (putInComposer)", () => {
    expect(app).toContain('const cx = { phase: "send", sid: current, text: expandPastes(value, pastesOf(current)), sent: [] };');
    expect(app.indexOf('App.emit("composeText", cx);')).toBeLessThan(app.indexOf("const body = { text: full, whenBusy: other ? window.PiaynLib.otherMode(sendMode()) : sendMode() };"));
    expect(app).toContain("for (const f of cx.sent) f(sid);");
    expect(fnBody(app, "putInComposer")).toContain('App.emit("composeText", x);');
    expect(hooks(app, "composeText").map((h) => [h.order, h.fn])).toEqual([[19, "qrCompose"]]);
    // (Stage 5.0t) the quotes are in what is sent, so in the request id's fingerprint (4.9d, D248): a retry with them is one message
    expect(app).toContain("const full = cx.text;");
    expect(app).toContain('const fp = window.PiaynLib.sendFingerprint(["messages", body.text, body.attachments || [], body.whenBusy]);');
    const comp = fnBody(app, "qrCompose");
    expect(comp).toContain("x.text = withQuotes(sent, x.text);");
    expect(comp).toContain("x.sent.push((sid) => qrSet(sid, quotesAfterSend(qrGet(sid), sent)));");
    // the strips' x and "Remove all" follow the form's data-sending
    expect(app).toContain('new MutationObserver(qrShow).observe($("form"), { attributes: true, attributeFilter: ["data-sending"] });');
    expect(fnBody(app, "qrShow")).toContain("x.disabled = going;");
    expect(fnBody(app, "qrShow")).toContain("qrUi.clear.disabled = going;");
    expect(hooks(app, "sessionForget").find((h) => h.fn.includes("qrQuotes.delete(id); writeQuotes(store(), id, []);"))?.order).toBe(69);
  });
  test("a command with a quote waiting is not sent (before the shell's 60); the transcript's quote block is textContent only", () => {
    const sub = hooks(app, "submit").map((h) => [h.order, h.fn]);
    expect(sub.findIndex((x) => x[1] === "qrSubmit")).toBeLessThan(sub.findIndex((x) => x[1] === "submitShell"));
    expect(hooks(app, "userCard").find((h) => h.fn === "qrUserCard")?.order).toBe(19);
    const card = fnBody(app, "qrUserCard");
    expect(card).toContain('b.replaceChildren(...parts.passages.map((p) => el("div", "qr-quote", p)));'); // (Stage 5.0t: one block each)
    expect(card).not.toMatch(/innerHTML|fillMarkdown|insertAdjacentHTML/);
    expect(fnBody(app, "qrSelected")).toContain('closest(".msg-assistant")');
    expect(fnBody(app, "qrSelected")).toContain("range.endOffset === 0 && range.endContainer !== range.startContainer ? range.commonAncestorContainer : range.endContainer");
  });
  test("no px placement (CSP): the pill sits in the composer; touch 44 px", () => {
    const frag = fnBody(app, "qrMake") + fnBody(app, "qrShow") + fnBody(app, "qrLook");
    expect(frag).not.toContain(".style");
    expect(fnBody(app, "qrMake")).toContain('$("form").insertBefore(box, $("attachments"));');
    expect(cssSource()).toContain("@media (hover: none), (pointer: coarse){ .qr-offer{ min-height:44px; padding:6px 16px; } .qr-remove{ width:44px; height:44px; } .qr-clear{ min-height:44px; padding:6px 12px; } }");
  });
});
