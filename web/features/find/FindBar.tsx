// The find bar (Stage 8.6i; was index.html's #find children and app.d/find.js, Stage 2.5i): drawn into #find (kept in
// index.html: a .main child between the top bar and the log, a .view-chat part, role=search), whose `hidden` it sets.
// The box is uncontrolled (an IME composition is never written over); Esc in the bar closes it and is consumed (no
// Esc-Esc stop, not the drawer's), Enter goes to the next older match and Shift+Enter to the newer one, neither while
// composing. While open it is a back-stack layer ("find"). The snippet is the server's (masked), text only, its hit in
// a <mark>.
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { pageLib } from "../../core/globals.ts";
import { useLayer } from "../../core/layers.ts";
import { useStore } from "../../core/store.ts";
import { useT } from "../../core/i18n.ts";
import { closeFind, findMove, queuePaint, typed } from "./logic.ts";
import { find, view } from "./store.ts";
import { iconHref } from "../../core/icons.ts";

const lib = () => pageLib() as { findWho: (m: unknown) => string; findCount: (s: unknown) => string };
const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

/** The chosen match's snippet, or the error (drawn again with the bar: `find` changes in place). */
function Snip(): ReactNode {
  const m = find.matches[find.i];
  if (find.error) return <div id="find-snip" className="find-snip find-error">{find.error}</div>;
  if (!m) return <div id="find-snip" className="find-snip" hidden />;
  const s = String(m.snippet || ""), a = Math.max(0, Number(m.from) || 0), b = a + Math.max(0, Number(m.len) || 0);
  return <div id="find-snip" className="find-snip" title={s}><span className="find-who">{lib().findWho(m)}</span>{s.slice(0, a)}<mark>{s.slice(a, b)}</mark>{s.slice(b)}</div>;
}

export function FindBar({ host }: { host: HTMLElement }): ReactNode {
  const t = useT();
  const v = useStore(view, (s) => s);
  const q = useRef<HTMLInputElement>(null);
  const focused = useRef(0);
  useLayer(v.open, "find", () => closeFind(false));
  useLayoutEffect(() => {
    host.hidden = !v.open;
    if (v.open && focused.current !== v.opened) {
      focused.current = v.opened;
      q.current?.focus();
      q.current?.select();
    }
  }, [v.open, v.opened, host]);
  useLayoutEffect(() => { if (v.open) queuePaint(); }, [v.rev, v.open]);
  const n = find.matches.length;
  const count = v.notShown ? t("find.notShown") : find.error ? "" : lib().findCount(find);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    // consumed: never also an Esc-Esc stop press, nor the drawer's Esc
    if (e.key === "Escape" && !composing(e)) { e.preventDefault(); e.stopPropagation(); closeFind(true); return; }
    if (e.key === "Enter" && e.target === q.current && !composing(e)) { e.preventDefault(); void findMove(e.shiftKey ? -1 : 1); }
  };
  return (
    <>
      <div className="find-row" onKeyDown={key}>
        <svg className="i" aria-hidden="true"><use href={iconHref("search")} /></svg>
        <input id="find-q" ref={q} className="find-q" type="search" enterKeyHint="search" maxLength={200} autoComplete="off" spellCheck={false} aria-label={t("find.label")} placeholder={t("find.placeholder")} onInput={typed} />
        <span id="find-count" className="find-count" role="status" aria-live="polite" title={find.total > n ? t("find.newest", { count: n }) : ""}>{count}</span>
        <button id="find-prev" className="icon-btn" type="button" aria-label={t("find.prev")} title={t("find.prev")} disabled={n === 0} onClick={() => { void findMove(1); }}><svg className="i"><use href={iconHref("arrow-up")} /></svg></button>
        <button id="find-next" className="icon-btn" type="button" aria-label={t("find.next")} title={t("find.next")} disabled={n === 0} onClick={() => { void findMove(-1); }}><svg className="i"><use href={iconHref("arrow-down")} /></svg></button>
        <button id="find-close" className="icon-btn" type="button" aria-label={t("find.close")} title={t("find.close")} onClick={() => closeFind(true)}><svg className="i"><use href={iconHref("x")} /></svg></button>
      </div>
      <Snip />
    </>
  );
}
