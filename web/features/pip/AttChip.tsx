// An attachment chip (Stage 8.7b; were public/app.d/attachments.js's chipFor / attachmentChip): PiP's images
// (./Panel.tsx). (Stage 12.4p, D639) Here from web/features/composer/AttChips.tsx: the composer's chips row (AttChips,
// ul#attachments) is gone, its files are tokens in the text (web/features/att-tokens).
//   AttChip: one attachment: its state, the uploaded image's thumbnail or an icon, its name and meta line, Retry (a
//     failed upload that can go again) and Remove; data-going while it goes with a message
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import type { AttView } from "../../core/stores.ts";
import { Icon } from "../../ui/controls.tsx";
import { uploadUrl } from "../../lib/core-errors.ts";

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
/** An attachment's chip (Stage 5.5z, review F5; PiP's since Stage 12.4p). */
export function AttChip({ a, sid, meta, doneIcon, going, onRetry, onRemove }: ChipProps): ReactNode {
  const t = useT();
  const url = a.status === "done" && a.image && a.name ? uploadUrl(sid, a.name) as string : undefined;
  return (
    <li className="att-chip" data-status={a.status} data-going={going ? "" : undefined} title={a.status === "error" ? `${a.display} · ${meta}` : a.display}>
      {url ? <img className="att-thumb" src={url} alt="" /> : <span className="att-thumb"><Icon name={a.status === "error" ? "alert" : a.status === "done" ? doneIcon : "loader"} /></span>}
      <div className="att-text"><span className="att-name">{a.display}</span><span className="att-meta">{meta}</span></div>
      {onRetry ? <button type="button" className="icon-btn" title={t("att.retry")} aria-label={t("att.retryLabel", { name: a.display })} onClick={onRetry}><Icon name="rotate-ccw" /></button> : null}
      <button type="button" className="icon-btn" title={t("att.remove")} aria-label={t("att.removeLabel", { name: a.display })} onClick={onRemove}><Icon name="x" /></button>
    </li>
  );
}
