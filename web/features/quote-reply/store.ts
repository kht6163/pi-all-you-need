// Quote reply's state and rules (Stage 8.6j; was app.d/quote-reply.js, Stage 4.1h, D196; 5.0t, D270; 5.6n, D296):
// each session's waiting passages (this tab's copy, read from localStorage piayn.quotes.<id> the first time; another
// tab's change read again), the passage the Reply pill offers, and what the composer's hooks make of them. React-free:
// ./QuoteBox.tsx and PiP's panel draw from `qr`.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { legacy, pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { pageStores } from "../../core/stores.ts";

type Lib = {
  withQuotes: (list: string[], text: string) => string; splitQuotes: (text: string) => { passages: string[]; rest: string } | null;
  quoteBlocks: (text: string) => boolean; quoteCut: (s: string) => string; readQuotes: (st: Storage | null, sid: string) => string[];
  writeQuotes: (st: Storage | null, sid: string, list: string[]) => void; addQuote: (list: string[], p: string) => { list: string[]; why?: string };
  quotesAfterSend: (now: string[], sent: string[]) => string[]; cleanQuotes: (list: string[]) => string[]; QUOTES_MAX: number;
};
const lib = () => pageLib() as Lib;
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };

/** `rev`: one more per change of a session's quotes; `sel`: the passage Reply offers ("" none); `going`: a message is on its way (#form[data-sending]). */
export const qr = createStore<{ rev: number; sel: string; going: boolean }>(() => ({ rev: 0, sel: "", going: false }));
const quotes = new Map<string, string[]>();

/** A store write drawn before it returns, unless called while React renders. */
function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}
const bump = () => now(() => qr.setState((s) => ({ rev: s.rev + 1 })));
export const current = (): string | null => pageStores().session.getState().sid;

/** Session `sid`'s waiting passages. */
export function qrGet(sid: string): string[] {
  if (!quotes.has(sid)) quotes.set(sid, lib().readQuotes(storage(), sid));
  return quotes.get(sid)!;
}
/** Session `sid`'s waiting passages are now `list` (kept in this tab and in localStorage). */
export function qrSet(sid: string, list: string[]): void {
  const c = lib().cleanQuotes(list);
  quotes.set(sid, c);
  lib().writeQuotes(storage(), sid, c);
  bump();
}
/** A message is on its way from the composer (app.js syncComposer's #form[data-sending]): its quotes stay as they are. */
export const qrGoing = (): boolean => !!document.getElementById("form")?.hasAttribute("data-sending");
/** A session forgotten: its quotes go (here and in localStorage). */
export function qrForget(id: string): void {
  quotes.delete(id);
  lib().writeQuotes(storage(), id, []);
  bump();
}
/** (Stage 5.6n) Another tab changed a session's quotes (or cleared the storage): read again. */
export function qrStorage(e: StorageEvent): void {
  if (e.storageArea && e.storageArea !== storage()) return;
  if (e.key === null) quotes.clear();
  else if (e.key.startsWith("piayn.quotes.")) quotes.delete(e.key.slice("piayn.quotes.".length));
  else return;
  bump();
}

const composerBox = () => document.getElementById("text") as HTMLTextAreaElement | null;
const coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
/** A strip's x: that passage goes (not while a message is on its way). */
export function qrRemove(q: string): void {
  const sid = current();
  if (!sid || qrGoing()) return;
  qrSet(sid, qrGet(sid).filter((p) => p !== q));
  composerBox()?.focus();
}
/** Remove all. */
export function qrClear(): void {
  const sid = current();
  if (sid && !qrGoing()) qrSet(sid, []);
  composerBox()?.focus();
}

/**
 * The passage selected now, when it lies inside one answer of the open session's log, else "". A triple-click can end
 * the range at the start of the next block: that end does not count (pi-pocket's fix).
 */
export function qrSelected(): string {
  const sel = getSelection();
  const box = composerBox();
  if (!current() || !sel || sel.isCollapsed || sel.rangeCount === 0 || (box && box.disabled)) return "";
  const range = sel.getRangeAt(0), log = document.getElementById("log");
  const within = (node: Node | null) => { const e = node && (node.nodeType === 1 ? node as Element : node.parentElement); const a = e && e.closest(".msg-assistant"); return a && log && log.contains(a) ? a : null; };
  const end = range.endOffset === 0 && range.endContainer !== range.startContainer ? range.commonAncestorContainer : range.endContainer;
  const from = within(range.startContainer), to = within(end) || (within(range.commonAncestorContainer) ? from : null);
  if (!from || from !== to) return "";
  return sel.toString().trim();
}
let lookTimer: ReturnType<typeof setTimeout> | 0 = 0;
/** The pill follows the selection once it holds still (a dragged handle changes it all the time). */
export function qrLook(): void {
  if (lookTimer) clearTimeout(lookTimer);
  lookTimer = setTimeout(() => { lookTimer = 0; const s = qrSelected(); if (s !== qr.getState().sel) now(() => qr.setState({ sel: s })); }, 160);
}
/** The selection taken (Reply, or another offer: Ask PiP): the pills go, the selection is let go. */
export function qrLetGo(): void {
  if (qr.getState().sel) now(() => qr.setState({ sel: "" }));
  getSelection()?.removeAllRanges();
}
/** Reply: the selected passage into a new strip after the others (the same one again: nothing; QUOTES_MAX there: a notice); the box gets the focus (not on a phone: the keyboard would cover the strip just made). */
export function qrTake(): void {
  const sid = current(), sel = qr.getState().sel;
  if (!sid || !sel) return;
  const r = lib().addQuote(qrGet(sid), sel);
  if (r.why === "full") (legacy().notice as ((m: () => string, k?: string) => void) | undefined)?.(() => t("quote.full", { n: lib().QUOTES_MAX }), "info");
  else if (!r.why) qrSet(sid, r.list);
  qrLetGo();
  if (!coarse()) composerBox()?.focus();
}

type Compose = { phase: "send" | "put"; sid: string; text: string; sent: ((sid: string) => void)[] };
/**
 * The composer's words on their way (hook composeText 19): the passages first, in order ("send"; once the server took
 * them they leave the strips, only those still first); a message that comes back with some gives them back in front of
 * those waiting ("put"; more than QUOTES_MAX together: the message comes back whole, its quote lines in the box).
 */
export function qrCompose(x: Compose): void {
  if (!x || !x.sid) return;
  if (x.phase === "send") {
    const sent = [...qrGet(x.sid)];
    if (!sent.length) return;
    x.text = lib().withQuotes(sent, x.text);
    x.sent.push((sid) => qrSet(sid, lib().quotesAfterSend(qrGet(sid), sent)));
  } else if (x.phase === "put") {
    const parts = lib().splitQuotes(x.text);
    if (!parts) return;
    const all = [...parts.passages.map(lib().quoteCut), ...qrGet(x.sid)].filter(Boolean), list = all.filter((p, i) => all.indexOf(p) === i);
    if (!list.length || list.length > lib().QUOTES_MAX) return;
    qrSet(x.sid, list);
    x.text = parts.rest;
  }
}
/** A command with a quote waiting (hook submit 49, before the shell's 60): not run, not sent; the quote and the text stay. */
export function qrSubmit({ value, full }: { value: string; full?: string }): boolean {
  const sid = current();
  if (!sid || !qrGet(sid).length || !lib().quoteBlocks(full ?? value)) return false;
  (legacy().notice as ((m: () => string, k?: string) => void) | undefined)?.(() => t("quote.noCommand"), "info");
  return true;
}
/** A user message that starts with quote lines (hook userCard 19): each passage a quote block over the words (text only). */
export function qrUserCard(n: Element, item: { text?: unknown }): void {
  const b = n.querySelector(":scope > .bubble");
  const parts = b && typeof item.text === "string" ? lib().splitQuotes(item.text) : null;
  if (!b || !parts) return;
  const div = (cls: string, text: string) => { const d = document.createElement("div"); d.className = cls; d.textContent = text; return d; };
  b.replaceChildren(...parts.passages.map((p) => div("qr-quote", p)));
  if (parts.rest) b.append(div("qr-rest", parts.rest));
}

/** Test only: this module's state from the start. */
export function resetQuotes(): void {
  quotes.clear();
  if (lookTimer) clearTimeout(lookTimer);
  lookTimer = 0;
  qr.setState({ rev: 0, sel: "", going: false });
}
