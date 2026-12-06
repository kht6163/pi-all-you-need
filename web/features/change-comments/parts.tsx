// (Stage 9.9g, D479-D480; mockup d4) The line comments' parts in the Changes tab (the lazy chunk; ./index.ts registers
// them): RowCount (a file row's tail: its unsent comments), SendBar (the band: "Send n comments", primary while any is
// unsent — want 30), DiffNotes (one file's diff: its number cells take a comment — a click, or the focus moved with
// ↑/↓ and c / Enter; a box under the line; each comment under the line it stands on now, "Me · Edit · Delete"; after
// the diff the comments its lines no longer hold and the sent ones, folded). The words are React text nodes only
// (textContent: never Markdown, never HTML).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useLocale, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { anchorComment, sentQuote, type Anchor, type CommentItem, type DiffLine } from "../../lib/change-comments.ts";
import { useFootPrimary, type DiffProps, type FootProps, type RowProps } from "../changes/slots.ts";
import { addComment, anchors, clearSent, comments, deleteComment, editBox, editComment, ensureComments, openBox, sendComments, tooLong, unsentOf, type Spot } from "./store.ts";

function useComments(sid: string) {
  const s = useStore(comments, (x) => x);
  useEffect(() => { ensureComments(sid); }, [sid]);
  return s.sid === sid ? s : { ...s, items: [] as CommentItem[] };
}

export function RowCount({ row, sid }: RowProps) {
  const t = useT();
  const s = useComments(sid);
  const n = s.items.filter((c) => c.path === row.path && !c.sent).length;
  return n ? <span className="cc-count">{t("comments.count", { count: n })}</span> : null;
}

export function SendBar({ sid, data, file }: FootProps) {
  const t = useT();
  const s = useComments(sid);
  const unsent = unsentOf(s.items), n = unsent.length;
  const primary = useFootPrimary("comments", n > 0 ? 30 : 0);
  const long = useMemo(() => n > 0 && tooLong(s.items), [s.items, n]); // eslint-disable-line react-hooks/exhaustive-deps
  const paths = new Set((data?.files ?? []).map((f) => f.path));
  const away = data && !file ? unsent.filter((c) => !paths.has(c.path)).length : 0;
  const note = s.msg ? <span className={`pf-text cc-msg${s.msg.ok ? " ok" : ""}`} role="status">{s.msg.text()}</span> : away ? <span className="pf-text cc-away">{t("comments.noChange", { count: away })}</span> : null;
  return (
    <>
      {note}
      {n > 0 ? (
        <button id="cc-send" type="button" className={primary ? "btn btn-primary" : "btn"} disabled={s.sending || long} onClick={() => { void sendComments(sid); }}>
          {long ? t("comments.tooLong") : s.sending ? t("comments.sending") : t("comments.send", { count: n })}
        </button>
      ) : null}
    </>
  );
}

/** A box for a comment's words (a new one, or one edited): Ctrl/⌘+Enter keeps, Esc leaves (not #aside). */
function Box({ label, start, go, done, keep }: { label: string; start: string; go: string; done: () => void; keep: (text: string) => Promise<boolean> }) {
  const t = useT();
  const [text, setText] = useState(start);
  const busy = useStore(comments, (s) => s.busy);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    if (await keep(text)) done();
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); }
    else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); }
  };
  return (
    <form className="cc-box" onSubmit={(e) => { void submit(e); }}>
      <textarea className="cc-input" aria-label={label} value={text} rows={3} autoFocus onChange={(e) => setText(e.target.value)} onKeyDown={key} />
      <div className="cc-box-acts">
        <button type="button" className="btn btn-sm" onClick={done}>{t("comments.cancel")}</button>
        <button type="submit" className="btn btn-sm btn-outline cc-go" disabled={busy || !text.trim()}>{go}</button>
      </div>
    </form>
  );
}

function Note({ c, sid, anchor, quote }: { c: CommentItem; sid: string; anchor?: Anchor; quote?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const editing = useStore(comments, (s) => s.editing === c.id);
  if (editing) return <Box label={t("comments.box", { line: c.line })} start={c.text} go={t("comments.save")} done={() => editBox(null)} keep={(text) => editComment(sid, c.id, text)} />;
  const time = c.sent ? new Date(c.sent.at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <div className={`cc-note${c.sent ? " sent" : ""}`} data-cid={c.id}>
      <div className="cc-who">
        <span>{t("comments.me")}</span>
        {anchor?.at === "moved" ? <span className="cc-moved">{t("comments.moved", { line: c.line })}</span> : null}
        {c.sent ? <span className="cc-sentat">{t("comments.sentAt", { time })}</span> : null}
        <span className="cc-acts">
          {!c.sent ? <button type="button" className="cc-act cc-edit" onClick={() => editBox(c.id)}>{t("comments.edit")}</button> : null}
          <button type="button" className="cc-act cc-del" onClick={() => { void deleteComment(sid, c.id); }}>{t("comments.delete")}</button>
        </span>
      </div>
      {quote ? <code className="cc-quote">{`${c.path}${anchor?.at === "stale" ? "" : `:${c.line}`}  ${c.quote}`}</code> : null}
      <div className="cc-words">{c.text}</div>
    </div>
  );
}

type Row = { el: HTMLElement; side: "new" | "old"; line: number; cell: HTMLElement | null; words: string };
const num = (v?: string) => (v === undefined || v === "" ? undefined : Number(v));
const keyOf = (side: string, line: number) => `${side}:${line}`;

export function DiffNotes({ sid, path, root, drawn }: DiffProps) {
  const t = useT();
  const s = useComments(sid);
  const [view, setView] = useState<{ rows: Row[]; lines: DiffLine[] } | null>(null);
  const [hosts, setHosts] = useState<Map<string, HTMLElement>>(new Map());
  const pathRef = useRef(path);
  pathRef.current = path;
  // the drawn lines: their side, number and words; their number cells take a comment
  useLayoutEffect(() => {
    if (!root) { setView(null); return; }
    const rows: Row[] = [], lines: DiffLine[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(".ln[data-side]")) {
      const side = el.dataset.side === "old" ? "old" : "new";
      const o = num(el.dataset.lnOld), n = num(el.dataset.lnNew);
      const line = side === "old" ? o : n;
      const words = el.lastElementChild?.textContent ?? "";
      lines.push({ t: el.classList.contains("del") ? "del" : el.classList.contains("add") ? "add" : "ctx", o, n, s: words });
      if (line === undefined) continue;
      const cells = el.querySelectorAll<HTMLElement>(":scope > .no");
      const cell = cells[side === "old" ? 0 : 1] ?? null;
      if (cell) { cell.removeAttribute("aria-hidden"); cell.setAttribute("role", "button"); cell.setAttribute("aria-label", t("comments.line", { line })); cell.title = t("comments.line", { line }); cell.classList.add("cc-cell"); }
      rows.push({ el, side, line, cell, words });
    }
    if (rows[0]?.cell) rows[0].cell.tabIndex = 0;
    const at = (n: Element | null) => rows.findIndex((r) => r.cell === n);
    const open = (r: Row) => openBox({ path: pathRef.current, side: r.side, line: r.line, quote: sentQuote(r.words) });
    const click = (e: MouseEvent) => { const i = at((e.target as Element).closest(".no")); if (i >= 0) { rows[i]!.cell!.focus(); open(rows[i]!); } };
    const key = (e: globalThis.KeyboardEvent) => {
      const i = at(e.target as Element);
      if (i < 0) return;
      const go = (j: number) => { const r = rows[j]; if (!r?.cell) return; for (const x of rows) if (x.cell) x.cell.tabIndex = -1; r.cell.tabIndex = 0; r.cell.focus(); };
      if (e.key === "ArrowDown") { e.preventDefault(); go(Math.min(rows.length - 1, i + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); go(Math.max(0, i - 1)); }
      else if (e.key === "c" || e.key === "Enter" || e.key === " ") { e.preventDefault(); open(rows[i]!); }
    };
    root.addEventListener("click", click);
    root.addEventListener("keydown", key);
    setView({ rows, lines });
    return () => { root.removeEventListener("click", click); root.removeEventListener("keydown", key); };
  }, [root, drawn]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = s.items.filter((c) => c.path === path);
  const where = useMemo(() => {
    const m = new Map<number, Anchor>();
    if (view) for (const c of s.items) if (c.path === path) m.set(c.id, anchorComment(c, view.lines));
    return m;
  }, [view, s.items, path]);
  useEffect(() => { for (const [id, a] of where) anchors.set(id, a); }, [where]);
  // the lines that hold something: a comment that stands there (unsent), the new comment's box
  const at = s.at && s.at.path === path ? s.at : null;
  const byLine = new Map<string, CommentItem[]>();
  for (const c of mine) {
    const a = where.get(c.id);
    if (c.sent || !a || a.at === "stale") continue;
    const k = keyOf(c.side, a.line);
    byLine.set(k, [...(byLine.get(k) ?? []), c]);
  }
  const keys = [...new Set([...byLine.keys(), ...(at ? [keyOf(at.side, at.line)] : [])])].sort().join(",");
  useLayoutEffect(() => {
    if (!view) { setHosts(new Map()); return; }
    const m = new Map<string, HTMLElement>();
    for (const k of keys ? keys.split(",") : []) {
      const r = view.rows.find((x) => keyOf(x.side, x.line) === k);
      if (!r) continue;
      const host = document.createElement("div");
      host.className = "cc-host";
      r.el.after(host);
      m.set(k, host);
    }
    setHosts(m);
    return () => { for (const h of m.values()) h.remove(); };
  }, [view, keys]);
  const back = (sp: Spot) => view?.rows.find((r) => r.side === sp.side && r.line === sp.line)?.cell?.focus();
  const stale = mine.filter((c) => !c.sent && where.get(c.id)?.at === "stale");
  const sent = mine.filter((c) => c.sent);
  return (
    <>
      {[...hosts].map(([k, host]) => createPortal(
        <>
          {(byLine.get(k) ?? []).map((c) => <Note key={c.id} c={c} sid={sid} anchor={where.get(c.id)} />)}
          {at && keyOf(at.side, at.line) === k ? (
            <Box label={t("comments.box", { line: at.line })} start="" go={t("comments.add")} done={() => { openBox(null); back(at); }} keep={(text) => addComment(sid, at, text)} />
          ) : null}
        </>, host, k))}
      {stale.length || sent.length ? (
        <div className="cc-after">
          {stale.length ? (
            <section className="cc-stale">
              <h3 className="cc-head">{t("comments.stale", { count: stale.length })}</h3>
              {stale.map((c) => <Note key={c.id} c={c} sid={sid} anchor={where.get(c.id)} quote />)}
            </section>
          ) : null}
          {sent.length ? (
            <details className="cc-sent">
              <summary>{t("comments.showSent", { count: sent.length })}</summary>
              {sent.map((c) => <Note key={c.id} c={c} sid={sid} quote />)}
              <button type="button" className="btn btn-sm cc-clear" onClick={() => { void clearSent(sid); }}>{t("comments.clearSent")}</button>
            </details>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
