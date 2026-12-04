// The composer's attachment chips and @ popup (Stage 8.7b; were public/app.d/attachments.js's chipFor / attachmentChip
// and app.d/mentions.js's renderMention):
//   AttChip: one attachment (the composer's and PiP's): its state, the uploaded image's thumbnail or an icon, its name
//     and meta line, Retry (a failed upload that can go again) and Remove; data-going while it goes with a message
//   AttChips: the open session's chips (the store's `atts`; what they do: web/core/attachments.ts), drawn into
//     index.html's ul#attachments (kept static: the quote strip goes before it), hidden while there are none
//   MentionPopup: div#mention, the @ popup's rows (the store's `mention`; what a key or a pick does: ./mentions.ts)
import { Fragment, useLayoutEffect, useRef, type ReactNode } from "react";
import { attMeta, pageAttachmentsOf } from "../../core/attachments.ts";
import { pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import type { AttView, MentionItem } from "../../core/stores.ts";
import { Icon } from "../../ui/controls.tsx";
import { pick } from "./mentions.ts";

type ChipProps = {
  a: Pick<AttView, "display" | "status" | "image" | "name">;
  /** The session whose uploads the thumbnail is from. */
  sid: string;
  /** Its second line (its state, its size, what went wrong). */
  meta: string;
  /** The icon of a file that is up (no thumbnail). */
  doneIcon: string;
  going?: boolean;
  onRetry?: () => void;
  onRemove: () => void;
};
/** An attachment's chip (Stage 5.5z, review F5: the composer's and PiP's). */
export function AttChip({ a, sid, meta, doneIcon, going, onRetry, onRemove }: ChipProps): ReactNode {
  const t = useT();
  const url = a.status === "done" && a.image && a.name ? pageLib().uploadUrl(sid, a.name) as string : undefined;
  return (
    <li className="att-chip" data-status={a.status} data-going={going ? "" : undefined} title={a.status === "error" ? `${a.display} · ${meta}` : a.display}>
      {url ? <img className="att-thumb" src={url} alt="" /> : <span className="att-thumb"><Icon name={a.status === "error" ? "alert" : a.status === "done" ? doneIcon : "loader"} /></span>}
      <div className="att-text"><span className="att-name">{a.display}</span><span className="att-meta">{meta}</span></div>
      {onRetry ? <button type="button" className="icon-btn" title={t("att.retry")} aria-label={t("att.retryLabel", { name: a.display })} onClick={onRetry}><Icon name="rotate-ccw" /></button> : null}
      <button type="button" className="icon-btn" title={t("att.remove")} aria-label={t("att.removeLabel", { name: a.display })} onClick={onRemove}><Icon name="x" /></button>
    </li>
  );
}

/** The open session's chips (props: the ul they are drawn into). */
export function AttChips({ host }: { host?: HTMLElement }): ReactNode {
  const t = useT();
  const atts = useStore(stores().composer, (s) => s.atts);
  const sid = useStore(stores().session, (s) => s.sid);
  const hold = useStore(stores().composer, (s) => s.hold);
  useLayoutEffect(() => { if (host) host.hidden = atts.length === 0; }, [host, atts.length]);
  // (Stage 4.6b) the files going with a message on its way dim and take no clicks; one added meanwhile does not
  const held = !!hold && hold.sid === sid;
  return (
    <>
      {atts.map((a) => (
        <AttChip key={a.key} a={a} sid={a.sid} meta={attMeta(a, t)} doneIcon="file" going={held && hold!.going.has(a.key)}
          onRetry={a.retry ? () => pageAttachmentsOf()?.retry(a.key) : undefined} onRemove={() => pageAttachmentsOf()?.remove(a.key)} />
      ))}
    </>
  );
}

/** `text` with the characters at `hits` in <mark> (lib markedText's runs). */
export function Marked({ text, hits }: { text: string; hits?: readonly number[] }): ReactNode {
  const on = new Set(hits || []), runs: { s: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const h = on.has(i), last = runs[runs.length - 1];
    if (last && last.hit === h) last.s += text[i]; else runs.push({ s: text[i]!, hit: h });
  }
  return <>{runs.map((r, i) => (r.hit ? <mark key={i}>{r.s}</mark> : <Fragment key={i}>{r.s}</Fragment>))}</>;
}

function Row({ it, i, on }: { it: MentionItem; i: number; on: boolean }): ReactNode {
  const t = useT();
  const ag = it.agent;
  if (ag) {
    return (
      <div className="mn-opt ag-mn" id={`mn-${i}`} role="option" aria-selected={on} data-i={i} title={`@${ag.name} · ${ag.description}`}>
        <Icon name="sparkle" cls="mn-icon ag-mn-icon" />
        <span className="mn-name"><Marked text={ag.name} hits={ag.hits} /></span>
        <span className="cmd-desc ag-mn-desc">{ag.description}</span>
        <span className="cmd-kind">{t(ag.scope === "global" ? "agents.scope.global" : "agents.scope.project")}</span>
      </div>
    );
  }
  return (
    <div className="mn-opt" id={`mn-${i}`} role="option" aria-selected={on} data-i={i}>
      <Icon name={it.dir ? "folder" : "file"} cls="mn-icon" />
      <span className="mn-name"><Marked text={it.dir ? `${it.name}/` : it.name || ""} hits={it.nameHits} /></span>
      {it.parent ? <span className="mn-parent"><Marked text={it.parent} hits={it.parentHits} /></span> : null}
    </div>
  );
}

/** The @ popup (empty and hidden while none shows). */
export function MentionPopup(): ReactNode {
  const t = useT();
  const pop = useStore(stores().composer, (s) => s.mention);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const on = pop && ref.current?.querySelector(`#mn-${pop.pick}`);
    if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
  }, [pop]);
  let rows: ReactNode[] = [];
  if (pop) {
    rows = pop.items.map((it, i) => <Row key={it.key ?? `f:${it.path ?? it.name}:${i}`} it={it} i={i} on={i === pop.pick} />);
    const note = (key: string) => <p key="note" className="mn-note">{t(key)}</p>;
    const nx = pop.extra.length;
    if (nx) { // the feature's group, then the files' under their own head
      rows.splice(nx, 0, <div key="h-files" className="cmd-head">{t("mention.files")}</div>);
      rows.unshift(<div key="h-extra" className="cmd-head">{pop.extra[0]!.label}</div>);
      if (rows.length === nx + 2 && pop.list.has) rows.pop(); // (no file matches: no empty head)
    } else if (!rows.length) rows.push(note(pop.list.loading ? "mention.loading" : pop.list.failed ? "mention.failed" : "mention.none"));
    else if (pop.list.truncated) rows.push(note("mention.truncated"));
  }
  return (
    // mousedown only keeps the focus in the box (and a phone its keyboard); the pick waits for the click, which a browser
    // does not fire after a finger scrolled the list (adapted from pi-pocket (MIT) composer.js: mousedown + click)
    <div ref={ref} id="mention" className="mention-menu" role="listbox" aria-label={t("mention.label")} hidden={!pop}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => { const o = (e.target as Element).closest?.(".mn-opt") as HTMLElement | null; if (o) pick(Number(o.dataset.i)); }}>
      {rows}
    </div>
  );
}
