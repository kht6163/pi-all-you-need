// Quote reply (Stage 4.1h, D196; lib.d/quote-reply.js, app.d/quote-reply.js): the quote lines a reply goes out with,
// their split for the transcript, what a quote stops (commands), and the hooks the fragment takes. The selection, the
// strip and the send run in the browser: tests/e2e.d/quote-reply.ts.
// Run: bun test tests/ui-quote-reply.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, hooks, loadLib, publicSource } from "./helpers/source.ts";
import { FakeEl, fakeDoc, MemStorage } from "./helpers/fakedom.ts";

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
  // (Stage 5.3a: 4.1h's one-passage splitQuote, which only these tests called, is gone; the same cases through splitQuotes)
  test("splitQuotes, one passage: the passage back and the rest; null without leading quote lines; round trip", () => {
    expect(L.splitQuotes("> one\n>\n> two\n\nwhy?\nmore")).toEqual({ passages: ["one\n\ntwo"], rest: "why?\nmore" });
    expect(L.splitQuotes(">tight\nrest")).toEqual({ passages: ["tight"], rest: "rest" });
    expect(L.splitQuotes("> only")).toEqual({ passages: ["only"], rest: "" });
    expect(L.splitQuotes("no quote\n> later")).toBeNull();
    expect(L.splitQuotes("")).toBeNull();
    for (const [p, r] of [["a\nb", "c"], ["x", "line1\n\nline2"], ["<img src=x onerror=alert(1)>", "&amp;"]]) {
      expect(L.splitQuotes(L.withQuote(p, r))).toEqual({ passages: [p], rest: r });
    }
  });
  test("splitQuotes: a long run of > lines (one pass over the lines, no regex backtracking)", () => {
    expect(L.splitQuotes(`${"> x\n".repeat(200_000)}\nend`)!.rest).toBe("end");
  });
  test("(5.0t) withQuotes / splitQuotes: several passages in order, each its own block; round trip", () => {
    expect(L.withQuotes(["one", "two\n\nlines", "  "], "why?")).toBe("> one\n\n> two\n>\n> lines\n\nwhy?");
    expect(L.withQuotes([], "x")).toBe("x");
    expect(L.withQuotes(["a"], "")).toBe("> a");
    expect(L.splitQuotes("> one\n\n> two\n>\n> lines\n\nwhy?")).toEqual({ passages: ["one", "two\n\nlines"], rest: "why?" });
    expect(L.splitQuotes("> a\n\n\n> b")).toEqual({ passages: ["a", "b"], rest: "" });
    expect(L.splitQuotes("no\n> x")).toBeNull();
    for (const [ps, r] of [[["a"], "b"], [["x", "y\nz", "<b>w</b>"], "r1\n\nr2"], [["p"], ""]] as [string[], string][]) expect(L.splitQuotes(L.withQuotes(ps, r))).toEqual({ passages: ps, rest: r });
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
  // (Stage 5.6n, D296) one model for the composer's quotes and PiP's: the list helpers with a key for PiP's items
  test("(5.6n) keyOf: the same rules for PiP's quotes ({sid, title, text}; the same passage of the same session once)", () => {
    const k = L.pipQuoteKey, q = (sid: string, text: string, title = "") => ({ sid, title, text });
    const many = Array.from({ length: 12 }, (_, i) => q("1", `p${i}`));
    expect(L.cleanQuotes([q("1", "a"), q("1", "a", "other title"), q("2", "a"), null, "x", q("1", "")], k)).toEqual([q("1", "a"), q("2", "a")]);
    expect(L.cleanQuotes(many, k)).toEqual(many.slice(0, 10));
    expect(L.addQuote([q("1", "a")], q("2", "a"), k)).toEqual({ list: [q("1", "a"), q("2", "a")], why: "" });
    expect(L.addQuote([q("1", "a")], q("1", "a", "t"), k).why).toBe("same");
    expect(L.addQuote(many.slice(0, 10), q("3", "new"), k).why).toBe("full");
    expect(L.addQuote([], null, k).why).toBe("empty");
    expect(L.quotesAfterSend([q("1", "a"), q("2", "b"), q("3", "c")], [q("1", "a"), q("2", "b")], k)).toEqual([q("3", "c")]);
    expect(L.quotesAfterSend([q("2", "b"), q("1", "a")], [q("1", "a"), q("2", "b")], k)).toEqual([q("2", "b"), q("1", "a")]);
    expect(L.aboutSessions([q("12", "a"), q("12", "b"), q("7", "c")])).toEqual(["12", "12", "7"]);
  });
  test("(5.6n) PiP's quotes in localStorage piayn.pip.quotes (not pruned with the drafts); the old one-quote store moved in front once", () => {
    const st = new MemStorage();
    const q = (sid: string, text: string, title = "") => ({ sid, title, text });
    expect(L.writePipQuotes(st, [q("12", " one "), q("12", "one"), q("7", "two", " a\n b "), { sid: "x", text: "bad" }])).toBe(true);
    expect(JSON.parse(st.getItem("piayn.pip.quotes")!)).toEqual([q("12", "one"), q("7", "two", "a b")]);
    expect(L.readPipQuotes(st)).toEqual([q("12", "one"), q("7", "two", "a b")]);
    for (const bad of ["{", '{"a":1}', "[1,2]"]) { st.setItem("piayn.pip.quotes", bad); expect([bad, L.readPipQuotes(st)]).toEqual([bad, []]); }
    expect(L.readPipQuotes(null)).toEqual([]);
    L.writePipQuotes(st, []);
    expect(st.getItem("piayn.pip.quotes")).toBeNull();
    // a session's drafts pruned: PiP's list stays (its key is not piayn.quotes.<id>)
    L.writePipQuotes(st, [q("12", "kept")]);
    L.writeQuotes(st, "3", ["gone"]);
    L.pruneDrafts(st, []);
    expect([st.getItem("piayn.quotes.3"), L.readPipQuotes(st)]).toEqual([null, [q("12", "kept")]]);
    // the old store (5.0u: sessionStorage piayn.pip.quote, one): in front, once; broken or none: the list as it is
    const old = JSON.stringify({ sid: "5", title: "t", text: "old one" });
    expect(L.pipQuotesMigrate(old, [q("12", "kept")])).toEqual({ list: [q("5", "old one", "t"), q("12", "kept")], moved: true });
    expect(L.pipQuotesMigrate(old, [q("5", "old one", "t")]).list).toEqual([q("5", "old one", "t")]);
    expect(L.pipQuotesMigrate(old, Array.from({ length: 10 }, (_, i) => q("1", `p${i}`))).list.map((x: any) => x.text)).toEqual(["old one", ...Array.from({ length: 9 }, (_, i) => `p${i}`)]);
    for (const raw of [null, "{", JSON.stringify({ sid: "x", text: "y" })]) expect(L.pipQuotesMigrate(raw, [q("12", "kept")])).toEqual({ list: [q("12", "kept")], moved: false });
    expect([L.PIP_QUOTES_KEY, L.PIP_OLD_QUOTE_KEY]).toEqual(["piayn.pip.quotes", "piayn.pip.quote"]);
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
    expect(hooks(app, "composeText").filter((h) => h.fn === "qrCompose").map((h) => h.order)).toEqual([19]); // (others: Stage 6.8k wtPrepSend 13)
    // (Stage 5.0t) the quotes are in what is sent, so in the request id's fingerprint (4.9d, D248): a retry with them is one message
    expect(app).toContain("const full = cx.text;");
    expect(app).toContain('const fp = window.PiaynLib.sendFingerprint(["messages", body.text, body.attachments || [], body.whenBusy]);');
    const comp = fnBody(app, "qrCompose");
    expect(comp).toContain("x.text = withQuotes(sent, x.text);");
    expect(comp).toContain("x.sent.push((sid) => qrSet(sid, quotesAfterSend(qrGet(sid), sent)));");
    // the strips' x and "Remove all" follow the form's data-sending
    expect(app).toContain('new MutationObserver(qrShow).observe($("form"), { attributes: true, attributeFilter: ["data-sending"] });');
    expect(fnBody(app, "qrShow")).toContain("qrStrips(list, { going, "); // (Stage 5.6n: one strip builder, PiP's too)
    expect(fnBody(app, "qrStrips")).toContain("x.disabled = !!o.going;");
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
  // (Stage 5.6n, D296) the strips of both places from one builder; the new hook quoteStrips (PiP's Send to PiP); another
  // tab's change taken; PiP's list: moved in at load, a deleted session's quotes go, the composer's moved over all or none
  test("(5.6n) qrStrips: a strip per quote, \"#12 \u201ctitle\u201d\" over each run of one session's, x off while going; the hook quoteStrips and its handler", () => {
    const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const removed: string[] = [];
    const qrStrips = new Function("el", "icon", "t", `${fnBody(app, "qrStrips")}\n}\nreturn qrStrips;`)(el, (n: string) => el("svg", `i ${n}`), (k: string, p?: any) => (p ? `${k}:${JSON.stringify(p)}` : k));
    const list = [{ sid: "12", text: "a" }, { sid: "12", text: "b" }, { sid: "7", text: "c" }];
    const nodes: FakeEl[] = qrStrips(list, { going: true, text: (q: any) => q.text, from: (q: any) => `#${q.sid}`, remove: (q: any) => removed.push(q.text) });
    expect(nodes.map((n) => [n.className, n.className === "qr-strip" ? n.childNodes[1]!.textContent : n.textContent])).toEqual([["qr-from", "#12"], ["qr-strip", "a"], ["qr-strip", "b"], ["qr-from", "#7"], ["qr-strip", "c"]]);
    const xs = nodes.filter((n) => n.className === "qr-strip").map((n) => n.childNodes[2] as FakeEl);
    expect(xs.map((x) => [x.disabled, x.attrs["aria-label"]])).toEqual([[true, 'quote.removeN:{"n":1}'], [true, 'quote.removeN:{"n":2}'], [true, 'quote.removeN:{"n":3}']]);
    xs[1]!.onclick();
    expect(removed).toEqual(["b"]);
    // the composer's: strings, no heads
    expect(qrStrips(["x", "y"], { going: false, remove: () => {} }).map((n: FakeEl) => n.className)).toEqual(["qr-strip", "qr-strip"]);
    // the hook: emitted by qrShow with the strips' row, the session and its count; PiP's handler at 13
    expect(fnBody(app, "qrShow")).toContain('App.emit("quoteStrips", qrUi.acts, current, list.length);');
    expect(hooks(app, "quoteStrips").map((h) => [h.order, h.fn])).toEqual([[13, "pipStripsOffer"]]);
    const offer = fnBody(app, "pipStripsOffer");
    expect(offer).toContain("pipToPip.hidden = !count || !pipNow.enabled || !sid || sid === pipNow.id;");
    expect(offer).toContain('pipToPip.disabled = $("form").hasAttribute("data-sending");');
    // another tab's change: the session's quotes read again
    expect(fnBody(app, "qrStorage")).toContain('else if (e.key.startsWith("piayn.quotes.")) qrQuotes.delete(e.key.slice("piayn.quotes.".length));');
    expect(app).toContain('addEventListener("storage", qrStorage);');
  });
  test("(5.6n) PiP's side: the old quote moved at load, other tabs, a deleted session's quotes, the composer's moved over all or none", () => {
    const pip = publicSource("app.d/pip.js");
    expect(pip).toContain("\npipQuotesMoveOld();\n");
    expect(fnBody(app, "pipQuotesMoveOld")).toContain('pipPut("session", PIP_OLD_QUOTE_KEY, null);');
    expect(pip).toContain('addEventListener("storage", (e) => { if (e.key === null || e.key === PIP_QUOTES_KEY) { pipQuoteList = null; pipQuoteShow(); } });');
    expect(hooks(app, "sessionForget").find((h) => h.fn === "pipQuotesForget")?.order).toBe(83);
    // the composer's strips moved: all after PiP's, or none (QUOTES_MAX), the strips emptied only when they moved
    const env = { pipQuotes: [] as any[], strips: ["a", "b"], opened: 0, line: "" };
    const h = new Function("env", "window", "t", "$", "coarse", "pipQuoteItem", "pipQuoteKey", `let current = "12", pipNow = { id: "99", enabled: true };
const qrGoing = () => false, qrGet = () => env.strips, qrSet = (sid, l) => { env.strips = l; }, pipQuotes = () => env.pipQuotes, pipQuotesSet = (l) => { env.pipQuotes = l; }, openPip = () => { env.opened++; }, pipSetErr = (fn) => { env.line = fn(); };
${fnBody(app, "pipQuotesFromComposer")}\n}\nreturn pipQuotesFromComposer;`)(env, { PiaynLib: L }, (k: string) => k, () => ({ textContent: "T" }), { matches: false }, L.pipQuoteItem, L.pipQuoteKey);
    h();
    expect([env.pipQuotes, env.strips, env.opened, env.line]).toEqual([[{ sid: "12", title: "T", text: "a" }, { sid: "12", title: "T", text: "b" }], [], 1, ""]);
    env.pipQuotes = Array.from({ length: 9 }, (_, i) => ({ sid: "1", title: "", text: `p${i}` }));
    env.strips = ["x", "y"];
    h();
    expect([env.pipQuotes.length, env.strips, env.opened, env.line]).toEqual([9, ["x", "y"], 2, "quote.full"]);
  });
});
