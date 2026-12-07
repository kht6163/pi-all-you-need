// Settings > Projects > a project's Worktree group (Stage 10.3d, D484; design .wt/notes/10.3/design/01-choice-ui.md §4,
// 02-settings-api.md §1): under the row, in the settings' row form (10.2b: a name and its hint at the left, the control
// at the right, a hairline between): what a new session starts in (this folder / a new worktree / ask each time), a new
// worktree's base (the current HEAD, origin's default branch, a local or remote-tracking branch), a fetch first (from a
// remote-tracking base only), the changes carried (from the HEAD only), ignored files copied (off by default — the
// owner's answer 3 — auto, or the patterns written here), a setup command (run once in a new worktree by this
// computer's shell; never a file of the repository), the branch name's prefix. Each saved the moment it changes (POST
// /api/projects/:id/worktree; a text field on blur or Enter), the pane's message line says so or why not. A project
// that cannot have a worktree (not git, ...) has every control off and the reason above them. No network: the branch
// list is the server's local refs.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { useT, t } from "../../core/i18n.ts";
import { PartSelect } from "../../ui/select.tsx";
import { Icon } from "../../ui/controls.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { baseOf, baseValue, loadBranches, loadLook, remoteBase, saveSettings, shortRef, type WtBranches, type WtLook, type WtSettings } from "./api.ts";

type Say = (fn: (() => string) | null, kind?: string) => void;
/** The parts' check box (web/styles/parts.css .ui-check): the native box hidden, its face drawn. */
const Check = ({ id, k, on, off, set }: { id: string; k: string; on: boolean; off: boolean; set: (v: boolean) => void }) => (
  <label className="ui-check"><input id={id} className="ui-check-input" type="checkbox" data-wt={k} checked={on} disabled={off} onChange={(e) => set(e.currentTarget.checked)} />
    <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span></label>
);
// (a setting the server refused names its field: the group's own words, the dictionary's lazy part)
const errText = (e: ApiError) => (e.code === "bad_worktree_settings" ? t("settings.projects.wt.bad", { field: String(e.params?.field ?? "") }) : requestErrorText(e.code || "", e.message, e.params));

function Row({ id, name, hint, wide, children }: { id: string; name: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "wts-row wts-wide" : "wts-row"}>
      <div className="wts-text"><label className="wts-name" htmlFor={id}>{name}</label>{hint ? <p className="field-hint">{hint}</p> : null}</div>
      {children}
    </div>
  );
}

export default function Panel({ p, say, saved }: { p: { id: string }; say: Say; saved: (s: WtSettings) => void }) {
  const tr = useT();
  const [look, setLook] = useState<WtLook | null>(null);
  const [br, setBr] = useState<WtBranches | null>(null);
  const sent = useRef<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    loadLook(p.id).then((l) => {
      if (!live) return;
      setLook(l);
      if (l.support?.ok) loadBranches(p.id).then((b) => { if (live) setBr(b); }, () => {});
    }, (err) => { if (live && !loggedOut(err)) say(() => errText(err as ApiError), "error"); });
    return () => { live = false; };
  }, [p.id]);
  if (!look) return null;
  const s = look.settings, ok = !!look.support?.ok, off = !ok;
  const save = async (patch: Record<string, unknown>) => {
    try {
      const r = await saveSettings(p.id, patch);
      setLook((l) => (l ? { ...l, settings: r.settings } : l));
      saved(r.settings);
      say(() => t("settings.projects.saved"), "ok");
    } catch (err) { if (!loggedOut(err)) say(() => errText(err as ApiError), "error"); }
  };
  /** A text field's value saved when it differs from what is stored (and from what was just sent). */
  const commit = (k: string, v: string, cur: string, patch: () => Record<string, unknown>) => {
    if (v === cur || sent.current[k] === v) return;
    sent.current[k] = v;
    void save(patch()).finally(() => { if (sent.current[k] === v) delete sent.current[k]; });
  };
  const enter = (e: KeyboardEvent<HTMLInputElement>, run: () => void) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); run(); } };
  const id = (k: string) => `wts-${p.id}-${k}`;
  const head = look.head?.branch || look.head?.detached;
  const refOpt = (b: { name: string; ref: string }) => <option key={b.ref} value={`ref:${b.ref}`}>{b.name}</option>;
  const pickable = (l: WtBranches["local"] | undefined) => (l ?? []).filter((b) => !b.masked);
  const listed = [...pickable(br?.local), ...pickable(br?.remote)].some((b) => s.base.kind === "ref" && b.ref === s.base.ref);
  const patterns = s.copy.patterns.join("\n"), command = s.setup?.command ?? "";
  const keepTimeout = s.setup?.timeoutS && s.setup.timeoutS !== 600 ? { timeoutS: s.setup.timeoutS } : {};
  const title = tr("settings.projects.wt.title");
  return (
    <div className="wts-group" role="group" aria-label={title}>
      <h4 className="wts-h">{title}</h4>
      {off ? <p className="wts-why">{requestErrorText("worktree_unavailable", "", { reason: look.support?.reason })}</p> : null}
      <Row id={id("env")} name={tr("settings.projects.wt.env")}>
        <PartSelect name={tr("settings.projects.wt.env")}>
          <select id={id("env")} className="input" data-wt="env" value={s.env} disabled={off} onChange={(e) => void save({ env: e.currentTarget.value })}>
            {(["here", "worktree", "ask"] as const).map((v) => <option key={v} value={v}>{tr(`settings.projects.wt.env${v[0]!.toUpperCase()}${v.slice(1)}`)}</option>)}
          </select>
        </PartSelect>
      </Row>
      <Row id={id("base")} name={tr("settings.projects.wt.base")}>
        <PartSelect name={tr("settings.projects.wt.base")}>
          <select id={id("base")} className="input" data-wt="base" value={baseValue(s.base)} disabled={off} onChange={(e) => void save({ base: baseOf(e.currentTarget.value) })}>
            <option value="head">{head ? tr("settings.projects.wt.baseHead", { branch: head }) : "HEAD"}</option>
            {look.defaultBranch || s.base.kind === "default" ? <option value="default">{tr("settings.projects.wt.baseDefault", { branch: look.defaultBranch || "origin/HEAD" })}</option> : null}
            {pickable(br?.local).length ? <optgroup label={tr("settings.projects.wt.local")}>{pickable(br?.local).map(refOpt)}</optgroup> : null}
            {pickable(br?.remote).length ? <optgroup label={tr("settings.projects.wt.remote")}>{pickable(br?.remote).map(refOpt)}</optgroup> : null}
            {s.base.kind === "ref" && !listed ? refOpt({ name: shortRef(s.base.ref), ref: s.base.ref }) : null}
          </select>
        </PartSelect>
      </Row>
      <Row id={id("fetch")} name={tr("settings.projects.wt.fetch")} hint={tr("settings.projects.wt.fetchHint")}>
        <Check id={id("fetch")} k="fetch" on={s.fetch} off={off || !remoteBase(s.base)} set={(v) => void save({ fetch: v })} />
      </Row>
      <Row id={id("carry")} name={tr("settings.projects.wt.carry")} hint={tr("settings.projects.wt.carryHint")}>
        <Check id={id("carry")} k="carry" on={s.carry} off={off || s.base.kind !== "head"} set={(v) => void save({ carry: v })} />
      </Row>
      <Row id={id("copy")} name={tr("settings.projects.wt.copy")} hint={s.copy.use === "auto" ? tr(look.include ? "settings.projects.wt.copyAutoInclude" : "settings.projects.wt.copyAutoEnv") : s.copy.use === "custom" && look.include ? tr("settings.projects.wt.copyOverInclude") : undefined}>
        <PartSelect name={tr("settings.projects.wt.copy")}>
          <select id={id("copy")} className="input" data-wt="copy" value={s.copy.use} disabled={off} onChange={(e) => void save({ copy: { use: e.currentTarget.value, patterns: s.copy.patterns } })}>
            <option value="off">{tr("settings.projects.wt.copyOff")}</option>
            <option value="auto">{tr("settings.projects.wt.copyAuto")}</option>
            <option value="custom">{tr("settings.projects.wt.copyCustom")}</option>
          </select>
        </PartSelect>
      </Row>
      {s.copy.use === "custom" ? (
        <Row id={id("patterns")} name={tr("settings.projects.wt.patterns")} hint={tr("settings.projects.wt.patternsHint")} wide>
          <textarea key={patterns} id={id("patterns")} className="input wts-area" data-wt="patterns" rows={3} spellCheck={false} defaultValue={patterns} disabled={off}
            onBlur={(e) => { const lines = e.currentTarget.value.split("\n").map((x) => x.trim()).filter(Boolean); commit("patterns", lines.join("\n"), patterns, () => ({ copy: { use: "custom", patterns: lines } })); }} />
        </Row>
      ) : null}
      <Row id={id("setup")} name={tr("settings.projects.wt.setup")} hint={tr("settings.projects.wt.setupHint")} wide>
        <textarea key={command} id={id("setup")} className="input wts-area" data-wt="setup" rows={2} spellCheck={false} defaultValue={command} disabled={off} maxLength={4000}
          onBlur={(e) => { const v = e.currentTarget.value.trim(); commit("setup", v, command, () => ({ setup: v ? { command: v, ...keepTimeout } : null })); }} />
      </Row>
      <Row id={id("prefix")} name={tr("settings.projects.wt.prefix")} hint={tr("settings.projects.wt.prefixHint")}>
        <input key={s.branchPrefix} id={id("prefix")} className="input wts-field" data-wt="prefix" defaultValue={s.branchPrefix} disabled={off} maxLength={40} spellCheck={false} autoComplete="off"
          onBlur={(e) => commit("prefix", e.currentTarget.value, s.branchPrefix, () => ({ branchPrefix: e.currentTarget.value }))}
          onKeyDown={(e) => enter(e, () => { const v = e.currentTarget.value; commit("prefix", v, s.branchPrefix, () => ({ branchPrefix: v })); })} />
      </Row>
    </div>
  );
}
