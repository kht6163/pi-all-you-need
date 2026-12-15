// (Stage 12.4p, D639) An attachment as a token in the text ("[Image#1]", "[File#2]"; web/core/att-tokens.ts) — the
// composer's chips row (ul#attachments, AttChips) is gone:
//   TokenMirror: a layer behind textarea#text with its font, padding and wrapping, the text transparent and each token
//     of the draft's files a span (its look: done, reading / uploading with its progress, error). The textarea stays
//     uncontrolled and on top (an IME's composition, the undo, the @ and / popups are untouched); a pointer over the box
//     is matched against the spans' rects: a mouse hovering a token, a touch tapping one, opens its card.
//   AttCard: the card (an image's preview or a file's icon, its name, its state or size and kind; the draft's: Retry a
//     failed upload, Remove — the token leaves the text too) in a popover over the token (a portal: the form's glass
//     would be a fixed element's containing block).
//   TokenText: a sent message's text with its tokens drawn the same way, each opening its file's card
//     (web/features/transcript items.tsx; a message without tokens is drawn as before).
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { attMeta, pageAttachmentsOf } from "../../core/attachments.ts";
import { TOKEN_RE } from "../../core/att-tokens.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import type { AttView } from "../../core/stores.ts";
import { Icon } from "../../ui/controls.tsx";
import { formatBytes, uploadUrl } from "../../lib/core-errors.ts";

/** What a card shows of a file: the draft's (AttView) or a sent message's (state item.attachments). */
export type CardAtt = { token?: string; display?: string; name?: string; image?: boolean; size?: number; status?: AttView["status"]; owner?: string; key?: number; retry?: boolean; code?: string; detail?: string; progress?: number };
/** How a card was opened: a mouse over its token, a tap on it, the box's caret on it (Stage 12.4x). */
type By = "hover" | "tap" | "caret";
type Open = { token: string; rect: DOMRect; by: By };

/** `text` split at the tokens `known` has: plain strings and {token} parts, in order. */
function splitTokens(text: string, known: (token: string) => boolean): (string | { token: string })[] {
  const out: (string | { token: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    if (!known(m[0])) continue;
    if (m.index! > at) out.push(text.slice(at, m.index));
    out.push({ token: m[0] });
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const kindOf = (a: CardAtt) => { const d = a.display || a.name || "", i = d.lastIndexOf("."); return i > 0 && i > d.length - 9 ? d.slice(i + 1).toUpperCase() : ""; };

/** A card's line under the name: its size and kind, or its state. */
const metaOf = (a: CardAtt, t: (k: string, p?: Record<string, unknown>) => string) => {
  const status = a.status ?? "done";
  return status === "done" ? [formatBytes(a.size), kindOf(a)].filter(Boolean).join(" · ") : attMeta({ status, code: a.code, detail: a.detail, progress: a.progress ?? 0, size: a.size ?? 0 }, t);
};

/** A file's card: preview / icon, name, its line; the draft's actions (none while it goes with a message). */
export function AttCard({ a, sid, draft, going }: { a: CardAtt; sid: string | null; draft?: boolean; going?: boolean }): ReactNode {
  const t = useT();
  const status = a.status ?? "done";
  const url = status === "done" && a.image && a.name ? uploadUrl(sid, a.name, a.owner) as string | undefined : undefined;
  const meta = metaOf(a, t);
  return (
    <div className="att-card" data-status={status}>
      {url ? <img className="att-preview" src={url} alt="" /> : null}
      <div className="att-card-row">
        {url ? null : <span className="att-thumb"><Icon name={status === "error" ? "alert" : status === "done" ? (a.image ? "image" : "file") : "loader"} /></span>}
        <div className="att-text"><span className="att-name">{a.token ? <b className="att-card-tok">{a.token}</b> : null}{a.display || a.name}</span><span className="att-meta">{meta}</span></div>
        {draft && !going && a.retry && a.key !== undefined ? <button type="button" className="icon-btn" title={t("att.retry")} aria-label={t("att.retryLabel", { name: a.display })} onClick={() => pageAttachmentsOf()?.retry(a.key!)}><Icon name="rotate-ccw" /></button> : null}
        {draft && !going && a.key !== undefined ? <button type="button" className="icon-btn att-card-remove" title={t("att.remove")} aria-label={t("att.removeLabel", { name: a.display })} onClick={() => pageAttachmentsOf()?.remove(a.key!)}><Icon name="x" /></button> : null}
      </div>
    </div>
  );
}

/**
 * The card over a token's rect, kept on the screen: above it (its bottom edge fixed, so an image that loads later grows
 * it upward, never over the text) unless the token is in the screen's top half, then below it.
 */
function Pop({ rect, children, onEnter, onLeave, popRef, onKeyDown, onBlur }: { rect: DOMRect; children: ReactNode; onEnter: () => void; onLeave: () => void; popRef: RefObject<HTMLDivElement | null>; onKeyDown?: (e: ReactKeyboardEvent) => void; onBlur?: (e: ReactFocusEvent) => void }): ReactNode {
  useLayoutEffect(() => {
    const el = popRef.current;
    if (!el) return;
    const w = el.offsetWidth, d = document.documentElement, up = rect.top > d.clientHeight / 2;
    el.style.left = `${Math.max(8, Math.min(rect.left, d.clientWidth - w - 8))}px`;
    el.style.top = up ? "" : `${rect.bottom + 6}px`;
    el.style.bottom = up ? `${d.clientHeight - rect.top + 6}px` : "";
  });
  return createPortal(<div ref={popRef} className="att-pop" role="tooltip" onPointerEnter={onEnter} onPointerLeave={onLeave} onKeyDown={onKeyDown} onBlur={onBlur}>{children}</div>, document.body);
}

/**
 * A token's card opened by a mouse over it (closed a moment after it leaves both), a tap (closed by a tap elsewhere) or
 * (Stage 12.4x, D641) the box's caret on the token (closed when the caret leaves it: TokenMirror).
 */
function useTokenPop() {
  const [open, setOpen] = useState<Open | null>(null);
  const timer = useRef(0), popRef = useRef<HTMLDivElement>(null);
  const stay = () => clearTimeout(timer.current);
  const leave = () => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen((o) => (o && o.by !== "hover" ? o : null)), 180); };
  // (a mouse over the token the caret or a tap opened keeps that one)
  const show = (token: string, rect: DOMRect, by: By) => { stay(); setOpen((o) => (o && o.token === token && by === "hover" && o.by !== "hover" ? o : { token, rect, by })); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const pinned = open?.by === "tap";
  useEffect(() => {
    if (!pinned) return;
    const down = (e: PointerEvent) => { if (!popRef.current?.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    // (after this tap's own events)
    const id = window.setTimeout(() => { document.addEventListener("pointerdown", down, true); document.addEventListener("keydown", key); });
    return () => { clearTimeout(id); document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", key); };
  }, [pinned, open?.token]);
  return { open, setOpen, show, leave, stay, popRef };
}

/** The token span whose rects hold the point, in `root`. */
function tokenAt(root: HTMLElement | null, x: number, y: number): { token: string; rect: DOMRect } | null {
  for (const s of root ? root.querySelectorAll<HTMLElement>("[data-tok]") : []) {
    for (const r of s.getClientRects()) if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { token: s.dataset.tok!, rect: r };
  }
  return null;
}

/** What the mirror copies of the box's computed style (what places the words). */
const COPY = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "fontVariant", "fontFeatureSettings", "lineHeight", "letterSpacing", "wordSpacing", "textIndent", "textTransform", "tabSize",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "whiteSpace", "overflowWrap", "wordBreak", "direction"] as const;

/** The layer behind the composer's box that draws its tokens (none while the text holds none of the draft's). */
export function TokenMirror({ box }: { box: RefObject<HTMLTextAreaElement | null> }): ReactNode {
  const value = useStore(stores().composer, (s) => s.value);
  const atts = useStore(stores().composer, (s) => s.atts);
  const sid = useStore(stores().session, (s) => s.sid);
  const hold = useStore(stores().composer, (s) => s.hold);
  const byTok = new Map(atts.filter((a) => a.token).map((a) => [a.token!, a]));
  const parts = byTok.size ? splitTokens(value, (t) => byTok.has(t)) : [];
  const shown = parts.some((p) => typeof p !== "string");
  const ref = useRef<HTMLDivElement>(null);
  const pop = useTokenPop();
  const t = useT();
  // its place and the box's type: copied at each change (a resize, the font setting, the box growing)
  useLayoutEffect(() => {
    const m = ref.current, el = box.current;
    if (!m || !el) return;
    const place = () => {
      const cs = getComputedStyle(el);
      for (const k of COPY) (m.style as unknown as Record<string, string>)[k] = cs[k];
      if (cs.whiteSpace === "normal") m.style.whiteSpace = "pre-wrap"; // (a textarea wraps as pre-wrap)
      m.style.left = `${el.offsetLeft + el.clientLeft}px`; m.style.top = `${el.offsetTop + el.clientTop}px`;
      m.style.width = `${el.clientWidth}px`; m.style.height = `${el.clientHeight}px`;
      m.scrollTop = el.scrollTop;
    };
    place();
    const scroll = () => { m.scrollTop = el.scrollTop; };
    el.addEventListener("scroll", scroll, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", scroll); ro?.disconnect(); };
  }, [shown, value, box]);
  // the pointer over the box: a mouse hovers, a touch / pen taps (an effect after the commit: the box after this part
  // has its ref then)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const hit = tokenAt(ref.current, e.clientX, e.clientY);
      if (hit) pop.show(hit.token, hit.rect, "hover"); else pop.leave();
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      const hit = tokenAt(ref.current, e.clientX, e.clientY);
      if (hit) pop.show(hit.token, hit.rect, "tap"); else pop.setOpen(null);
    };
    const out = () => pop.leave();
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointerleave", out);
    return () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointerleave", out); };
  }, [box]);
  // (Stage 12.4x, D641) the box's caret on a token (in it or at either end, no selection) opens its card where a mouse
  // would, the focus staying in the box: not while typing (from an input until a caret key, a click or a tap), while
  // an IME composes, or with a selection; the caret off it closes it. With its card shown Tab goes to its first button
  // (Shift+Tab or Esc there: back to the box at the same caret) and Esc in the box closes only the card (taken before
  // Esc twice: web/core/composer.ts escKey skips a handled Esc). A screen reader hears the card (.att-live).
  const known = useRef(byTok), openRef = useRef(pop.open);
  known.current = byTok; openRef.current = pop.open;
  const caret = useRef({ typing: false, composing: false, dismissed: "", at: 0 });
  const closeCaret = () => pop.setOpen((o) => (o?.by === "caret" ? null : o));
  const backToBox = () => { const el = box.current; if (!el) return; el.focus(); el.setSelectionRange(caret.current.at, caret.current.at); };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const s = caret.current, doc = el.ownerDocument;
    const atCaret = () => {
      if (doc.activeElement !== el || el.selectionStart !== el.selectionEnd) return null;
      const at = el.selectionStart;
      let i = 0;
      for (const m of el.value.matchAll(TOKEN_RE)) {
        if (!known.current.has(m[0])) continue;
        if (m.index! <= at && at <= m.index! + m[0].length) return { token: m[0], i };
        i++;
      }
      return null;
    };
    const check = () => {
      if (pop.popRef.current?.contains(doc.activeElement)) return; // (its card has the focus)
      const hit = s.typing || s.composing ? null : atCaret();
      if (!hit) { s.dismissed = ""; closeCaret(); return; }
      if (hit.token === s.dismissed) return;
      const span = ref.current?.querySelectorAll<HTMLElement>("[data-tok]")[hit.i];
      if (!span) return;
      s.at = el.selectionStart;
      pop.show(hit.token, span.getClientRects()[0] ?? span.getBoundingClientRect(), "caret");
    };
    const input = () => { s.typing = true; check(); };
    const point = () => { s.typing = false; };
    const compStart = () => { s.composing = true; check(); };
    const compEnd = () => { s.composing = false; s.typing = true; };
    const key = (e: KeyboardEvent) => {
      if (/^(Arrow|Home$|End$|Page)/.test(e.key)) s.typing = false;
      const o = openRef.current;
      if (o?.by !== "caret" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "Escape") { e.preventDefault(); s.dismissed = o.token; closeCaret(); }
      else if (e.key === "Tab" && !e.shiftKey) {
        const b = pop.popRef.current?.querySelector<HTMLButtonElement>("button");
        if (b) { e.preventDefault(); s.at = el.selectionStart; b.focus(); }
      }
    };
    const blur = (e: FocusEvent) => { if (!pop.popRef.current?.contains(e.relatedTarget as Node | null)) closeCaret(); };
    doc.addEventListener("selectionchange", check);
    const on: [string, EventListener][] = [["keyup", check], ["click", check], ["input", input], ["keydown", key as EventListener], ["pointerdown", point],
      ["compositionstart", compStart], ["compositionend", compEnd], ["blur", blur as EventListener]];
    for (const [n, f] of on) el.addEventListener(n, f);
    return () => { doc.removeEventListener("selectionchange", check); for (const [n, f] of on) el.removeEventListener(n, f); };
  }, [box]);
  /** Keys in a caret's card: Esc (closed) or Shift+Tab from its first button, Tab from its last: back to the box. */
  const popKey = (e: ReactKeyboardEvent) => {
    const bs = [...(pop.popRef.current?.querySelectorAll("button") ?? [])], at = bs.indexOf(e.target as HTMLButtonElement);
    const esc = e.key === "Escape";
    if (!esc && !(e.key === "Tab" && (e.shiftKey ? at === 0 : at === bs.length - 1))) return;
    e.preventDefault();
    if (esc) { caret.current.dismissed = pop.open?.token ?? ""; closeCaret(); }
    backToBox();
  };
  const popBlur = (e: ReactFocusEvent) => { const to = e.relatedTarget as Node | null; if (to !== box.current && !pop.popRef.current?.contains(to)) closeCaret(); };
  const a = pop.open ? byTok.get(pop.open.token) : undefined;
  const going = !!a && !!hold && hold.sid === sid && hold.going.has(a.key);
  const said = pop.open?.by === "caret" && a ? t("att.caretCard", { token: a.token, name: a.display, meta: metaOf(a, t) }) : "";
  return (
    <>
      {shown ? (
        <div ref={ref} className="att-mirror" aria-hidden="true">
          {parts.map((p, i) => {
            if (typeof p === "string") return p;
            const v = byTok.get(p.token)!;
            return <span key={i} className="att-tok" data-tok={p.token} data-status={v.status} ref={(n) => { n?.style.setProperty("--p", `${Math.round((v.status === "uploading" ? v.progress : v.status === "reading" ? 0 : 1) * 100)}%`); }}>{p.token}</span>;
          })}
          {value.endsWith("\n") ? "\u200b" : null}
        </div>
      ) : null}
      {pop.open && a ? <Pop rect={pop.open.rect} popRef={pop.popRef} onEnter={pop.stay} onLeave={pop.leave} {...(pop.open.by === "caret" ? { onKeyDown: popKey, onBlur: popBlur } : {})}><AttCard a={a} sid={a.sid} draft going={going} /></Pop> : null}
      <p className="att-live" role="status" aria-live="polite">{said}</p>
    </>
  );
}

/** A sent message's text with its files' tokens drawn as tokens (each opening its card); the rest as it is. */
export function TokenText({ text, atts, sid }: { text: string; atts: CardAtt[]; sid: string | null }): ReactNode {
  const byTok = new Map(atts.filter((a) => a && typeof a.token === "string").map((a) => [a.token!, a]));
  const pop = useTokenPop();
  if (!byTok.size) return text;
  const a = pop.open ? byTok.get(pop.open.token) : undefined;
  return <>
    {splitTokens(text, (t) => byTok.has(t)).map((p, i) => (typeof p === "string" ? p : (
      <span key={i} className="att-tok" data-tok={p.token} data-status="done"
        onPointerEnter={(e) => { if (e.pointerType === "mouse") pop.show(p.token, e.currentTarget.getBoundingClientRect(), "hover"); }}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") pop.leave(); }}
        onClick={(e) => { e.stopPropagation(); pop.show(p.token, e.currentTarget.getBoundingClientRect(), "tap"); }}>{p.token}</span>
    )))}
    {pop.open && a ? <Pop rect={pop.open.rect} popRef={pop.popRef} onEnter={pop.stay} onLeave={pop.leave}><AttCard a={a} sid={sid} /></Pop> : null}
  </>;
}
