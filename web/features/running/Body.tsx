// What the Running now modal shows (Stage 4.5a, D208; Stage 5.6b, D291; React since Stage 8.4b): a lazy chunk. Its head
// (the title, the two tabs with their counts — a tablist: ← → (round), Home, End move to the other tab and show it —
// and Close), the sessions tab's pane (Sessions.tsx) and the subagents board's (Board.tsx). The counts: the sessions at
// work (the sidebar button's); the subagents that need you (every listed row's failedAgents).
import { useLayoutEffect, type KeyboardEvent } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import Board from "./Board.tsx";
import Sessions from "./Sessions.tsx";
import { closeRunning, rnStore, showTab, type Tab } from "./store.ts";

const TABS: [Exclude<Tab, "">, string, string][] = [["sessions", "rn-pane-sessions", "rn.tabSessions"], ["subagents", "sb-board", "rn.tabSubagents"]];
const tabKey = (k: string) => k === "ArrowLeft" || k === "ArrowRight" || k === "Home" || k === "End";

export default function Body() {
  const t = useT();
  const tab = useStore(rnStore, (s) => s.tab);
  const count = useStore(rnStore, (s) => s.count);
  const needs = useStore(rnStore, (s) => s.needs);
  const focus = useStore(rnStore, (s) => s.focus);
  useLayoutEffect(() => { if (focus.to) (document.querySelector(focus.to) as HTMLElement | null)?.focus(); }, [focus.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const b = (e.target as Element).closest?.("#rn-tabs .rn-tab") as HTMLElement | null;
    if (!b || e.altKey || e.ctrlKey || e.metaKey || !tabKey(e.key) || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const ids = TABS.map(([id]) => id), i = ids.indexOf(b.dataset.tab as "sessions");
    const to = e.key === "Home" ? ids[0]! : e.key === "End" ? ids[ids.length - 1]! : ids[(i + (e.key === "ArrowLeft" ? -1 : 1) + ids.length) % ids.length]!;
    showTab(to);
    (document.getElementById(`rn-tab-${to}`) as HTMLElement | null)?.focus();
  };
  const counts: Record<string, [number, string]> = {
    sessions: [count, count ? `${t("rn.tabSessions")} · ${t("rn.tabAtWork", { count })}` : t("rn.tabSessions")],
    subagents: [needs, needs ? `${t("rn.tabSubagents")} · ${t("rn.tabNeeds", { count: needs })}` : t("rn.tabSubagents")],
  };
  return (
    <>
      <div className="rn-head">
        <div className="rn-titles">
          <h2 className="cf-title rn-title" id="rn-title"><Icon name="activity" /><span className="rn-title-text">{t("rn.title")}</span></h2>
        </div>
        <div className="rn-tabs" id="rn-tabs" role="tablist" aria-label={t("rn.tabs")} onKeyDown={keys}>
          {TABS.map(([id, pane, key]) => {
            const [n, label] = counts[id]!;
            return (
              <button
                className="rn-tab" type="button" id={`rn-tab-${id}`} key={id} data-tab={id} role="tab" aria-controls={pane}
                aria-selected={String(tab === id) as "true" | "false"} tabIndex={tab === id ? 0 : -1} aria-label={label} title={label} onClick={() => showTab(id)}
              >
                <span className="rn-tab-label">{t(key)}</span>
                <span className="rn-tab-n" hidden={n === 0} aria-hidden="true">{String(n)}</span>
              </button>
            );
          })}
        </div>
        <button className="icon-btn rn-close" id="rn-close" type="button" aria-label={t("rn.close")} title={t("rn.close")} onClick={() => closeRunning(true)}><Icon name="x" /></button>
      </div>
      <Sessions />
      <Board />
    </>
  );
}
