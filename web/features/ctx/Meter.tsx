// The top bar's usage meter (Stage 8.7e; was app.js renderMeter, Stage 2.2b-3.9i): index.html's #meter button is the
// root (one of the header's pills), this draws its inside — the open session's token totals (hidden below 900 px), the
// context's fullness bar and % (lib meterView of the live state's usage) — and writes its flags: hidden with no session
// or before its state, the level, the tooltip with the full numbers, aria-expanded while the context panel is open.
// Its click (./index.ts) opens the panel. On the first screen: the panel itself is a lazy chunk (./panel.ts drawPanel).
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { cxp } from "./panel.ts";

const lib = () => pageLib() as { meterView: (u: unknown) => any };

export function Meter(): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid);
  const usage = useStore(stores().session, (s) => (s.sid && s.state ? s.state.usage : undefined));
  const open = useStore(cxp, (s) => !!s.sid);
  const v = sid ? lib().meterView(usage) : null;
  const fill = useRef<HTMLSpanElement>(null), tokens = useRef<HTMLSpanElement>(null), pct = v && v.pct !== null ? v.pct : null;
  // (the bar's width through CSSOM, which CSP style-src 'self' allows; no style attribute)
  useLayoutEffect(() => { if (fill.current && pct !== null) fill.current.style.width = `${pct}%`; }, [pct]);
  const level = v ? v.level : "", title = v ? `${v.title}\n${t("meter.clickDetail")}` : "";
  // the button is the root (the header's own node): its flags written after each draw
  useLayoutEffect(() => {
    const b = tokens.current && tokens.current.parentElement;
    if (!b) return;
    b.hidden = !v;
    b.setAttribute("aria-expanded", open ? "true" : "false");
    if (!v) return;
    b.dataset.level = level;
    b.title = title;
  }, [!v, open, level, title]);
  return (
    <>
      <span ref={tokens} id="meter-tokens" className="meter-tokens hide-mobile">{v ? v.text : ""}</span>
      <span id="meter-ctx" className="meter-ctx" hidden={!v || v.pct === null}>
        <span className="meter-bar" aria-hidden="true"><span ref={fill} id="meter-fill" className="meter-fill" /></span>
        <span id="meter-pct" className="meter-pct">{v && v.pct !== null ? v.pctText : ""}</span>
      </span>
    </>
  );
}

