// The top bar's usage meter (Stage 8.7e; was app.js renderMeter, Stage 2.2b-3.9i): index.html's #meter button is the
// root (one of the header's pills), this draws its inside — the open session's token totals (hidden below 900 px), the
// context's fullness ring and % (lib meterView of the live state's usage; Stage 9.8f, D463: an SVG arc whose
// stroke-dasharray is the % over pathLength 100 — no CSSOM width; past the background compaction the word "soon full",
// past the blocking one "full", no amber) — and writes its flags: hidden with no session
// or before its state, the level, the tooltip with the full numbers, aria-expanded while the context panel is open.
// (Stage 9.9a, D464) Its click opens the session overview (web/features/overview), aria-expanded while that is open;
// the overview's context row opens the panel. On the first screen: the panel itself is a lazy chunk (./panel.ts drawPanel).
import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type Ref } from "react";

/** The ring's word for a level (warn: soon full, high: full), none below. */
const WORD: Record<string, string> = { warn: "meter.soon", high: "meter.full" };
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { asideOpen, subscribeAside } from "../aside/aside.ts";
import { meterView } from "../../lib/core-models.ts";


export function Meter(): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid);
  const usage = useStore(stores().session, (s) => (s.sid && s.state ? s.state.usage : undefined));
  const open = useSyncExternalStore(subscribeAside, () => asideOpen() === "overview");
  const v = sid ? meterView(usage) : null;
  const tokens = useRef<HTMLSpanElement>(null);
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
  return <MeterFace v={v} tokens={tokens} main />;
}

/**
 * (Stage 11.3j, D574) The meter's inside for a meterView `v`: the token totals, the ring, the % and the word; `main`: the
 * top bar's (its ids); a session preview's head has one too (web/features/peek Body.tsx, its session's usage).
 */
export function MeterFace({ v, tokens, main }: { v: ReturnType<typeof meterView> | null; tokens?: Ref<HTMLSpanElement>; main?: boolean }): ReactNode {
  const t = useT(), id = (x: string) => (main ? x : undefined);
  const pct = v && v.pct !== null ? v.pct : 0, level = v ? v.level : "";
  return (
    <>
      <span ref={tokens} id={id("meter-tokens")} className="meter-tokens hide-mobile">{v ? v.short : ""}</span>
      <span id={id("meter-ctx")} className="meter-ctx" hidden={!v || v.pct === null}>
        <svg className="meter-ring" viewBox="0 0 14 14" aria-hidden="true">
          <circle className="meter-track" cx="7" cy="7" r="5.5" />
          <circle id={id("meter-fill")} className="meter-fill" cx="7" cy="7" r="5.5" pathLength="100" strokeDasharray={`${pct} 100`} transform="rotate(-90 7 7)" />
        </svg>
        <span id={id("meter-pct")} className="meter-pct">{v && v.pct !== null ? v.pctText : ""}</span>
        <span id={id("meter-word")} className="meter-word" hidden={!WORD[level]}>{WORD[level] ? t(WORD[level]!) : ""}</span>
      </span>
    </>
  );
}

