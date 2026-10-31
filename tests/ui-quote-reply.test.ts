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
  test("quoteBlocks: what a quote in front would stop (an app command, a template / skill, a ! command), not a path", () => {
    for (const s of ["/help", "  /review this", "/skill:x do", "!ls", "/stop"]) expect([s, L.quoteBlocks(s)]).toEqual([s, true]);
    for (const s of ["/usr/bin/x is broken", "why?", "a /help", ""]) expect([s, L.quoteBlocks(s)]).toEqual([s, false]);
  });
});

describe("the fragment (app.d/quote-reply.js) and its seams", () => {
  const app = appSource();
  test("the new hook composeText: send (the form's submit, before the body is made; x.sent after the server took it) and put (putInComposer)", () => {
    expect(app).toContain('const cx = { phase: "send", sid: current, text: expandPastes(value, pastesOf(current)), sent: [] };');
    expect(app.indexOf('App.emit("composeText", cx);')).toBeLessThan(app.indexOf("const body = { text: full, requestId: uuid(), whenBusy: other ? window.PiaynLib.otherMode(sendMode()) : sendMode() };"));
    expect(app).toContain("for (const f of cx.sent) f(sid);");
    expect(fnBody(app, "putInComposer")).toContain('App.emit("composeText", x);');
    expect(hooks(app, "composeText").map((h) => [h.order, h.fn])).toEqual([[19, "qrCompose"]]);
  });
  test("a command with a quote waiting is not sent (before the shell's 60); the transcript's quote block is textContent only", () => {
    const sub = hooks(app, "submit").map((h) => [h.order, h.fn]);
    expect(sub.findIndex((x) => x[1] === "qrSubmit")).toBeLessThan(sub.findIndex((x) => x[1] === "submitShell"));
    expect(hooks(app, "userCard").find((h) => h.fn === "qrUserCard")?.order).toBe(19);
    const card = fnBody(app, "qrUserCard");
    expect(card).toContain('const q = el("div", "qr-quote", parts.passage);');
    expect(card).not.toMatch(/innerHTML|fillMarkdown|insertAdjacentHTML/);
    expect(fnBody(app, "qrSelected")).toContain('closest(".msg-assistant")');
    expect(fnBody(app, "qrSelected")).toContain("range.endOffset === 0 && range.endContainer !== range.startContainer ? range.commonAncestorContainer : range.endContainer");
  });
  test("no px placement (CSP): the pill sits in the composer; touch 44 px", () => {
    const frag = fnBody(app, "qrMake") + fnBody(app, "qrShow") + fnBody(app, "qrLook");
    expect(frag).not.toContain(".style");
    expect(fnBody(app, "qrMake")).toContain('$("form").insertBefore(box, $("attachments"));');
    expect(cssSource()).toContain("@media (hover: none), (pointer: coarse){ .qr-offer{ min-height:44px; padding:6px 16px; } .qr-remove{ width:44px; height:44px; } }");
  });
});
