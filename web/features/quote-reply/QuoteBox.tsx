// The composer's quotes (Stage 8.6j; was app.d/quote-reply.js qrMake / qrShow / qrStrips, Stage 4.1h, 5.0t, 5.0u,
// 5.6n): drawn into .qr-box, the composer's row above the attachment chips (made by ./index.ts in #form, as before).
// The Reply pill (text selected inside one answer; not at the selection: a fragment places nothing by px under the
// CSP, and a phone's selection menu sits there) and what features offer beside it (slot "quoteOffer": PiP's Ask PiP),
// one strip per waiting passage with its x (off while a message is on its way), Remove all from two on and what
// features add beside it (slot "quoteStrips": PiP's Send to PiP). QuoteStrips is PiP's panel's too (each run of one
// session's quotes under its "#12 “title”").
import { useEffect, type ReactNode } from "react";
import { HostSlot } from "../../core/host-slot.tsx";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { qr, qrClear, qrGet, qrRemove, qrTake } from "./store.ts";
import { iconHref } from "../../core/icons.ts";

/** Quotes as strips (text only): o.text(q) its words (a string: itself), o.from(q) a .qr-from line over each run with the same one; its x: o.remove(q), off while `going`. */
export function QuoteStrips<Q>({ list, going, text, from, remove }: { list: readonly Q[]; going: boolean; text?: (q: Q) => string; from?: (q: Q) => string; remove: (q: Q) => void }): ReactNode {
  const t = useT();
  const out: ReactNode[] = [];
  let last: string | null = null;
  list.forEach((q, i) => {
    const words = text ? text(q) : String(q), f = from ? from(q) : null;
    if (f && f !== last) out.push(<div key={`f${i}`} className="qr-from">{f}</div>);
    last = f;
    out.push(
      <div key={`s${i}`} className="qr-strip" title={words}>
        <svg className="i qr-icon" aria-hidden="true"><use href={iconHref("message")} /></svg>
        <span className="qr-text">{words}</span>
        <button type="button" className="icon-btn qr-remove" disabled={going} title={t("quote.remove")} aria-label={t("quote.removeN", { n: i + 1 })} onClick={() => remove(q)}><svg className="i" aria-hidden="true"><use href={iconHref("x")} /></svg></button>
      </div>,
    );
  });
  return <>{out}</>;
}

/** Pressing the pill must not take the selection away before the click reads it. */
const keepSelection = (e: { preventDefault(): void }) => e.preventDefault();

export function QuoteBox(): ReactNode {
  const t = useT();
  const sid = useStore(pageStores().session, (s) => s.sid);
  const { sel, going } = useStore(qr, (s) => s);
  useStore(qr, (s) => s.rev);
  // the form's data-sending comes and goes with a send (app.js syncComposer): the x follow it
  useEffect(() => {
    const form = document.getElementById("form");
    if (!form || typeof MutationObserver !== "function") return;
    const sync = () => { const g = form.hasAttribute("data-sending"); if (g !== qr.getState().going) qr.setState({ going: g }); };
    const mo = new MutationObserver(sync);
    mo.observe(form, { attributes: true, attributeFilter: ["data-sending"] });
    sync();
    return () => mo.disconnect();
  }, []);
  const list = sid ? qrGet(sid) : [];
  return (
    <>
      <div className="qr-offers">
        <button type="button" className="qr-offer" hidden={!sel} title={t("quote.replyTitle")} onPointerDown={keepSelection} onMouseDown={keepSelection} onClick={qrTake}>
          <svg className="i" aria-hidden="true"><use href={iconHref("message")} /></svg><span className="qr-offer-text">{t("quote.reply")}</span>
        </button>
        <HostSlot name="quoteOffer" args={[sel]} />
      </div>
      <div className="qr-strips" role="group" aria-label={t("quote.label")} hidden={!list.length}>
        <QuoteStrips list={list} going={going} remove={qrRemove} />
      </div>
      <div className="qr-acts">
        <button type="button" className="qr-clear" hidden={list.length < 2} disabled={going} onClick={qrClear}>{t("quote.clearAll")}</button>
        <HostSlot name="quoteStrips" args={[sid ?? "", list.length, going]} />
      </div>
    </>
  );
}
