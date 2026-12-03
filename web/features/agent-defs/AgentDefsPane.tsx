// Settings > Agent definitions (Stage 3.9l, D174; React since Stage 8.2i, the settings tab shape D417). Drawn inside
// index.html's <section id="st-agent-defs"> as #sag-col with the ids, classes, data-ui-key, ARIA and texts of the
// vanilla tab it replaces: a list of cards (name, description, chips; edit, duplicate, delete; a project's view also
// lists the global ones it does not shadow, each with "Copy to the project") or one definition's editor (name,
// description, model, tools, thinking lowest first and only the model's levels, who may start it, what a call may not
// replace, the instructions, the file as it will be written) with its bar Delete / Cancel / Save. The two pickers are
// app.d/mcp.js's mcpSelect (a vanilla listbox other fragments share), drawn into a host element. Text only.
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { legacy, pageLib } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput, UiSeg } from "../../ui/controls.tsx";
import { agClose, agDelete, agFileText, agFetch, agLevels, agModelLabel, agOpen, agSave, agStore, draft, pickScope, setFileOpen, setScope, TAB, type Draft } from "./store.ts";

type T = ReturnType<typeof useT>;
type Opt = { value?: string; label?: string; hint?: string; icon?: string; sep?: boolean; caption?: string };

/**
 * app.d/mcp.js's mcpSelect (a listbox button) in a host element: built again when what it shows changes; a trigger
 * that had the focus gives it to the new one (its pick closes the listbox and focuses the trigger first).
 */
function VSelect(p: { uiKey: string; label: string; name?: string; options: Opt[]; value: string; onPick: (v: string) => void; disabled?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const pick = useRef(p.onPick);
  pick.current = p.onPick;
  const sig = JSON.stringify([p.uiKey, p.label, p.name, p.options, p.value, !!p.disabled]);
  useLayoutEffect(() => {
    const box = host.current, make = legacy().mcpSelect as ((o: object) => HTMLElement) | undefined;
    if (!box || !make) return;
    const had = !!document.activeElement && box.contains(document.activeElement);
    box.replaceChildren(make({ key: p.uiKey, label: p.label, name: p.name, options: p.options, value: p.value, onPick: (v: string) => pick.current(v), disabled: p.disabled }));
    if (had) box.querySelector<HTMLElement>("button")?.focus();
  }, [sig]);
  return <div className="ag-select-host" ref={host} />;
}

function Btn({ cls, icon, label, onClick, uiKey, busy, iconCls }: { cls: string; icon?: string; label: string; onClick: () => void; uiKey?: string; busy: boolean; iconCls?: string }) {
  return <button className={`btn ${cls}`} type="button" data-ui-key={uiKey} disabled={busy} onClick={onClick}>{icon ? <Icon name={icon} cls={iconCls} /> : null}<span>{label}</span></button>;
}
function IconBtn({ icon, label, onClick, uiKey, busy }: { icon: string; label: string; onClick: () => void; uiKey: string; busy: boolean }) {
  return <button className="icon-btn" type="button" aria-label={label} title={label} data-ui-key={uiKey} disabled={busy} onClick={onClick}><Icon name={icon} /></button>;
}
function Field({ label, hint, children, cls = "field" }: { label: string; hint?: string; children: ReactNode; cls?: string }) {
  return <div className={cls}><span className="field-label">{label}</span>{children}{hint ? <span className="field-hint">{hint}</span> : null}</div>;
}
const CHIP_ICON: Record<string, string> = { model: "box", "model-parent": "box", ro: "lock", "ro-locked": "lock", all: "wrench", lock: "lock" };

function Chips({ d, t }: { d: any; t: T }) {
  return (
    <div className="ag-chips">
      {pageLib().agentChips(d).map(([kind, key, params]: [string, string, any], i: number) => {
        const ic = kind === "use" ? (d.use.length === 2 ? "users" : "sparkle") : CHIP_ICON[kind];
        const text = kind === "model" ? agModelLabel(params.model) : kind === "thinking" ? t(key, { level: pageLib().thinkingLabel(params.level) }) : t(key, params);
        return <span key={i} className={`ag-chip ag-chip-${kind}`} title={kind === "model" ? params.model : undefined}>{ic ? <Icon name={ic} /> : null}<span>{text}</span></span>;
      })}
    </div>
  );
}
function Card({ d, own, shadows, busy, t }: { d: any; own: boolean; shadows?: boolean; busy: boolean; t: T }) {
  return (
    <article className={`card st-card ag-card${own ? "" : " ag-inherited"}`} data-agent={d.name}>
      <div className="ag-card-head">
        <b className="ag-name">{d.name}</b>
        {shadows ? <span className="badge badge-warning">{t("agents.shadows", { name: d.name })}</span> : null}
        {!own && d.shadowed ? <span className="badge badge-muted">{t("agents.shadowed")}</span> : null}
        <span className="grow" />
        {own ? (
          <>
            <Btn cls="btn-sm btn-outline" icon="pencil" label={t("agents.edit")} onClick={() => agOpen(d)} uiKey={`ag-edit:${d.name}`} busy={busy} />
            <IconBtn icon="copy" label={t("agents.duplicate", { name: d.name })} onClick={() => agOpen(d, true)} uiKey={`ag-dup:${d.name}`} busy={busy} />
            <IconBtn icon="trash" label={t("agents.deleteNamed", { name: d.name })} onClick={() => void agDelete(d.name)} uiKey={`ag-del:${d.name}`} busy={busy} />
          </>
        ) : <Btn cls="btn-sm btn-ghost" icon="copy" label={t("agents.copyToProject")} onClick={() => agOpen(d, true, true)} uiKey={`ag-copy:${d.name}`} busy={busy} />}
      </div>
      <p className="ag-desc">{d.description}</p>
      <Chips d={d} t={t} />
    </article>
  );
}

function List({ t }: { t: T }) {
  const s = useStore(agStore, (x) => x);
  const scope = s.scope || "global", data = s.data, busy = s.busy;
  const projects = (legacy().projects?.() ?? []) as { id: string; path?: string }[];
  const L = pageLib();
  const options: Opt[] = [{ value: "", label: t("agents.scope.global"), hint: t("agents.scope.globalHint"), icon: "globe" }];
  if (projects.length) options.push({ sep: true }, { caption: t("agents.scope.projects") });
  for (const p of projects) options.push({ value: p.id, label: L.projectLabel(p), hint: p.path ? L.displayPath(p.path) : "", icon: "folder" });
  const shadows = new Set<string>(data ? data.inherited.map((d: any) => d.name) : []);
  return (
    <>
      <div className="ag-head">
        <div className="ag-head-text"><h3 className="card-title">{t("agents.title")}</h3><p className="field-hint">{t("agents.lede")}</p></div>
        <VSelect uiKey="ag-scope" label={t("agents.view")} options={options} value={scope === "global" ? "" : scope} onPick={(v) => setScope(v || "global")} />
        <Btn cls="btn-primary" icon="plus" label={t("agents.add")} onClick={() => agOpen(null)} uiKey="ag-add" busy={busy} />
      </div>
      {data ? <p className="ag-where"><Icon name="file" /><code>{data.where}</code><span>{t(scope === "global" ? "agents.whereGlobal" : "agents.whereProject", { count: data.defs.length })}</span></p> : null}
      <p className={`pv-meta ${s.msg ? s.msg.kind || "" : ""}`.trim()} role="status" id="sag-msg" hidden={!s.msg}>{s.msg ? s.msg.fn() : ""}</p>
      {!data ? <p className="field-hint">{t(s.loadFailed ? "agents.loadFailed" : "agents.loading")}</p> : (
        <>
          <div className="ag-list">
            {!data.defs.length ? <p className="field-hint ag-empty">{t(scope === "global" ? "agents.noneGlobal" : "agents.noneProject")}</p> : null}
            {data.defs.map((d: any) => <Card key={`own:${d.name}`} d={d} own shadows={scope !== "global" && shadows.has(d.name)} busy={busy} t={t} />)}
            {data.broken.map((b: any) => (
              <article key={`broken:${b.file}`} className="card st-card ag-card ag-broken">
                <div className="ag-card-head"><Icon name="triangle-alert" /><b className="ag-name">{b.file}</b><span className="badge badge-danger">{t("agents.broken")}</span></div>
                <p className="ag-desc">{b.error}</p>
              </article>
            ))}
            {data.truncated ? <p className="field-hint">{t("agents.truncated")}</p> : null}
          </div>
          {scope !== "global" ? (
            <>
              <h4 className="ag-sub">{t("agents.inherited")}<small>{t("agents.inheritedHint")}</small></h4>
              <div className="ag-list">
                {!data.inherited.length ? <p className="field-hint ag-empty">{t("agents.noneGlobal")}</p> : null}
                {data.inherited.map((d: any) => <Card key={`inh:${d.name}`} d={d} own={false} busy={busy} t={t} />)}
              </div>
            </>
          ) : null}
        </>
      )}
    </>
  );
}

const USES = ["subagent", "team"], LOCKS = ["model", "thinking", "toolset", "instructions"];

function Editor({ t }: { t: T }) {
  const s = useStore(agStore, (x) => x);
  const locale = useLocale();
  const e = s.edit!, d = e.d, busy = s.busy, data = s.data, L = pageLib();
  const where = data ? data.where : "";
  const problem: string | null = L.agentDraftProblem(d);
  const allowed = s.allowed || [];
  const keys = [...allowed];
  if (d.model && !keys.includes(d.model)) keys.push(d.model);
  const mopts: Opt[] = [{ value: "", label: t("agents.parentModel"), hint: t("agents.parentModelHint"), icon: "box" }];
  if (keys.length) mopts.push({ sep: true }, { caption: t("agents.allowedModels") });
  for (const k of keys) mopts.push({ value: k, label: agModelLabel(k), hint: allowed.includes(k) ? k : t("agents.notAllowed", { model: k }), icon: "box" });
  const levels = agLevels(d);
  const toggle = (list: string[], all: string[], x: string, on: boolean) => all.filter((y) => (y === x ? on : list.includes(y)));
  const set = (patch: Partial<Draft>) => draft(patch);
  return (
    <>
      <div className="ag-edit-top">
        <Btn cls="btn-ghost btn-sm" icon="chevron" iconCls="ag-back" label={t("agents.title")} onClick={agClose} uiKey="ag-back" busy={busy} />
        <span className="grow" />
        <span className="ag-path"><Icon name="folder" /><code>{`${where}/${d.name.trim() || "…"}.md`}</code></span>
      </div>
      <p className="pv-meta error ag-problem" hidden={!problem && !e.msg}>{problem ? t(problem) : e.msg ? e.msg() : ""}</p>
      <section className="card st-card ag-form">
        <div className="ag-grid2">
          <Field label={t("agents.name")} hint={t("agents.nameHint")}><UiInput uiKey="ag-name" value={d.name} mono label={t("agents.name")} onInput={(v) => set({ name: v })} disabled={busy} /></Field>
          <Field label={t("agents.description")} hint={t("agents.descriptionHint")}><UiInput uiKey="ag-desc" value={d.description} label={t("agents.description")} onInput={(v) => set({ description: v })} disabled={busy} /></Field>
        </div>
        <div className="ag-grid2">
          <Field label={t("agents.model")} hint={t(keys.length ? "agents.modelHint" : "agents.modelHintNone")}>
            <VSelect uiKey="ag-model" label="" name={t("agents.model")} options={mopts} value={d.model} disabled={busy}
              onPick={(v) => { const next = { ...d, model: v }; set({ model: v, ...(d.thinking && !agLevels(next).includes(d.thinking) ? { thinking: "" } : {}) }); }} />
          </Field>
          <Field label={t("agents.tools")} hint={t("agents.toolsHint")}>
            <UiSeg uiKey="ag-toolset" label={t("agents.tools")} choices={[["all", t("agents.allTools")], ["read-only", t("agents.readOnly")]]} value={d.toolset} onPick={(v) => set({ toolset: v })} disabled={busy} />
          </Field>
        </div>
        <Field label={t("agents.thinking")} hint={t("agents.thinkingHint")}>
          <UiSeg uiKey="ag-thinking" cls="ag-think" label={t("agents.thinking")} choices={[["", t("agents.sameAsParent")], ...levels.map((l) => [l, L.thinkingLabel(l)] as [string, string])]} value={levels.includes(d.thinking) ? d.thinking : ""} onPick={(v) => set({ thinking: v })} disabled={busy} />
        </Field>
        <div className="ag-grid2">
          <Field label={t("agents.uses")}><div className="ag-checks">{USES.map((u) => <UiCheck key={u} uiKey={`ag-use:${u}`} label={t(`agents.use.${u}`)} checked={d.use.includes(u)} onChange={(on) => set({ use: toggle(d.use, USES, u, on) })} disabled={busy} />)}</div></Field>
          <Field label={t("agents.locks")} hint={t("agents.locksHint")}><div className="ag-checks">{LOCKS.map((l) => <UiCheck key={l} uiKey={`ag-lock:${l}`} label={t(`agents.lock.${l}`)} checked={d.lock.includes(l)} onChange={(on) => set({ lock: toggle(d.lock, LOCKS, l, on) })} disabled={busy} />)}</div></Field>
        </div>
        <div className="field">
          <div className="ag-label-row"><span className="field-label">{t("agents.instructions")}</span><span className="grow" /><span className="field-hint">{t("agents.chars", { n: d.instructions.length.toLocaleString(locale) })}</span></div>
          <textarea className="ag-ta" value={d.instructions} spellCheck={false} maxLength={data ? data.limits.instructions : 32000} data-ui-key="ag-instructions" aria-label={t("agents.instructions")} disabled={busy} onChange={(ev) => set({ instructions: ev.currentTarget.value })} />
          <span className="field-hint">{t("agents.instructionsHint")}</span>
        </div>
        <details className="ag-file" open={e.fileOpen} onToggle={(ev) => setFileOpen((ev.currentTarget as HTMLDetailsElement).open)}>
          <summary><Icon name="chevron" /><span>{t("agents.asFile")}</span></summary>
          <pre className="ag-file-text">{agFileText(d)}</pre>
        </details>
      </section>
      <div className="ag-actions">
        {!e.fresh ? <Btn cls="btn-ghost" icon="trash" label={t("agents.delete")} onClick={() => void agDelete(e.was)} uiKey="ag-delete" busy={busy} /> : null}
        <span className="grow" />
        <Btn cls="btn-outline" label={t("agents.cancel")} onClick={agClose} uiKey="ag-cancel" busy={busy} />
        <button className="btn btn-primary" type="button" data-ui-key="ag-save" disabled={busy || !!problem} onClick={() => void agSave()}><span>{t("agents.save")}</span></button>
      </div>
    </>
  );
}

export default function AgentDefsPane() {
  const t = useT();
  const shown = usePaneShown(TAB);
  const editing = useStore(agStore, (s) => !!s.edit);
  const focus = useStore(agStore, (s) => s.focus);
  const busy = useStore(agStore, (s) => s.busy);
  useStore(agStore, (s) => s.models); // (app.js's model rows came: labels and levels again)
  const col = useRef<HTMLDivElement>(null);
  // each showing (and a catch-up on focus): the view's definitions
  useEffect(() => { if (shown) { pickScope(); void agFetch(); } }, [shown]);
  // what an action names gets the focus once drawn (the editor's name, the card edited, New agent)
  useEffect(() => {
    if (!focus || busy) return;
    agStore.setState({ focus: null });
    col.current?.querySelector<HTMLElement>(`[data-ui-key="${CSS.escape(focus)}"]`)?.focus();
  }, [focus, busy, editing]);
  return <div id="sag-col" className="pv-col sag-col" ref={col}>{editing ? <Editor t={t} /> : <List t={t} />}</div>;
}
