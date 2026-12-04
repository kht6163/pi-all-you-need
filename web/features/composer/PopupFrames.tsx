// The composer's @ popup and / popup frames (Stage 8.8g3, D432; were Popups.tsx's MentionPopup and CommandPopup): div#mention
// and div#cmd, hidden while none shows, in the first chunk (the composer's keys, the e2e and the textarea's
// aria-controls name them from boot); their rows (`Rows`: Popups.tsx MentionRows / CommandRows) are a lazy part.
import { useLayoutEffect, useRef, type ComponentType, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { pickRow } from "./commands.ts";
import { pick } from "./mentions.ts";

/** The picked row (`#<prefix><i>`) in view. */
function usePicked(ref: { current: HTMLDivElement | null }, pop: { pick: number } | null, prefix: string): void {
  useLayoutEffect(() => {
    const on = pop && ref.current?.querySelector(`#${prefix}${pop.pick}`);
    if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
  }, [ref, pop, prefix]);
}

/** The @ popup (empty and hidden while none shows). */
export function MentionFrame({ Rows }: { Rows: ComponentType }): ReactNode {
  const t = useT();
  const pop = useStore(stores().composer, (s) => s.mention);
  const ref = useRef<HTMLDivElement>(null);
  usePicked(ref, pop, "mn-");
  return (
    // mousedown only keeps the focus in the box (and a phone its keyboard); the pick waits for the click, which a browser
    // does not fire after a finger scrolled the list (adapted from pi-pocket (MIT) composer.js: mousedown + click)
    <div ref={ref} id="mention" className="mention-menu" role="listbox" aria-label={t("mention.label")} hidden={!pop}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => { const o = (e.target as Element).closest?.(".mn-opt") as HTMLElement | null; if (o) pick(Number(o.dataset.i)); }}>
      <Rows />
    </div>
  );
}

/** The / popup (empty and hidden while none shows). */
export function CommandFrame({ Rows }: { Rows: ComponentType }): ReactNode {
  const t = useT();
  const pop = useStore(stores().composer, (s) => s.cmd);
  const ref = useRef<HTMLDivElement>(null);
  usePicked(ref, pop, "cm-");
  return (
    // mousedown keeps the focus (and a phone its keyboard); the pick waits for the click, as in the @ popup
    <div ref={ref} id="cmd" className="mention-menu" role="listbox" aria-label={t("cmd.label")} hidden={!pop}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => { const o = (e.target as Element).closest?.(".cmd-opt") as HTMLElement | null; if (o) pickRow(Number(o.dataset.i)); }}>
      <Rows />
    </div>
  );
}
