// The design canvas's System view (Stage 4.2d, D201; after pi-pocket (MIT) 0.27.0's System view, a smaller one; React
// since Stage 8.3k — this file is its lazy chunk): the project's design system in the board's place. Sections with
// their counts: Colors (a swatch, the variable, the value in the chosen mode — its alias, "same as default" — and the
// contrast badge), Type (a sample line), Borders (Stage 4.6d), Spacing & sizes (a bar for px / rem), Shadows, Motion,
// Problems and Guidelines (guidelines.md as plain text). A mode seg when there is more than one mode.
// Edit mode (Stage 4.5d, D211; 4.6c, D214; 4.6d, D215): with the design switch on, a field under each token for its
// value in the chosen mode (a color: its text and the native color input; a weight or a stroke style: a list; a
// composite: a field per member), each change shown at once (lib designEditPreview), Undo, a row's ↺, Discard all,
// Save; Add token, Rename, Remove. Resync (Stage 4.7t, D232) shows a panel under the head. A folder without a system
// shows what one is and Ask Pi to scan.
// The samples under the app's CSP: no style attribute; each sample is a .dss-p[data-dss-i] whose one property the
// view's constructable stylesheet sets (store.ts paint, from lib designSystemSheet's checked rows). Every token's text
// reaches the DOM as text, never as markup.
import { useLayoutEffect, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput, UiSeg } from "../../ui/controls.tsx";
import { Listbox } from "../../ui/listbox.tsx";
import { dirtyOf, focus, input, modeName, onClick, onKey, partInput, partsNow } from "./actions.ts";
import { bump, dss, memOf, paint, type Edit, type Resync, type SysState } from "./store.ts";
import { DESIGN_EDIT_EXAMPLES, DESIGN_EDIT_STROKES, DESIGN_EDIT_TYPES, DESIGN_EDIT_WEIGHTS, designContrastBadge, designEditKey, designEditText, designIssueText, designResolve, designSystemGroups, designSystemMode, designSystemModes, designTokenValue } from "../../lib/design-system.ts";
import { designColorHex, designEditCount, designEditPreview, designEditPut, designEditValueOf, designResyncEmpty } from "../../lib/design-system-ops.ts";

/** A button of the canvas (web/features/design/Canvas.tsx Btn): its icon, text, data-act and label. */
function Btn({ cls, icon, text, act, label, disabled, id, k }: { cls: string; icon?: string; text?: string; act: string; label?: string; disabled?: boolean; id?: string; k?: string }) {
  return (
    <button type="button" className={cls} data-act={act} data-id={id} data-key={k} aria-label={label} title={label} disabled={disabled}>
      {icon ? <Icon name={icon} /> : null}
      {text ? <span>{text}</span> : null}
    </button>
  );
}

type PaintRow = { i: number; kind: string; css: string; id: string };
/** The sample's kind of a token in section `sec` (none: no sample). */
function kindOf(sec: string, tok: any): string | null {
  if (sec === "colors") return tok.type === "gradient" ? "gradient" : "swatch";
  if (sec === "type") return tok.type === "fontWeight" ? "weight" : tok.type === "typography" ? "font" : "family";
  if (sec === "borders") return tok.type === "border" ? "border" : "stroke";
  if (sec === "space") return tok.type === "dimension" ? "bar" : null;
  if (sec === "shadows") return "shadow";
  return null;
}

/** The view of session `sid`'s system (`on`: the design switch as the canvas last heard). */
export default function SystemView({ sid, on }: { sid: string; on: boolean }) {
  const st = useStore(dss, (s) => (s.sid === sid ? s.state : undefined));
  useStore(dss, (s) => s.tick);
  // (the focus a step asked for, once it is drawn)
  useLayoutEffect(() => {
    if (focus.next === null) return;
    const n = document.querySelector<HTMLInputElement>(focus.next);
    const select = focus.select;
    focus.next = null;
    focus.select = false;
    if (!n) return;
    n.focus({ preventScroll: true });
    if (select && typeof n.select === "function") n.select();
    if (n.closest("#dss .dss-tok")) n.scrollIntoView?.({ block: "nearest" });
  });
  if (st === undefined) return null;
  if (!st) return <Blank sid={sid} on={on} />;
  return <Full sid={sid} on={on} st={st} />;
}

/** (Stage 4.6c, D214) A folder without a design system: what one is and the way to one (the switch off: the way to turn it on). */
function Blank({ sid, on }: { sid: string; on: boolean }) {
  const t = useT();
  useLayoutEffect(() => { paint([]); });
  return (
    <div className="dss dss-blank" id="dss" data-edit="off" onClick={(e) => onClick(sid, false, e)}>
      <div className="dss-head"><div className="dss-title"><h2>{t("design.sys.title")}</h2><span className="dss-sub">.pi/design</span></div></div>
      <div className="dss-empty">
        <Icon name="sparkle" cls="dss-empty-mark" />
        <p className="dss-empty-none">{t("design.sys.none")}</p>
        <p className="dsn-hint">{t("design.sys.scan.hint")}</p>
        {on ? (
          <><Btn cls="btn btn-primary dss-scan" icon="sparkle" text={t("design.sys.scan.ask")} act="dss-scan" /><p className="dsn-hint">{t("design.sys.scan.note")}</p></>
        ) : (
          // (its data-act "switch" is the canvas's: web/features/design's click on #design closes it and opens the switch)
          <><p className="dsn-hint">{t("design.sys.scan.off")}</p><Btn cls="btn btn-sm btn-outline" icon="puzzle" text={t("design.openSwitch")} act="switch" /></>
        )}
      </div>
    </div>
  );
}

function Full({ sid, on, st }: { sid: string; on: boolean; st: SysState }) {
  const t = useT();
  const m = memOf(sid);
  const ed = m.edit && m.edit.state && m.edit.state.system ? m.edit : null;
  const canEdit = !!(on && st.base);
  const from = ed ? ed.state.system : st.system, shown = ed ? designEditPreview(from, ed) : st.system;
  const mode: string = designSystemMode(from, m.mode);
  const modes: string[] = designSystemModes(from);
  const resync = ed || !canEdit ? null : m.resync;
  // (the memory as drawn: an edit without its state goes, the mode chosen, no resync panel while editing or read-only)
  useLayoutEffect(() => {
    if (!ed) m.edit = null;
    m.mode = mode;
    if (!resync) m.resync = null;
  });
  const rows: PaintRow[] = [];
  const dirty = ed ? dirtyOf(ed) : new Set<string>();
  const sections: ReactNode[] = [];
  for (const g of designSystemGroups(shown) as { key: string; tokens: any[] }[]) {
    if (!g.tokens.length) continue;
    const toks = g.tokens.map((tok) => {
      const v = designTokenValue(shown, tok, mode);
      const kind = kindOf(g.key, tok);
      let i: number | null = null;
      if (kind) { i = rows.length; rows.push({ i, kind, css: v.resolved, id: tok.id || tok.name }); }
      return <Token key={tok.id || tok.name} sid={sid} sys={shown} tok={tok} v={v} mode={mode} sec={g.key} paintI={i} ed={ed} dirty={dirty} />;
    });
    sections.push(<Section key={g.key} k={g.key} count={g.tokens.length}><div className={`dss-list dss-${g.key}`}>{toks}</div></Section>);
  }
  useLayoutEffect(() => { paint(rows); });
  const errs: any[] = Array.isArray(from.errors) ? from.errors : [], warns: any[] = Array.isArray(from.warnings) ? from.warnings : [];
  return (
    <div className="dss" id="dss" data-mode={mode} data-edit={ed ? "on" : "off"} onClick={(e) => onClick(sid, canEdit, e)} onKeyDown={(e) => onKey(sid, e)}>
      <div className="dss-head">
        <div className="dss-title"><h2>{t("design.sys.title")}</h2><span className="dss-sub">{t("design.sys.sub", { count: from.tokens.length, modes: modes.length })}</span></div>
        {modes.length > 1 ? <UiSeg uiKey="dss-mode" label={t("design.sys.mode")} choices={modes.map((k) => [k, modeName(k)] as [string, string])} value={mode} onPick={(k) => { m.mode = k; if (m.edit) m.edit.open = null; bump(); }} /> : null}
        {!ed && canEdit ? (
          <>
            <Btn cls="btn btn-sm btn-outline dse-start" icon="pencil" text={t("design.sys.edit.start")} act="dse-edit" />
            <Btn cls="btn btn-sm btn-outline dss-resync-btn" icon="rotate-ccw" text={t("design.sys.resync.start")} act="dss-resync" label={t("design.sys.resync.hint")} />
          </>
        ) : null}
      </div>
      {resync ? <ResyncPanel r={resync} /> : null}
      {ed ? (
        <>
          <Bar ed={ed} mode={mode} />
          <p className="dsn-hint dse-help">{t("design.sys.edit.help", { mode: modeName(mode) })}</p>
          {ed.adding ? <AddForm sid={sid} ed={ed} from={from} /> : null}
        </>
      ) : <p className="dsn-hint dss-ro">{t(canEdit ? "design.sys.editHint" : "design.sys.readOnly")}</p>}
      {sections}
      <Section k="problems" count={errs.length + warns.length}>
        <ul className="dss-problems">
          {([["error", errs], ["warning", warns]] as [string, any[]][]).flatMap(([kind, list]) => list.map((x, i) => (
            <li key={`${kind}${i}`} className={`dss-issue ${kind}`}><b>{t(`design.sys.${kind}`)}</b><span>{designIssueText(x)}</span></li>
          )))}
          {!errs.length && !warns.length ? <li className="dss-issue none">{t("design.sys.noProblems")}</li> : null}
          {from.skipped ? <li className="dss-issue none">{t("design.sys.skipped", { count: from.skipped })}</li> : null}
        </ul>
      </Section>
      {typeof from.guidelines === "string" && from.guidelines.trim() ? <Section k="guidelines" count={null}><pre className="dss-guide">{from.guidelines}</pre></Section> : null}
    </div>
  );
}

/** A section: its heading with the count, then its body. */
function Section({ k, count, children }: { k: string; count: number | null; children: ReactNode }) {
  const t = useT();
  return (
    <section className="dss-sec" data-sec={k}>
      <h3 className="dss-h">{t(`design.sys.${k}`)}{count !== null ? <span className="dss-n">{String(count)}</span> : null}</h3>
      {children}
    </section>
  );
}

/** One token's row: its sample (painted), its variable, its value in `mode` and what goes with it; editing: its field. */
function Token({ sid, sys, tok, v, mode, sec, paintI, ed, dirty }: { sid: string; sys: any; tok: any; v: any; mode: string; sec: string; paintI: number | null; ed: Edit | null; dirty: Set<string> }) {
  const t = useT();
  const id: string = tok.id || tok.name;
  const p = paintI === null ? {} : { "data-dss-i": String(paintI) };
  const pc = (cls: string) => `${cls} dss-p`;
  let sample: ReactNode = null, after: ReactNode = null;
  if (sec === "colors") sample = <div className={tok.type === "gradient" ? "dss-sw dss-grad" : "dss-sw"}><div className={pc("dss-swc")} {...p} /></div>;
  else if (sec === "type") sample = <div className={pc("dss-sample")} {...p}>{t("design.sys.sample")}</div>;
  else if (sec === "borders") sample = <div className={pc(tok.type === "border" ? "dss-border" : "dss-stroke")} {...p} />;
  else if (sec === "shadows") sample = <div className={pc("dss-shadow")} {...p} />;
  else if (sec === "space" && tok.type === "dimension") after = <div className="dss-track"><div className={pc("dss-bar")} {...p} /></div>;
  const key = ed ? designEditKey(mode, id) : "";
  const cls = `dss-tok dss-t-${sec}${tok.type === "gradient" ? " dss-wide" : ""}${ed && (dirty.has(key) || dirty.has(`op:${id}`)) ? " dse-changed" : ""}${ed && ed.bad.has(key) ? " dse-bad" : ""}${ed && tok.removed ? " dse-removed" : ""}`;
  const badge = sec === "colors" ? designContrastBadge(tok, mode) : null;
  return (
    <div className={cls} data-token={tok.name}>
      {sample}
      <div className="dss-info">
        <div className="dss-name">
          <code className="dss-var">{tok.cssVar}</code>
          {tok.added ? <span className="dse-chip">{t("design.sys.edit.added")}</span> : null}
          {tok.removed ? <span className="dse-chip dse-chip-gone">{t("design.sys.edit.removed")}</span> : null}
          {tok.was ? <span className="dse-chip">{t("design.sys.edit.was", { name: tok.was })}</span> : null}
          {ed && !tok.removed ? (
            <span className="dse-tools">
              <Btn cls="icon-btn dse-rename" icon="pencil" act="dse-rename" label={t("design.sys.edit.rename", { name: tok.name })} id={id} disabled={ed.saving} />
              <Btn cls="icon-btn dse-remove" icon="trash" act="dse-remove" label={t("design.sys.edit.remove", { name: tok.name })} id={id} disabled={ed.saving} />
            </span>
          ) : null}
        </div>
        <div className="dss-vals">
          <div className="dss-val">
            <span className="dss-v">{v.alias ? t("design.sys.alias", { name: v.alias }) : v.css}</span>
            {/* (the value with its references resolved: an alias's, a composite's with references inside, Stage 4.6d) */}
            {v.resolved && (v.alias || v.resolved !== v.css) ? <span className="dss-res">{v.resolved}</span> : null}
            {v.same ? <span className="dss-same">{t("design.sys.same")}</span> : null}
          </div>
          {badge ? <span className="dss-badge" data-status={badge.status} title={t("design.sys.on", { name: tok.contrast.on })}>{badge.text}</span> : null}
        </div>
        {tok.description ? <div className="dss-desc">{tok.description}</div> : null}
      </div>
      {after}
      {ed && ed.renaming && ed.renaming.id === id && !tok.removed ? <RenameBox sid={sid} ed={ed} tok={tok} /> : null}
      {ed ? <Field ed={ed} tok={tok} mode={mode} sys={sys} /> : null}
    </div>
  );
}

/** The edit bar: how many changes, Add token, Undo, Discard all, Save, Done; a note, a refused save's problems. */
function Bar({ ed, mode }: { ed: Edit; mode: string }) {
  const t = useT();
  const n: number = designEditCount(ed);
  return (
    <div className="dse-bar" id="dse-bar" role="group" aria-label={t("design.sys.edit.bar")}>
      <span className="dse-status" role="status">{n ? t("design.sys.edit.count", { count: n }) : t("design.sys.edit.none", { mode: modeName(mode) })}</span>
      <div className="dse-acts">
        <BarBtn cls="btn btn-sm btn-outline dse-add-btn" icon="plus" text={t("design.sys.edit.add")} act="dse-add" off={!!ed.adding || ed.saving} />
        <BarBtn cls="btn btn-sm btn-ghost dse-undo" icon="rotate-ccw" text={t("design.sys.edit.undo")} act="dse-undo" off={!ed.changes.length || ed.saving} />
        <BarBtn cls="btn btn-sm btn-ghost dse-discard" icon="x" text={t("design.sys.edit.discard")} act="dse-discard" off={!ed.changes.length || ed.saving} />
        <BarBtn cls="btn btn-sm btn-primary dse-save" icon="check" text={t(ed.saving ? "design.sys.edit.saving" : "design.sys.edit.save")} act="dse-save" off={!n || ed.bad.size > 0 || ed.saving} title={ed.bad.size ? t("design.sys.edit.fix") : ""} />
        <BarBtn cls="btn btn-sm btn-outline dse-done" text={t("design.sys.edit.done")} act="dse-done" off={n > 0 || ed.saving} title={n ? t("design.sys.edit.doneHint") : ""} />
      </div>
      {ed.note ? <p className="dse-note" role="alert">{ed.note}</p> : null}
      {ed.problems.length ? (
        <div className="dse-problems" role="alert">
          <p>{t("design.sys.edit.problems")}</p>
          <ul>{ed.problems.slice(0, 20).map((x, i) => <li key={i}>{designIssueText(x)}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}
function BarBtn({ cls, icon, text, act, off, title }: { cls: string; icon?: string; text: string; act: string; off: boolean; title?: string }) {
  return (
    <button type="button" className={cls} data-act={act} disabled={off} title={title || undefined}>
      {icon ? <Icon name={icon} /> : null}<span>{text}</span>
    </button>
  );
}

/** A native color input beside a field (its value the color the field's text resolves to). */
function ColorPick({ value, uiKey, label, disabled, onPick }: { value: string; uiKey: string; label: string; disabled: boolean; onPick: (hex: string) => void }) {
  return <input className="dse-color" type="color" value={value} data-ui-key={uiKey} aria-label={label} disabled={disabled} onChange={(e) => onPick(e.currentTarget.value)} />;
}

/** A token's field for its value in `mode` (a color: the text and the native color input; a weight, a stroke: a list; a composite: its members). */
function Field({ ed, tok, mode, sys }: { ed: Edit; tok: any; mode: string; sys: any }) {
  const t = useT();
  const id: string = tok.id || tok.name, key: string = designEditKey(mode, id), gone = !!tok.removed;
  const now = designEditValueOf(ed, key);
  const shownCss: string = (tok.modes[mode] || tok.modes.default || {}).css || "";
  const text: string = ed.text.has(key) ? ed.text.get(key)! : designEditText(tok.type, now.value, shownCss);
  const label = t("design.sys.edit.value", { name: tok.name, mode: modeName(mode) });
  // (a weight from the list; a reference stays text: {font.weight.bold})
  const ref = typeof now.value === "string" && /^\{.*\}$/.test(now.value);
  const weight = tok.type === "fontWeight" && !ref && !ed.text.has(key) && /^\d+$/.test(designResolve(sys, tok, mode));
  const parts = ed.text.has(key) ? null : partsNow(ed, key, tok.type, now.value);
  const stroke = tok.type === "strokeStyle" && !ref && !ed.text.has(key) && DESIGN_EDIT_STROKES.includes(now.value);
  const off = ed.saving || gone;
  const close = () => { if (ed.open === key) ed.open = null; };
  let body: ReactNode;
  if (parts) body = <Parts ed={ed} tok={tok} mode={mode} k={key} parts={parts} gone={gone} sys={sys} />;
  else if (stroke) body = <Listbox uiKey={`dse:${key}`} name={t("design.sys.edit.stroke", { name: tok.name })} options={(DESIGN_EDIT_STROKES as string[]).map((x) => ({ value: x, label: x }))} value={now.value} disabled={off}
    onPick={(x) => { if (!DESIGN_EDIT_STROKES.includes(x)) return; designEditPut(ed, key, tok.type, x); ed.open = null; ed.bad.delete(key); ed.note = ""; bump(); }} />;
  else if (weight) {
    // a weight from the list (the value it has first when it is none of them)
    const cur = Number(designResolve(sys, tok, mode));
    const opts = [...new Set([...(DESIGN_EDIT_WEIGHTS.includes(cur) ? [] : [cur]), ...DESIGN_EDIT_WEIGHTS])].filter(Number.isFinite).map((w) => ({ value: String(w), label: String(w) }));
    body = <Listbox uiKey={`dse:${key}`} name={t("design.sys.edit.weight", { name: tok.name })} options={opts} value={String(cur)} disabled={off}
      onPick={(w) => { const n = Number(w); if (!Number.isInteger(n)) return; designEditPut(ed, key, tok.type, n); ed.open = null; ed.text.delete(key); ed.bad.delete(key); ed.note = ""; bump(); }} />;
  } else body = (
    <>
      {tok.type === "color" ? <ColorPick value={designColorHex(designResolve(sys, tok, mode)) || "#000000"} uiKey={`dsec:${key}`} label={t("design.sys.edit.pick", { name: tok.name })} disabled={off} onPick={(hex) => input(ed, key, tok.type, hex)} /> : null}
      <UiInput uiKey={`dse:${key}`} value={text} onInput={(s) => input(ed, key, tok.type, s)} mono label={label} invalid={ed.bad.has(key)} disabled={off} />
    </>
  );
  // (a field left — the browser's change — ends its keystrokes' one change)
  return (
    <div className="dse-field" onBlur={close}>
      {body}
      <Btn cls="icon-btn dse-revert" icon="rotate-ccw" act="dse-revert" label={t("design.sys.edit.revert")} k={key} />
      <span className="dse-err">{t("design.sys.edit.invalid", { type: tok.type })}</span>
    </div>
  );
}

/** A member's label: its name, a gradient stop's number. */
function partLabel(t: (k: string, p?: Record<string, unknown>) => string, part: string): string {
  const m = /^stops\.(\d{1,2})\.(color|position)$/.exec(part);
  return m ? t(m[2] === "color" ? "design.sys.part.stopColor" : "design.sys.part.stopPosition", { n: Number(m[1]) + 1 }) : t(`design.sys.part.${part}`);
}
/** (Stage 4.6d, D215) The member fields (a color's with the native color input); a gradient's stop buttons. */
function Parts({ ed, tok, mode, k, parts, gone, sys }: { ed: Edit; tok: any; mode: string; k: string; parts: { part: string; text: string; type?: string; optional?: boolean }[]; gone: boolean; sys: any }) {
  const t = useT();
  const off = ed.saving || gone;
  const n = parts.length / 2;
  return (
    <div className="dse-parts" data-type={tok.type}>
      {parts.map((p) => {
        const pk = `${k}#${p.part}`, label = partLabel(t, p.part);
        let hex = "";
        if (p.type === "color") {
          // (a reference: the color it resolves to)
          const to = /^\{(.+)\}$/.exec(p.text.trim()), target = to && sys.tokens.find((x: any) => x.name === to[1]);
          hex = designColorHex(target ? designResolve(sys, target, mode) : p.text) || "#000000";
        }
        return (
          <div key={p.part} className="dse-part">
            <span className="dse-part-label">{label}</span>
            <div className="dse-part-line">
              {p.type === "color" ? <ColorPick value={hex} uiKey={`dsec:${pk}`} label={t("design.sys.edit.pick", { name: `${tok.name} · ${label}` })} disabled={off} onPick={(x) => partInput(ed, k, tok.type, p.part, x)} /> : null}
              <UiInput uiKey={`dse:${pk}`} value={p.text} onInput={(s) => partInput(ed, k, tok.type, p.part, s)} mono label={t("design.sys.edit.partValue", { part: label, name: tok.name, mode: modeName(mode) })}
                placeholder={p.optional ? t("design.sys.part.optional") : ""} invalid={ed.bad.has(pk)} disabled={off} />
            </div>
          </div>
        );
      })}
      {tok.type === "gradient" ? (
        <div className="dse-stops">
          <Btn cls="btn btn-sm btn-ghost" icon="plus" text={t("design.sys.edit.stopAdd")} act="dse-stop-add" k={k} disabled={off || n >= 12} />
          <Btn cls="btn btn-sm btn-ghost" icon="minus" text={t("design.sys.edit.stopRemove")} act="dse-stop-remove" k={k} disabled={off || n <= 2} />
        </div>
      ) : null}
    </div>
  );
}

/** A labelled control of the Add form. */
function Labeled({ text, children }: { text: string; children: ReactNode }) {
  return <div className="dse-add-field"><span className="dse-add-label">{text}</span>{children}</div>;
}
/**
 * The Add token form (`ed.adding`): the group, the name, the type (the app's listbox), the default's value and, for each
 * other mode, whether it gets a value of its own. A <div>, not a <form>: Enter in a field adds, Escape cancels.
 */
function AddForm({ sid, ed, from }: { sid: string; ed: Edit; from: any }) {
  const t = useT();
  const a = ed.adding!;
  const set = (f: () => void) => { f(); bump(); };
  const value = (mode: string) => (
    <Labeled key={`v:${mode}`} text={t("design.sys.edit.valueIn", { mode: modeName(mode) })}>
      <div className="dse-add-value">
        {a.type === "color" ? <ColorPick value={designColorHex(a.text[mode] || "") || "#000000"} uiKey={`dsec:add:${mode}`} label={t("design.sys.edit.pick", { name: modeName(mode) })} disabled={ed.saving} onPick={(hex) => set(() => { a.text[mode] = hex; })} /> : null}
        <UiInput uiKey={`dse:add:v:${mode}`} value={a.text[mode] || ""} onInput={(s) => set(() => { a.text[mode] = s; })} mono label={t("design.sys.edit.value", { name: t("design.sys.edit.addTitle"), mode: modeName(mode) })} placeholder={DESIGN_EDIT_EXAMPLES[a.type] || ""} disabled={ed.saving} />
      </div>
    </Labeled>
  );
  return (
    <div className="dse-add" id="dse-add" role="group" aria-label={t("design.sys.edit.addTitle")}>
      <h3 className="dss-h">{t("design.sys.edit.addTitle")}</h3>
      <div className="dse-add-row">
        <Labeled text={t("design.sys.edit.group")}><UiInput uiKey="dse:add:group" value={a.group} onInput={(s) => set(() => { a.group = s; })} mono label={t("design.sys.edit.group")} placeholder="color" disabled={ed.saving} /></Labeled>
        <Labeled text={t("design.sys.edit.name")}><UiInput uiKey="dse:add:name" value={a.name} onInput={(s) => set(() => { a.name = s; })} mono label={t("design.sys.edit.name")} placeholder="accent" disabled={ed.saving} /></Labeled>
        <Labeled text={t("design.sys.edit.type")}>
          <Listbox uiKey="dse:add:type" name={t("design.sys.edit.type")} options={(DESIGN_EDIT_TYPES as string[]).map((x) => ({ value: x, label: x }))} value={a.type} disabled={ed.saving}
            onPick={(x) => { if (DESIGN_EDIT_TYPES.includes(x)) set(() => { a.type = x; a.error = ""; }); }} />
        </Labeled>
      </div>
      {value("default")}
      {(designSystemModes(from) as string[]).filter((x) => x !== "default").map((mode) => {
        const on = !!a.also[mode];
        return [
          <UiCheck key={`c:${mode}`} uiKey={`dse:add:also:${mode}`} label={t("design.sys.edit.alsoIn", { mode })} hint={on ? "" : t("design.sys.edit.alsoHint", { mode })} checked={on} onChange={(c) => set(() => { a.also[mode] = c; })} disabled={ed.saving} />,
          on ? value(mode) : null,
        ];
      })}
      <p className="dse-add-err" role="alert" hidden={!a.error}>{a.error || ""}</p>
      <div className="dse-acts">
        <Btn cls="btn btn-sm btn-primary dse-add-ok" icon="plus" text={t("design.sys.edit.addOk")} act="dse-add-ok" />
        <Btn cls="btn btn-sm btn-ghost dse-add-cancel" text={t("design.sys.edit.cancel")} act="dse-add-cancel" />
      </div>
    </div>
  );
}

/** The rename box on a row (`ed.renaming`): the new name, OK, Cancel; what a rename does to pages. */
function RenameBox({ ed, tok }: { sid: string; ed: Edit; tok: any }) {
  const t = useT();
  const r = ed.renaming!;
  return (
    <div className="dse-renaming">
      <UiInput uiKey={`dse:ren:${r.id}`} value={r.text} onInput={(s) => { r.text = s; bump(); }} mono label={t("design.sys.edit.renameLabel", { name: tok.name })} invalid={!!r.error} disabled={ed.saving} />
      <Btn cls="btn btn-sm btn-primary" icon="check" text={t("design.sys.edit.renameOk")} act="dse-rename-ok" />
      <Btn cls="btn btn-sm btn-ghost" text={t("design.sys.edit.cancel")} act="dse-rename-cancel" />
      <p className={r.error ? "dse-add-err" : "dsn-hint"} role={r.error ? "alert" : undefined}>{r.error || t("design.sys.edit.renameNote")}</p>
    </div>
  );
}

/** (Stage 4.7t) The resync panel of `r`: the counts, the lists, Add and Close. */
function ResyncPanel({ r }: { r: Resync }) {
  const t = useT();
  const busy = r.busy || r.saving;
  const p = r.plan;
  const head = <h3 className="dss-h">{t("design.sys.resync.title")}</h3>;
  const frame = (children: ReactNode) => <section className="dss-rs" id="dss-rs" aria-label={t("design.sys.resync.title")} aria-busy={busy ? "true" : "false"}>{head}{children}</section>;
  if (r.busy) return frame(<p className="dsn-hint">{t("design.sys.resync.reading")}</p>);
  const acts = (
    <div className="dse-acts">
      {p && p.ops.length ? <Btn cls="btn btn-sm btn-primary dss-resync-add" icon="plus" text={t("design.sys.resync.add", { count: p.ops.length })} act="dss-resync-add" disabled={!!r.saving} /> : null}
      <Btn cls="btn btn-sm btn-ghost dss-resync-close" text={t("design.sys.resync.close")} act="dss-resync-close" disabled={!!r.saving} />
    </div>
  );
  if (!p) return frame(<>{r.error ? <p className="dse-add-err">{r.error}</p> : null}{acts}</>);
  // (Stage 5.0o) nothing read, or no token in what was read: nothing was compared, so one line instead of the counts and the lists
  const empty = designResyncEmpty(r.read, p);
  const figs: any[] = r.read && Array.isArray(r.read.figs) ? r.read.figs : [];
  const list = (title: string, items: string[], cls: string) => (!items.length ? null : (
    <>
      <h4 className="dss-rs-h">{title}</h4>
      <ul className={`dss-rs-list ${cls}`}>
        {items.slice(0, 40).map((x, i) => <li key={i}>{x}</li>)}
        {items.length > 40 ? <li className="dsn-hint">{`… +${items.length - 40}`}</li> : null}
      </ul>
    </>
  ));
  return frame(
    <>
      {r.error ? <p className="dse-add-err">{r.error}</p> : null}
      {empty ? <p className="dss-rs-none">{t(empty === "none" ? "design.sys.resync.none" : "design.sys.resync.noTokens")}</p>
        : <p className="dss-rs-sum">{t("design.sys.resync.summary", { add: p.added.length + (p.more || 0), differ: p.differ.length, missing: p.missing.length })}</p>}
      <p className="dsn-hint">{t("design.sys.resync.read", { files: r.read ? Number(r.read.files) || 0 : 0, figs: figs.filter((f) => f && f.line).length })}</p>
      {figs.filter((f) => f && typeof f.path === "string").map((f, i) => <p key={`f${i}`} className="dsn-hint dss-rs-fig">{typeof f.line === "string" ? f.line : t("design.sys.resync.figError", { path: f.path, error: String(f.error || "") })}</p>)}
      {empty ? null : (
        <>
          {list(t("design.sys.resync.added"), p.added.map((a) => `${a.name} (${a.type}) ${a.css}`), "dss-rs-add")}
          {list(t("design.sys.resync.differ"), p.differ.map((d) => t("design.sys.resync.differRow", { name: d.name, mode: d.mode === "default" ? "" : ` · ${d.mode}`, system: d.system, code: d.code })), "dss-rs-differ")}
          {list(t("design.sys.resync.missing"), p.missing, "dss-rs-missing")}
          {list(t("design.sys.resync.notAdded"), p.notAdded.map((x) => `${x.name}: ${x.why}`), "dss-rs-not")}
          {p.modes.length ? <p className="dsn-hint">{t("design.sys.resync.modes", { list: p.modes.join(", ") })}</p> : null}
          {p.more ? <p className="dsn-hint">{t("design.sys.resync.more", { count: p.more })}</p> : null}
          <p className="dsn-hint">{t("design.sys.resync.note")}</p>
        </>
      )}
      {acts}
    </>,
  );
}
