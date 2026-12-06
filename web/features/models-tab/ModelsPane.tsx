// Settings > Models' pane (Stage 2.4, 2.5r, 3.8k; React since Stage 8.7h, the tab's lazy chunk — was index.html's
// #st-models and app.js's settings > models sections): the default model (new sessions and every session that
// follows the default) — folded to the current one and [Change] (Stage 3.8k, D153: the search and the list show once
// it is pressed and stay open until it is pressed again or the page reloads; under --model it is disabled and #sm-lock
// says why) — its thinking level, code mode (off / on / only / auto, POST /api/settings/codemode: applies from each
// session's next message), session titles (POST /api/settings/titles) and the link to Settings > Subagents & team.
// The rows come from GET /api/models (app.js's loadModels, shared with the chip's menu), the default from /api/me.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { stores, useStore } from "../../core/store.ts";
import { Icon, MsgLine } from "../../ui/controls.tsx";
import { PartSelect } from "../../ui/select.tsx";
import { ModelRow, modelKeys, radioKeys } from "../../ui/model-rows.tsx";
import { smlStore, TAB as SML_TAB } from "../subagent-models/store.ts";
import { loadModelsTab, mt, saveAutoTitles, saveCodeMode, saveDefault, type Msg } from "./store.ts";
import { filterModelRows, groupModelRows, modelKey, modelRefLabel, thinkingLabel } from "../../lib/core-models.ts";
import { CODE_MODES } from "../../lib/core-pane-providers.ts";
import { subagentModelChips } from "../../lib/subagent-models.ts";

const shown = (m: Msg) => (m ? { text: m.fn(), kind: m.kind } : null);

function DefaultModel({ rows, def, pinned }: { rows: any[]; def: any; pinned: boolean }) {
  const t = useT();
  const open = useStore(mt, (s) => s.smOpen), msg = useStore(mt, (s) => s.smMsg);
  const [q, setQ] = useState("");
  const pick = useRef<HTMLDivElement>(null);
  const [into, setInto] = useState(0);
  const ref = def ? { provider: def.provider, modelId: def.modelId } : null;
  const cur = ref ? modelKey(ref.provider, ref.modelId) : "";
  const unfolded = open && !pinned;
  const keep: Set<string> = filterModelRows(rows, q);
  const search = rows.length > 8;
  // into the list once unfolded: the search when it shows, else the chosen row (or the first)
  useLayoutEffect(() => {
    if (!into || !pick.current) return;
    const ins = [...pick.current.querySelectorAll<HTMLInputElement>('input[name="sm-model"]')].filter((i) => !i.disabled);
    const to = search ? document.getElementById("sm-q") : ins.find((i) => i.checked) || ins[0];
    if (to) { to.focus(); to.scrollIntoView?.({ block: "nearest" }); }
  }, [into]);
  const choose = (v: string) => {
    const m = rows.find((x) => modelKey(x.provider, x.id) === v);
    if (!m || pinned) return;
    // keep the current thinking level when the new model has it (else the server's default for that model applies)
    const lv = def && def.thinkingLevel;
    const keepLevel = lv && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.includes(lv);
    void saveDefault({ provider: m.provider, modelId: m.id, ...(keepLevel ? { thinkingLevel: lv } : {}) }, (d) => t("model.default_saved", { model: `${d.provider}/${d.modelId}` }));
  };
  const groups: ReactNode[] = [];
  for (const g of groupModelRows(rows, page.favoritesState) as { label: string; favorites?: boolean; models: any[] }[]) {
    const ms = g.models.filter((m) => keep.has(modelKey(m.provider, m.id)));
    if (!ms.length) continue;
    groups.push(
      <div key={g.label} className={g.favorites ? "pv-group fav" : "pv-group"} role="group" aria-label={g.label}>
        <div className="pv-group-h">{g.label}</div>
        {ms.map((m) => { const k = modelKey(m.provider, m.id); return <ModelRow key={k} name="sm-model" value={k} label={m.name || m.id} sub={k} on={k === cur} locked={pinned} m={m} pick={choose} />; })}
      </div>,
    );
  }
  return (
    <section className="card st-card" aria-labelledby="sm-model-h">
      <h3 id="sm-model-h" className="card-title">{t("settings.models.default")}</h3>
      <div className="sm-cur-row">
        <div className="pv-current"><span id="sm-current-name" className="pv-name">{ref ? modelRefLabel(ref, rows) : t("settings.models.none")}</span><span id="sm-current-id" className="pv-id">{ref ? cur : ""}</span></div>
        <button id="sm-change" type="button" className="btn btn-outline sm-change" aria-expanded={unfolded ? "true" : "false"} aria-controls="sm-pick" disabled={pinned}
          onClick={() => { const on = !open; mt.setState({ smOpen: on }); if (on && !pinned) setInto(into + 1); }}>
          <Icon name="pencil" /><span id="sm-change-t">{t(unfolded ? "settings.models.fold" : "settings.models.change")}</span></button>
      </div>
      <MsgLine id="sm-msg" msg={shown(msg)} />
      <div id="sm-pick" ref={pick} className="sm-pick" hidden={!unfolded}>
        <label id="sm-search" className="search pv-search" hidden={!search}><Icon name="search" />
          <input id="sm-q" type="search" placeholder={t("model.search")} aria-label={t("model.search")} autoComplete="off" enterKeyHint="search" value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Escape" && e.currentTarget.value) { e.preventDefault(); e.stopPropagation(); setQ(""); } }} /></label>
        <div id="sm-list" className="pv-models" role="radiogroup" aria-labelledby="sm-model-h" onKeyDown={modelKeys("sm-model")}>
          {groups}
          {!rows.length ? <p className="pv-empty">{page.modelsLoading ? "" : t("model.empty")}</p>
            : q.trim() && !keep.size ? <p className="pv-empty">{t("model.no_match", { query: q.trim() })}</p> : null}
        </div>
      </div>
    </section>
  );
}

/** The default model's thinking level: the levels it supports (the server clamps a saved one); arrows only move. */
function Thinking({ rows, def, pinned }: { rows: any[]; def: any; pinned: boolean }) {
  const t = useT();
  const ref = def ? { provider: def.provider, modelId: def.modelId } : null;
  const m = ref && rows.find((r) => r.provider === ref.provider && r.id === ref.modelId);
  const levels: string[] = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  const level = (def && def.thinkingLevel) || "off";
  const pick = (lv: string) => {
    if (!ref || lv === level || pinned) return;
    void saveDefault({ ...ref, thinkingLevel: lv }, (d) => t("settings.models.thinkingSaved", { level: thinkingLabel(d.thinkingLevel || lv) }));
  };
  const any = levels.length > 1, on = levels.includes(level) ? level : levels[0];
  return (
    <section className="card st-card" aria-labelledby="sm-think-h">
      <h3 id="sm-think-h" className="card-title">{t("settings.models.thinking")}</h3>
      <p id="sm-think-hint" className="field-hint">{!ref ? t("settings.models.none") : any ? t("settings.models.thinkingHint") : t("settings.models.noThinking")}</p>
      <div id="sm-think" className="seg st-seg" role="radiogroup" aria-labelledby="sm-think-h" hidden={!any} onKeyDown={radioKeys}>
        {any ? levels.map((lv) => (
          <button key={lv} type="button" className="seg-btn" role="radio" data-level={lv} aria-checked={lv === level ? "true" : "false"} tabIndex={lv === on ? 0 : -1}
            disabled={pinned} onClick={() => pick(lv)}>{thinkingLabel(lv)}</button>
        )) : null}
      </div>
    </section>
  );
}

function CodeMode({ rows, def }: { rows: any[]; def: any }) {
  const t = useT();
  const s = useStore(mt, (x) => x);
  const st = s.codeMode || { mode: "off", pinned: false };
  const modes: string[] = CODE_MODES;
  const want = s.codeBusy ?? st.mode, value = modes.includes(want) ? want : "off";
  // the default model's provider hint (CLIProxyAPI tool_mode)
  const m = def && rows.find((r) => r.provider === def.provider && r.id === def.modelId), tm = m && m.toolMode;
  const sel = useRef<HTMLSelectElement>(null);
  const was = useRef(s.codeBusy);
  useEffect(() => { if (was.current && !s.codeBusy) sel.current?.focus(); was.current = s.codeBusy; }, [s.codeBusy]);
  return (
    <section className="card st-card" aria-labelledby="sm-code-h">
      <h3 id="sm-code-h" className="card-title">{t("settings.codeMode")}</h3>
      <div><PartSelect name={t("settings.codeMode")}><select id="st-codemode" ref={sel} className="input" aria-labelledby="sm-code-h" aria-describedby="sm-code-hint" value={value}
        disabled={!!s.codeBusy || st.pinned || !s.codeMode} onChange={(e) => void saveCodeMode(e.currentTarget.value)}>
        {modes.map((x) => <option key={x} value={x}>{t(`settings.codeMode.${x}`)}</option>)}
      </select></PartSelect></div>
      <p id="sm-code-hint" className="field-hint">{t(`settings.codeMode.hint.${value}`)}</p>
      <p id="sm-code-model" className="field-hint" hidden={!tm}>{tm === "code_mode_only" ? t("settings.codeMode.modelHint") : tm === "code_mode" ? t("settings.codeMode.modelHintOn") : ""}</p>
      <p id="sm-code-lock" className="pv-banner" hidden={!st.pinned}>{st.pinned ? t("settings.codeMode.pinned") : ""}</p>
      <p className="field-hint">{t("settings.codeMode.cacheNote")}</p>
      <MsgLine id="sm-code-msg" msg={shown(s.codeMsg)} />
    </section>
  );
}

/** Session titles (Stage 2.5r, src/titles.ts): by the first message (off) or written by the session's model (on). */
function Titles() {
  const t = useT();
  const on = useStore(mt, (s) => s.autoTitles), busy = useStore(mt, (s) => s.titlesBusy), msg = useStore(mt, (s) => s.titlesMsg);
  const box = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  useEffect(() => { if (!busy && refocus.current) { refocus.current = false; box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(); } }, [busy]);
  const pick = (v: boolean) => { refocus.current = !!box.current?.contains(document.activeElement); void saveAutoTitles(v); };
  return (
    <section className="card st-card" aria-labelledby="sm-titles-h">
      <h3 id="sm-titles-h" className="card-title">{t("settings.autoTitles")}</h3>
      <p className="field-hint">{t("settings.autoTitles.hint")}</p>
      <div id="sm-titles" ref={box} className="seg st-seg" role="radiogroup" aria-labelledby="sm-titles-h"
        onKeyDown={(e) => { const b = radioKeys(e); if (b) pick(b.dataset.titlesOpt === "on"); }}>
        {(["off", "on"] as const).map((x) => {
          const c = (x === "on") === (on === true);
          return <button key={x} type="button" className="seg-btn" role="radio" data-titles-opt={x} aria-checked={c ? "true" : "false"} tabIndex={c ? 0 : -1}
            disabled={busy || on === null} onClick={() => pick(x === "on")}><span>{t(`settings.autoTitles.${x}`)}</span></button>;
        })}
      </div>
      <MsgLine id="sm-titles-msg" msg={shown(msg)} />
    </section>
  );
}

export default function ModelsPane() {
  const t = useT();
  const showing = usePaneShown("models");
  useEffect(() => { if (showing) loadModelsTab(); }, [showing]);
  useStore(mt, (s) => s.rev); // (new rows)
  const me = useStore(stores().me, (s) => s.me) as any;
  const def = me && me.provider && me.provider.default ? me.provider.default : null, pinned = !!(me && me.provider && me.provider.pinned);
  const rows: any[] = page.modelRows || [];
  const cur = def ? modelKey(def.provider, def.modelId) : "";
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.models.lede")}</p>
      <p id="sm-lock" className="pv-banner" hidden={!pinned}>{pinned ? t("model.pinned", { model: cur }) : ""}</p>
      <DefaultModel rows={rows} def={def} pinned={pinned} />
      <Thinking rows={rows} def={def} pinned={pinned} />
      <CodeMode rows={rows} def={def} />
      <Titles />
      <SmlLink />
    </div>
  );
}

/** (Stage 3.8k) where the subagent models went, with their count: opens Settings > Subagents & team (web/features/subagent-models). */
export function SmlLink() {
  const t = useT();
  const sml = useStore(smlStore, (s) => s);
  const count = sml.state.loaded ? (subagentModelChips?.(sml.rows, sml.state.list, sml.state.max)?.count ?? sml.state.list.length) : 0;
  return (
    <button id="sml-link" type="button" className="sml-link" onClick={() => page.openSettings(SML_TAB)}>
      <Icon name="users" /><span id="sml-link-t">{sml.state.loaded ? t("sml.movedCount", { count }) : t("sml.moved")}</span><Icon name="chevron" /></button>
  );
}
