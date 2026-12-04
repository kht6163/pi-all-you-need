// Settings > Projects' pane (Stage 2.2b; 2.4d; React since Stage 8.5k, D417's settings tab; the lazy chunk): the lede,
// "Add project…" (the folder picker in "add" mode), the message line, a feature's parts (slot "settingsProjects":
// SSH's line before the list, order < 20; the cleanup card after it), and one row per project: its color, name (a
// click renames it in place: Enter saves, Esc cancels, an emptied field goes back to the automatic name), path,
// session counts and status, default model; a color palette (arrows move, a click or Space chooses), the model list
// (arrows move between the rows without choosing; a choice saves at once; locked under --model), delete.
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { legacy, pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { list as slotList } from "../../core/slots.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon, MsgLine } from "../../ui/controls.tsx";
import { deleteProject, loadSettingsProjects, recolorProject, renameProject, setProjectModel, setSpMsg, sp, spFocus, type SpRow } from "./store.ts";

const L = () => pageLib();
type Lent = { modelRows?: any[] | null; modelsLoading?: boolean; meDefault?: any; mePinned?: boolean; favoritesState?: unknown; loadModels?: () => Promise<void> };
const lent = () => legacy() as Lent;
const bridged = (name: string, ...a: unknown[]): any => { const f = (globalThis as any).PiaynBridge?.provided?.[name]; return typeof f === "function" ? f(...a) : undefined; };

function Sq({ p, cls }: { p: { color?: string; [k: string]: unknown }; cls?: string }) {
  return <span className={cls ? `proj-sq ${cls}` : "proj-sq"} data-color={L().projectColor(p)} aria-hidden="true" />;
}

/** Arrows / Home / End between `[role=radio]` in the group, the focus only (D: a choice is a click, Space or Enter). */
function radioKeys(e: KeyboardEvent<HTMLElement>) {
  const bs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => !b.disabled), i = bs.indexOf(document.activeElement as HTMLButtonElement);
  const k = ({ ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" } as Record<string, string>)[e.key];
  if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  bs[L().stepIndex(bs.length, i, k)]!.focus();
}
/** The model rows' keys (app.js modelRadioKeys): arrows / Home / End move without choosing, Enter chooses. */
function modelKeys(e: KeyboardEvent<HTMLElement>) {
  const input = e.target as HTMLInputElement;
  if (!input || input.name !== "sp-model" || e.altKey || e.ctrlKey || e.metaKey) return;
  const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
  if (step || e.key === "Home" || e.key === "End") {
    e.preventDefault();
    const ins = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input[name="sp-model"]')].filter((x) => !x.disabled);
    const i = ins.indexOf(input);
    const j = e.key === "Home" ? 0 : e.key === "End" ? ins.length - 1 : Math.max(0, Math.min(ins.length - 1, i + step!));
    if (ins[j]) { ins[j].focus(); ins[j].scrollIntoView?.({ block: "nearest" }); }
  } else if (e.key === "Enter") { e.preventDefault(); if (!input.checked) input.click(); }
}

function Tags({ m }: { m: any }) {
  const t = useT();
  return (
    <span className="pv-tags">
      {m.needsSignIn ? <span className="tag warn">{t("prov.needs_sign_in")}</span> : null}
      {m.contextWindow ? <span className="tag">{L().fmtContext(m.contextWindow)}</span> : null}
      {m.vision ? <span className="tag">{t("pv.tag.vision")}</span> : null}
      {m.reasoning ? <span className="tag">{t("pv.tag.reasoning")}</span> : null}
      {L().hasCodeTag(m) ? <span className="tag">{t("model.tag.codeMode")}</span> : null}
    </span>
  );
}
function ModelRow({ value, label, sub, on, locked, m, pick }: { value: string; label: string; sub: string; on: boolean; locked: boolean; m?: any; pick: (v: string) => void }) {
  return (
    <label className={on ? (locked ? "pv-model selected locked" : "pv-model selected") : locked ? "pv-model locked" : "pv-model"}>
      <input type="radio" name="sp-model" value={value} checked={on} disabled={locked} onChange={() => pick(value)} />
      <span className="pv-text"><span className="pv-name">{label}</span>{sub ? <span className="pv-id">{sub}</span> : null}</span>
      {m ? <Tags m={m} /> : null}
    </label>
  );
}

/** A project's default model list (Stage 2.4d): "Use the global default", GET /api/models' rows by provider, the levels. */
function ModelPanel({ p, query, setQuery }: { p: SpRow; query: string; setQuery: (q: string) => void }) {
  const t = useT();
  const x = lent(), rows: any[] = x.modelRows || [], locked = !!x.mePinned, d = p.defaultModel || null, def = x.meDefault;
  const cur = d ? L().modelKey(d.provider, d.modelId) : "";
  const keep: Set<string> = L().filterModelRows(rows, query);
  const pick = (v: string) => {
    if (!v) { void setProjectModel(p, { model: null }, "m:", locked); return; }
    const m = rows.find((r) => L().modelKey(r.provider, r.id) === v);
    if (!m) return;
    // keep the project's thinking level when the new model has it (else the default's level for that model applies)
    const lv = d && d.thinkingLevel;
    const k = lv && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.includes(lv);
    void setProjectModel(p, { provider: m.provider, modelId: m.id, ...(k ? { thinkingLevel: lv } : {}) }, `m:${v}`, locked);
  };
  const groups: ReactNode[] = [];
  for (const g of L().groupModelRows(rows, x.favoritesState) as { label: string; favorites?: boolean; models: any[] }[]) {
    const ms = g.models.filter((m) => keep.has(L().modelKey(m.provider, m.id)));
    if (!ms.length) continue;
    groups.push(
      <div key={g.label} className={g.favorites ? "pv-group fav" : "pv-group"} role="group" aria-label={g.label}>
        <div className="pv-group-h">{g.label}</div>
        {ms.map((m) => { const k = L().modelKey(m.provider, m.id); return <ModelRow key={k} value={k} label={m.name || m.id} sub={k} on={k === cur} locked={locked} m={m} pick={pick} />; })}
      </div>,
    );
  }
  const m = d && rows.find((r) => r.provider === d.provider && r.id === d.modelId);
  const levels: string[] = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  const level = (d && d.thinkingLevel) || "off";
  const q = query.trim();
  return (
    <div className="sp-models">
      <p className="field-hint">{t("project.model.hint")}</p>
      {locked ? <p className="pv-banner">{t("model.pinned", { model: def ? L().modelKey(def.provider, def.modelId) : "" })}</p> : null}
      <label className="search pv-search" hidden={rows.length <= 8}>
        <Icon name="search" />
        <input type="search" autoComplete="off" data-mq="1" placeholder={t("model.search")} aria-label={t("model.search")} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
      </label>
      <div className="pv-models sp-mlist" role="radiogroup" aria-label={t("project.model.label")} onKeyDown={modelKeys}>
        {!q ? <ModelRow value="" label={t("project.model.globalOption", { model: def ? L().modelRefLabel(def, rows) : t("model.unset") })} sub="" on={!d} locked={locked} pick={pick} /> : null}
        {groups}
        {!rows.length ? <p className="pv-empty">{x.modelsLoading ? "" : t("model.empty")}</p> : q && !keep.size ? <p className="pv-empty">{t("model.no_match", { query: q })}</p> : null}
      </div>
      {d && levels.length > 1 ? (
        <>
          <div className="pv-group-h">{t("model.thinking")}</div>
          <div className="seg st-seg sp-mthink" role="radiogroup" aria-label={t("model.thinking")} onKeyDown={radioKeys}>
            {levels.map((lv, i) => (
              <button key={lv} type="button" className="seg-btn" role="radio" data-plevel={lv} aria-checked={lv === level} tabIndex={lv === level || (!levels.includes(level) && i === 0) ? 0 : -1} disabled={locked}
                onClick={() => { if (lv !== level) void setProjectModel(p, { provider: d.provider, modelId: d.modelId, thinkingLevel: lv }, `l:${lv}`, locked); }}>{L().thinkingLabel(lv)}</button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** The name, renamed in place: the stored name ("" = automatic: the folder name, the placeholder). */
function Rename({ p }: { p: SpRow }) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null), done = useRef(false);
  const old = String(p.name || "");
  useLayoutEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const end = async (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    const input = ref.current!;
    const name = L().normalizeTitle(input.value);
    try { if (commit && name !== old) await renameProject(p, name); } finally {
      const back = document.activeElement === input || document.activeElement === document.body;
      sp.setState({ edit: null });
      if (back) spFocus(p.id, "rename");
    }
  };
  return (
    <input ref={ref} className="input sp-rename" defaultValue={old} placeholder={L().projectLabel({ ...p, name: "" })} maxLength={80} autoComplete="off" aria-label={t("settings.projects.nameLabel")}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); void end(true); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void end(false); }
      }}
      onBlur={() => void end(true)} />
  );
}

function Row({ p, complete, query, setQuery }: { p: SpRow; complete: boolean; query: string; setQuery: (q: string) => void }) {
  const t = useT();
  const s = useStore(sp, (x) => x);
  useStore(stores().me, (x) => x.me); // (the model line follows /api/me: the default, --model)
  const name = L().projectLabel(p), down = p.available === false;
  const c = p.sessions;
  const counts = c ? t("settings.projects.sessions", { active: Number(c.active) || 0, archived: Number(c.archived) || 0 }) : complete ? "" : t("settings.projects.countsUnknown");
  const st = p.defaultModel && p.defaultModelState && p.defaultModelState !== "ok";
  const colorName = p.colorAuto ? `${t("color.auto")} (${t(`color.${L().projectColor(p)}`)})` : t(`color.${L().projectColor(p)}`);
  const act = (a: string) => {
    if (a === "rename") { sp.setState({ color: null, model: null, edit: p.id }); setSpMsg(null); } // (an earlier "Saved" must not stay next to this edit)
    else if (a === "color") { const open = s.color === p.id ? null : p.id; sp.setState({ model: null, color: open }); spFocus(p.id, open ? `c:${p.colorAuto ? "" : p.color}` : "color"); }
    else if (a === "model") {
      const open = s.model === p.id ? null : p.id;
      sp.setState({ color: null, model: open });
      setQuery("");
      spFocus(p.id, open ? "m:" : "model");
      if (open) lent().loadModels?.().then(() => { if (sp.getState().model === p.id) spFocus(p.id, "m:"); }).catch(() => {});
    } else if (a === "remove") { sp.setState({ color: null, model: null }); void deleteProject(p, "settings"); }
  };
  const btn = (cls: string, icon: string, label: string, a: string, more: Record<string, unknown> = {}) => (
    <button type="button" className={cls} data-act={a} title={label} aria-label={label} onClick={() => act(a)} {...more}><Icon name={icon} /></button>
  );
  const colors: (string | null)[] = [null, ...L().PROJECT_COLORS];
  return (
    <div className={down ? "sp-row unavailable" : "sp-row"} role="listitem" data-project={p.id}>
      <div className="sp-main">
        <Sq p={p} cls="sp-sq" />
        <div className="sp-text">
          {s.edit === p.id ? <Rename p={p} /> : <button type="button" className="sp-name" data-act="rename" title={t("settings.projects.rename")} onClick={() => act("rename")}>{name}</button>}
          {/* (Stage 3.9f) a remote one: "devbox:~/proj" */}
          <span className="sp-path" title={p.host ? L().projectPlace(p) : p.path}>{p.host ? <Icon name="remote" cls="sp-remote" /> : null}{p.host ? L().projectPlace(p) : p.path}</span>
          <span className="sp-meta">
            {counts ? <><span>{counts}</span><span className="sp-dot">·</span></> : null}
            <span className={down ? "sp-status bad" : "sp-status ok"}>{down ? L().projectReasonText(p) : t("settings.projects.available")}</span>
          </span>
          <span className={st ? "sp-model warn" : "sp-model"}>{t("project.model.current", { model: L().projectModelText(p, lent().modelRows) })}</span>
        </div>
        <div className="sp-actions">
          <button type="button" className="btn btn-sm btn-ghost sp-color" data-act="color" aria-expanded={s.color === p.id} title={t("settings.projects.colorOf", { color: colorName })} aria-label={t("settings.projects.colorOf", { color: colorName })} onClick={() => act("color")}>
            <Sq p={p} /><span className="sp-color-name">{t("settings.projects.color")}</span>
          </button>
          {btn("icon-btn sp-mbtn", "sparkle", t("project.model.label"), "model", { "aria-expanded": s.model === p.id })}
          {btn("icon-btn", "pencil", t("settings.projects.rename"), "rename")}
          {btn("icon-btn sp-remove", "trash", t("project.delete"), "remove")}
        </div>
      </div>
      {s.color === p.id ? (
        <div className="sp-palette" role="radiogroup" aria-label={t("settings.projects.color")} onKeyDown={radioKeys}>
          {colors.map((col) => {
            const on = col === null ? !!p.colorAuto : !p.colorAuto && p.color === col;
            const label = col ? t(`color.${col}`) : t("color.auto");
            return (
              <button key={col || ""} type="button" className="sp-swatch" role="radio" data-color-opt={col || ""} title={label} aria-label={label} aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => void recolorProject(p, col)}>
                {col ? <Sq p={{ color: col }} /> : <span className="sp-auto">{t("color.auto")}</span>}
              </button>
            );
          })}
        </div>
      ) : null}
      {s.model === p.id ? <ModelPanel p={p} query={query} setQuery={setQuery} /> : null}
    </div>
  );
}

/** The control `f.act` names in row `f.id` (app.js renderSettingsProjects' focus). */
function focusTarget(list: HTMLElement, f: { id: string; act: string }): HTMLElement | null {
  const r = [...list.querySelectorAll<HTMLElement>(".sp-row")].find((x) => x.dataset.project === f.id);
  if (!r) return null;
  const a = f.act || "";
  if (a.startsWith("c:")) return [...r.querySelectorAll<HTMLElement>(".sp-swatch")].find((b) => `c:${b.dataset.colorOpt}` === a) ?? null;
  if (a.startsWith("m:")) {
    const ins = [...r.querySelectorAll<HTMLInputElement>('input[name="sp-model"]')];
    return ins.find((i) => (a === "m:" ? i.checked : `m:${i.value}` === a)) || ins[0] || r.querySelector('[data-act="model"]');
  }
  if (a.startsWith("l:")) return [...r.querySelectorAll<HTMLElement>("[data-plevel]")].find((b) => `l:${b.dataset.plevel}` === a) || r.querySelector('[data-act="model"]');
  if (a === "q:") return r.querySelector("[data-mq]");
  return r.querySelector(`[data-act="${CSS.escape(a || "rename")}"]`);
}

export default function ProjectsPane() {
  const t = useT();
  const shown = usePaneShown("projects");
  const s = useStore(sp, (x) => x);
  const projects = useStore(stores().list, (x) => x.projects) as SpRow[];
  const unreadable = useStore(stores().list, (x) => x.projectsUnreadable);
  const list = useRef<HTMLDivElement>(null);
  const setQuery = (q: string) => sp.setState({ query: q });
  useLayoutEffect(() => { if (shown) void loadSettingsProjects(); }, [shown]);
  const rows = s.rows || projects;
  // the control a change named gets the keyboard once it is drawn (a row still loading: when it comes)
  const focused = useRef(0);
  useLayoutEffect(() => {
    const f = s.focus, l = list.current;
    if (!f || !l || focused.current === f.n) return;
    const n = focusTarget(l, f);
    if (n) { focused.current = f.n; n.focus(); }
  }, [s.focus, rows]);
  const msg = s.msg ? { text: s.msg.fn(), kind: s.msg.kind } : unreadable ? { text: t("err.projects_unreadable"), kind: "warn" } : null;
  const parts = slotList<{ args: unknown[] }>("settingsProjects");
  const part = (c: (typeof parts)[number], i: number) => <c.Component key={c.id ?? i} args={[]} />;
  // Esc in a row closes its palette / model list (not settings); in the model search, a typed query is cleared first
  const keyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.nativeEvent.isComposing || e.keyCode === 229) return;
    const r = (e.target as HTMLElement).closest<HTMLElement>(".sp-row"), st = sp.getState();
    if (!r || !(st.color || st.model)) return;
    e.preventDefault(); e.stopPropagation();
    if ((e.target as HTMLElement).dataset.mq && st.query) { setQuery(""); return; }
    const was = st.model ? "model" : "color";
    sp.setState({ color: null, model: null });
    spFocus(r.dataset.project!, was);
  };
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.projects.lede")}</p>
      <div className="sp-tools"><button id="sp-add" type="button" className="btn btn-primary" onClick={() => bridged("openPicker", "add")}><Icon name="folder-plus" /><span>{t("settings.projects.add")}</span></button></div>
      <MsgLine id="sp-msg" msg={msg} />
      {parts.filter((c) => c.order < 20).map(part)}
      <div ref={list} id="sp-list" className="sp-list" role="list" aria-label={t("settings.projects.list")} onKeyDown={keyDown}>
        {rows.map((p) => <Row key={p.id} p={p} complete={s.complete} query={s.query} setQuery={setQuery} />)}
      </div>
      {parts.filter((c) => c.order >= 20).map(part)}
    </div>
  );
}
