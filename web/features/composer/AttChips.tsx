// The composer's attachment chips (Stage 8.7b; were public/app.d/attachments.js's chipFor / attachmentChip; their own
// file since Stage 8.8g3, D432 — on the first screen, in the first chunk; the @ and / popups are Popups.tsx, a lazy part):
//   AttChip: one attachment (the composer's and PiP's): its state, the uploaded image's thumbnail or an icon, its name
//     and meta line, Retry (a failed upload that can go again) and Remove; data-going while it goes with a message
//   AttChips: the open session's chips (the store's `atts`; what they do: web/core/attachments.ts), drawn into
//     index.html's ul#attachments (kept static: the quote strip goes before it), hidden while there are none
import { useLayoutEffect, type ReactNode } from "react";
import { attMeta, pageAttachmentsOf } from "../../core/attachments.ts";
import { pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import type { AttView } from "../../core/stores.ts";
import { Icon } from "../../ui/controls.tsx";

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
