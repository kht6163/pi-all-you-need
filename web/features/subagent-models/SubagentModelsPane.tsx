// Settings > Subagents & team (Stage 3.8k, D153; React since Stage 8.2g). Drawn inside index.html's
// <section id="st-agent-models"> with the ids, classes, ARIA and texts of the vanilla tab it replaces: the pin banner,
// the allowed models as chips (x removes one; the focus goes to the next chip, else the one before, else the search),
// the add card whose checkbox rows show only while searching or after "Show all models". The tab button's badge
// (#sml-badge) and the Models tab's link text (#sml-link-t) are vanilla markup outside the pane: this writes them.
// Every showing of a settings tab loads the list (this tab: with the model rows), for the badge and the link.
import { useEffect, useRef, useState } from "react";
import { usePaneShown } from "../../core/settings.tsx";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { smlLoad, smlStore, smlToggle, TAB } from "./store.ts";
import { iconHref } from "../../core/icons.ts";
import { subagentChipFocus, subagentModelChips, subagentModelRows } from "../../lib/subagent-models.ts";


/** A Lucide icon from the page's sprite (as lib icon()). */
export function Icon({ name, cls }: { name: string; cls?: string }) {
  return <svg className={cls ? `i ${cls}` : "i"} aria-hidden="true"><use href={iconHref(name)} /></svg>;
}

type Row = { key: string; name: string; sub: string; on: boolean; locked: boolean };
type Chip = { key: string; name: string; provider: string; gone: boolean };

export default function SubagentModelsPane() {
  const t = useT();
  const shown = usePaneShown(TAB);
  const st = useStore(smlStore, (s) => s.state);
  const rows = useStore(smlStore, (s) => s.rows);
  const msg = useStore(smlStore, (s) => s.msg);
  const [q, setQ] = useState("");
  const [showAll, setShowAll] = useState(false);
  const focusAt = useRef<number | null>(null);
  const chipsRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // each showing of this tab: the list with the model rows (another tab's showing: the list alone, outside.ts)
  useEffect(() => { if (shown) void smlLoad(true); }, [shown]);

  const loaded = st.loaded;
  const c = subagentModelChips(rows, st.list, st.max) as { chips: Chip[]; count: number };
  // after a chip's removal: the chip now at its place, else the search
  useEffect(() => {
    if (focusAt.current === null) return;
    const xs = [...(chipsRef.current?.querySelectorAll<HTMLButtonElement>(".sml-x") ?? [])];
    const at = focusAt.current;
    focusAt.current = null;
    ((at >= 0 && xs[Math.min(at, xs.length - 1)]) || searchRef.current)?.focus();
  }, [st.list]);

  const chips = loaded ? c.chips : [];
  const query = q.trim(), listShown = loaded && (showAll || !!query);
  const groups = listShown ? (subagentModelRows(rows, st.list, query, st.max).groups as { label: string; rows: Row[] }[]) : [];
  const remove = (key: string, i: number) => {
    focusAt.current = subagentChipFocus(i, chips.length); // the next chip, else the one before, else the search
    void smlToggle(key, false);
  };
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("sml.lede")}</p>
      <p id="sml-pin" className="pv-banner" hidden={!st.pinned}>{st.pinned ? t("sml.pinned") : ""}</p>
      <section id="sml-card" className="card st-card" aria-labelledby="sml-h">
        <div className="sml-head"><h3 id="sml-h" className="card-title">{t("sml.allowed")}</h3><span id="sml-count" className="sml-count">{loaded ? `${c.count} / ${st.max}` : ""}</span></div>
        <p id="sml-empty" className="field-hint" hidden={!loaded || c.count > 0}>{t("sml.none")}</p>
        <ul id="sml-chips" className="sml-chips" role="list" aria-labelledby="sml-h" hidden={!chips.length} ref={chipsRef}>
          {chips.map((ch, i) => {
            const label = t("sml.remove", { name: ch.gone ? ch.key : `${ch.name} (${ch.provider})` });
            return (
              <li key={ch.key} className={ch.gone ? "sml-chip gone" : "sml-chip"}>
                <span className="sml-chip-t"><span className="sml-chip-name">{ch.name}</span><span className="sml-chip-sub">{ch.gone ? t("sml.gone") : ch.provider}</span></span>
                <button className="sml-x" type="button" data-key={ch.key} aria-label={label} title={label} onClick={() => remove(ch.key, i)}><Icon name="x" /></button>
              </li>
            );
          })}
        </ul>
        <p id="sml-hint" className="field-hint" hidden={!c.count || !loaded}>{t("sml.removeHint")}</p>
        <p id="sml-msg" className={`pv-meta ${msg ? msg.kind : ""}`.trim()} role="status" hidden={!msg}>{msg ? t(msg.key, { error: msg.error }) : ""}</p>
      </section>
      <section id="sml-add" className="card st-card" aria-labelledby="sml-add-h">
        <h3 id="sml-add-h" className="card-title">{t("sml.add")}</h3>
        <label id="sml-search" className="search pv-search">
          <Icon name="search" />
          <input id="sml-q" type="search" ref={searchRef} value={q} placeholder={t("sml.search")} aria-label={t("sml.search")} autoComplete="off" enterKeyHint="search" aria-controls="sml-list"
            onChange={(e) => setQ((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); } }} />
        </label>
        <button id="sml-all" type="button" className="btn btn-ghost sml-all" aria-expanded={showAll} aria-controls="sml-list" hidden={!rows.length && !showAll} onClick={() => setShowAll(!showAll)}>
          <Icon name="chevron-down" /><span id="sml-all-t">{showAll ? t("sml.hideAll") : t("sml.showAll", { count: rows.length })}</span>
        </button>
        <div id="sml-list" className="pv-models sml-list" role="group" aria-labelledby="sml-add-h" hidden={!listShown}>
          {groups.map((g) => (
            <div key={g.label} className="pv-group" role="group" aria-label={g.label}>
              <div className="pv-group-h">{g.label}</div>
              {g.rows.map((r) => (
                <label key={r.key} className={r.on ? "pv-model selected" : r.locked ? "pv-model locked" : "pv-model"}>
                  <input type="checkbox" name="sml-model" value={r.key} checked={r.on} disabled={r.locked} onChange={(e) => void smlToggle(r.key, (e.target as HTMLInputElement).checked)} />
                  <span className="pv-text"><span className="pv-name">{r.name}</span>{r.sub && r.sub !== r.name ? <span className="pv-id">{r.sub}</span> : null}</span>
                  {r.on ? <span className="pv-tags"><span className="tag">{t("sml.allowedTag")}</span></span> : null}
                </label>
              ))}
            </div>
          ))}
          {listShown && !groups.length ? <p className="pv-empty">{query ? t("model.no_match", { query }) : stores().me.getState().modelsLoading ? "" : t("model.empty")}</p> : null}
        </div>
      </section>
    </div>
  );
}
