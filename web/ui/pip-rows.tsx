// A conversation's rows as PiP's panel and the session preview draw them (Stage 3.3i, D99; 3.4q, 3.5f; the preview's
// since Stage 5.8s, D320; React since Stage 8.4a — before it app.d/pip-rows.js). lib.d pipRows (PiP) and peekRows (the
// preview) fold a state into rows; each row is drawn by its key, so an opened report stays open and the list keeps the
// rows that did not change. An answer's markdown is a DOM island (fillMarkdown, the renderer of every answer: a streaming
// tick replaces only the blocks that changed, so a selection or focus in it survives); PiP links "#12" in its answers
// and reports (pipLinkify, .pip-ref). A code block's fold and Copy in an answer are handled by the log's click
// (rowsClick: the main log's delegate on #log never sees these). Server strings go in as text only.
import { useLayoutEffect, useRef, useState } from "react";
import { useLocale, useT } from "../core/i18n.ts";
import { fillMarkdown } from "../features/rich/markdown.ts";
import { Icon } from "./controls.tsx";
import { page } from "../core/page-ref.ts";
import { uploadUrl } from "../lib/core-errors.ts";
import { icon, setFold } from "../lib/core-markdown.ts";
import { atBottom, fullTime, msgTime } from "../lib/core-sessions.ts";
import { pipRefs, pipToolKey } from "../lib/pip.ts";


/** A row of lib pipRows / peekRows (its shape by kind). */
export type Row = { kind: string; key: string; [k: string]: any };

/** A message's time (app.js timeNode): a small <time> with the full date and time as its tooltip; none without one. */
export function TimeNode({ at }: { at: unknown }) {
  useLocale();
  const d = new Date((at as number) || NaN);
  if (!Number.isFinite(d.getTime())) return null; // (toISOString throws on an out-of-range time)
  return <time className="msg-time" dateTime={d.toISOString()} title={fullTime(at)}>{msgTime(at)}</time>;
}

/** A link to session `id` (its main view; the panel's own class, never the log's delegated ones). */
function pipRef(id: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.className = "pip-ref";
  a.href = `#${id}`;
  a.dataset.sid = id;
  return a;
}
/**
 * Turns the session references in `node`'s text into links, outside links and code (lib.d pipRefs): "#12" reads "#12",
 * "[its title](#12)" (left as text by renderMarkdown) reads "its title". Again on a refill: a link already made stays.
 */
export function pipLinkify(node: Node): void {
  for (const c of [...node.childNodes]) {
    if (c.nodeType === 1) { if (!/^(A|CODE|PRE)$/.test((c as Element).tagName)) pipLinkify(c); continue; }
    if (c.nodeType !== 3 || !c.nodeValue?.includes("#")) continue;
    const parts = pipRefs(c.nodeValue) as (string | { id: string; label?: string })[];
    if (!parts.some((p) => typeof p !== "string")) continue;
    const frag = document.createDocumentFragment();
    for (const p of parts) {
      if (typeof p === "string") frag.append(p);
      else { const a = pipRef(p.id); a.textContent = p.label || `#${p.id}`; if (p.label) a.title = `#${p.id}`; frag.append(a); }
    }
    (c as ChildNode).replaceWith(frag);
  }
}

/** Markdown drawn by the page's renderer into a node only it fills (`folder`: whose images load; `linkify`: PiP's #12 links). */
export function Markdown({ text, folder, cls, linkify }: { text: string; folder?: string; cls: string; linkify?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const n = ref.current!;
    fillMarkdown(n, text, folder);
    if (linkify) pipLinkify(n);
  }, [text, folder, linkify]);
  return <div className={cls} ref={ref} />;
}

/** A Copy button's label for a moment after a press: copied, or could not; then Copy again. */
function useCopied(): ["" | "ok" | "fail", (ok: boolean) => void] {
  const [st, setSt] = useState<"" | "ok" | "fail">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  return [st, (ok) => { setSt(ok ? "ok" : "fail"); clearTimeout(timer.current); timer.current = setTimeout(() => setSt(""), 1500); }];
}

/** The row under a finished PiP answer: Copy (the panel's own .pip-copy: the answer's markdown) and its time. */
function AnswerBar({ text, at }: { text: string; at: unknown }) {
  const t = useT();
  const [st, copied] = useCopied();
  const copy = async () => copied(!!(await page.copyText(text)));
  return (
    <div className="pip-acts">
      <button className="pip-copy" type="button" title={t("answer.copy")} aria-label={t("answer.copy")} onClick={() => { void copy(); }}>
        <Icon name={st === "ok" ? "check" : st === "fail" ? "alert" : "copy"} />
        <span>{t(st === "ok" ? "code.copied" : st === "fail" ? "code.copyFailed" : "code.copy")}</span>
      </button>
      <TimeNode at={at} />
    </div>
  );
}

/** A bubble's image: a thumbnail from the folder; one that is gone (or no longer an image) becomes an image icon. */
function Thumb({ url, name }: { url: string; name: string }) {
  const [gone, setGone] = useState(false);
  if (gone) return <span className="pip-thumb gone" title={name} role="img" aria-label={name}><Icon name="image" /></span>;
  return <img className="pip-thumb" alt={name} title={name} loading="lazy" src={url} onError={() => setGone(true)} />;
}
function Thumbs({ images, sid }: { images?: { name: string; display: string }[]; sid?: string }) {
  if (!images || !images.length || !sid) return null;
  const list = images.map((im) => [im, uploadUrl(sid, im.name)] as const).filter((x): x is readonly [{ name: string; display: string }, string] => !!x[1]);
  if (!list.length) return null;
  return <div className="pip-thumbs">{list.map(([im, url], i) => <Thumb key={`${i}:${url}`} url={url} name={im.display} />)}</div>;
}

const queueMark = (mode: string) => (mode === "steer" ? "queue.metaSteer" : mode === "followUp" ? "queue.metaFollowUp" : "queue.metaOther");

/** A person's bubble (scheduled, queued: its mode; `sid`: whose folder its images are in, none for no images). */
function UserBody({ row, sid }: { row: Row; sid?: string }) {
  const t = useT();
  return (
    <>
      {row.scheduled ? <div className="pip-mark">{t("sched.mark")}</div> : null}
      <div className="pip-bubble">{row.text || (row.attachments ? t("pip.attachments", { count: row.attachments }) : "")}</div>
      <Thumbs images={row.images} sid={sid} />
      {row.queued ? null : <TimeNode at={row.at} />}
      {row.queued ? <div className="pip-mark">{t(queueMark(row.mode))}</div> : null}
    </>
  );
}

/** PiP's answer: its markdown with #12 linked, Copy and its time once finished; the node carries its text (`__text`, as before). */
function PipAnswer({ row }: { row: Row }) {
  const ref = useRef<HTMLDivElement & { __text?: string }>(null);
  useLayoutEffect(() => { ref.current!.__text = row.text; }, [row.text]);
  return (
    <div className="pip-msg pip-answer" data-kind="answer" ref={ref}>
      <Markdown cls="pip-md" text={row.text} linkify />
      {row.live ? null : <AnswerBar text={row.text} at={row.at} />}
    </div>
  );
}

/** One of PiP's rows (lib.d pipRows): `sid` PiP's id (its bubbles' thumbnails). The preview draws its own kinds and the rest as these. */
export function PipRow({ row, sid }: { row: Row; sid?: string }) {
  const t = useT();
  const k = row.kind;
  if (k === "user") return <div className={row.queued ? "pip-msg pip-user queued" : "pip-msg pip-user"} data-kind={k}><UserBody row={row} sid={sid} /></div>;
  if (k === "answer") return <PipAnswer row={row} />;
  if (k === "steps") {
    const key = pipToolKey(row.name), parts = [t("pip.steps", { count: row.count })];
    if (row.name) parts.push(key ? t(key) : row.name);
    if (row.failed) parts.push(t("pip.stepsFailed", { count: row.failed }));
    return <div className={row.running ? "pip-steps running" : "pip-steps"} data-kind={k}><Icon name={row.running ? "loader" : "wrench"} /><span>{parts.join(" · ")}</span></div>;
  }
  if (k === "report") {
    return (
      <details className="pip-report" data-kind={k}>
        <summary>{t("pip.reports", { count: row.reports.length })}</summary>
        <ul className="pip-report-list">
          {row.reports.map((r: { sessionId: string; title: string; status: string }, i: number) => (
            <li key={i}>
              <a className="pip-ref" href={`#${r.sessionId}`} data-sid={r.sessionId}>{r.title ? `${r.title} (#${r.sessionId})` : `#${r.sessionId}`}</a>
              <span className={`pip-status ${r.status}`}>{t(`pip.status.${r.status}`)}</span>
            </li>
          ))}
        </ul>
        <LinkText text={row.text} />
      </details>
    );
  }
  if (k === "note") {
    const key = row.code ? `note.${row.code}` : "";
    const has = (globalThis as any).PiaynI18n?.has;
    return <div className="pip-note" data-kind={k}>{key && (has ? has(key) : t(key) !== key) ? t(key, row.params) : row.text}</div>;
  }
  if (k === "working") return <div className="pip-working" data-kind={k}><Icon name="loader" /><span>{t(row.compacting ? "live.compacting" : "pip.working")}</span></div>;
  if (k === "welcome") {
    return (
      <div className="pip-welcome" data-kind={k}>
        <p>{t("pip.welcome")}</p>
        {["pip.suggest.status", "pip.suggest.start", "pip.suggest.follow"].map((s) => <button className="pip-suggest" type="button" key={s} data-text={t(s)}>{t(s)}</button>)}
      </div>
    );
  }
  return <div className="pip-note" data-kind={k}>{t("pip.loading")}</div>;
}

/** A report's text with its #12 references linked (a DOM island: the text, then pipLinkify). */
function LinkText({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const n = ref.current!;
    n.textContent = text;
    pipLinkify(n);
  }, [text]);
  return <div className="pip-report-text" ref={ref} />;
}

/** Who sent a bubble that is not the person's (lib peekMore's `from`): the parent, the team's lead or a member. */
function fromText(t: (k: string, p?: Record<string, unknown>) => string, f: { kind: string; name?: string }): string {
  return f.kind === "parent" ? t("sa.fromParent") : f.kind === "lead" ? t("team.fromLead") : t("team.from", { name: f.name || "?" });
}

/**
 * One row of the session preview (lib.d peekRows): a message from the parent or the team (its sender, the text as
 * Markdown), a person's bubble, an answer (with `sid`'s folder for images), a report batch; the rest as PiP's.
 */
export function PeekRow({ row, sid }: { row: Row; sid: string }) {
  const t = useT();
  if (row.kind === "user" && row.from) {
    return (
      <div className="tm-msg peek-from" data-kind={row.kind}>
        <div className="tm-head">
          <Icon name={row.from.kind === "parent" ? "sparkle" : "message"} />
          <span className="tm-from">{fromText(t, row.from)}</span>
          <TimeNode at={row.at} />
        </div>
        <Markdown cls="md tm-body" text={row.text} folder={sid} />
      </div>
    );
  }
  if (row.kind === "answer") {
    // (the markdown node stays in place: a streaming tick replaces only the blocks that changed, as in the main log)
    return (
      <div className="pip-msg pip-answer" data-kind={row.kind}>
        <Markdown cls="pip-md" text={row.text} folder={sid} />
        {row.live ? null : <TimeNode at={row.at} />}
      </div>
    );
  }
  if (row.kind === "reports") {
    return (
      <details className="pip-report" data-kind={row.kind}>
        <summary>{`${t("sa.report", { count: row.names.length || 1 })} · ${row.names.join(", ")}`}</summary>
        <div className="pip-report-text">{row.text}</div>
      </details>
    );
  }
  return <PipRow row={row} />;
}

/** A row's React key: its key, with its kind (a row whose kind changed is drawn anew, as its tag may differ). */
export const rowKey = (r: Row): string => `${r.kind}:${r.key}`;

/**
 * Whether a log that is drawn again should stay at its bottom: read before the new rows land (a log at its end follows
 * new rows; one scrolled up stays where it is). Call in the component's render; `follow()` in a layout effect after.
 */
export function useStick(ref: { current: HTMLElement | null }, deps: unknown[]): void {
  const n = ref.current;
  const stick = !n || atBottom(n.scrollHeight, n.scrollTop, n.clientHeight);
  const want = useRef(stick);
  want.current = stick;
  useLayoutEffect(() => {
    const m = ref.current;
    if (m && want.current) m.scrollTop = m.scrollHeight;
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A code block's Copy in an answer: its source copied, the label says so for a moment (as in the main log). */
async function codeCopy(b: HTMLElement): Promise<void> {
  const w = b.closest(".codeblock") as (HTMLElement & { __code?: string }) | null;
  if (!w) return;
  const ok = !!(await page.copyText(typeof w.__code === "string" ? w.__code : w.querySelector("pre code")?.textContent ?? ""));
  const label = b.querySelector("span");
  const ic = (name: string) => icon(document, name);
  const t = (globalThis as any).PiaynI18n?.t ?? ((k: string) => k);
  if (!label) return;
  b.replaceChildren(ic(ok ? "check" : "alert"), label);
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  const x = b as HTMLElement & { __t?: ReturnType<typeof setTimeout> };
  clearTimeout(x.__t);
  x.__t = setTimeout(() => { b.replaceChildren(ic("copy"), label); label.textContent = t("code.copy"); }, 1500);
}

/**
 * A click in a log of these rows (its delegate): a suggestion's text (`suggest(text)`; PiP's welcome), a code block's
 * fold and Copy (lib codeBlock's markup in an answer). True when taken.
 */
export function rowsClick(e: Event, suggest?: (text: string) => void): boolean {
  const at = e.target as Element | null;
  if (!at || typeof at.closest !== "function") return false;
  const sug = at.closest<HTMLElement>(".pip-suggest");
  if (sug && suggest) { suggest(sug.dataset.text || ""); return true; }
  const fold = at.closest(".cb-fold");
  if (fold) { const w = fold.closest<HTMLElement>(".codeblock"); if (w) setFold(w, w.dataset.fold !== "open", true); return true; }
  const copy = at.closest<HTMLElement>(".cb-copy");
  if (copy) { void codeCopy(copy); return true; }
  return false;
}
