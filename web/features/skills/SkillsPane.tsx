// Settings > Skills (Stage 11.1e, D563; a lazy chunk drawn into the dialog's #st-skills). The scope chooser (global, or
// a project: what its sessions find, with that project's and the global overrides), then one row per skill in the
// search order: its name, description (one line, cut), where it was found, its version (a $PIAYN_HOME/skills one:
// "local", or an installed one's ref and short commit), how it loads (auto / when asked / off) with what decided it,
// [Default] while this scope's override decides it, and ⋯ (copy the path). An SSH project's view: this server's own
// folders cannot load automatically there (its tools cannot read them), so Auto is off for them, said under the row.
// (Stage 11.1h) At the top [Add skill] (the screen's one filled button: ./AddSheet.tsx) and [Check for updates]
// (outlined) — or, while the "skills-install" switch is off, a line saying so with a link to Settings > Extensions. A
// row's state in color, and only that: an update there, its files changed, its check failed. ⋯ of a skill piayn
// installed: Update, Roll back (when its kind can: git — a commit of its history), Copy path, Remove (a neutral button
// in red words, asked first). At the bottom the automatic update check (off by default).
import { useEffect, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, MsgLine, UiSeg } from "../../ui/controls.tsx";
import { PartSelect } from "../../ui/select.tsx";
import { projectLabel, projectPlace } from "../../lib/core-sessions.ts";
import type { SkillMode, SkillSource } from "../../../src/shared/skills.ts";
import { openExtension } from "../extensions/shared.ts";
import { skillsUi } from "./state.ts";
import { openAdd } from "./add.ts";
import {
  checkUpdates, copyPath, load, onEvent, projectOf, projects, removeSkill, rollbackSkill, setAutoCheck, setMode, setScope, showHistory, skillErrorText, skillsTab,
  toggleMenu, updateSkill, type Row, type SkillsTab,
} from "./store.ts";

/** This server's folders: an SSH project's sessions cannot auto-load them (src/prompts.ts withModes). */
const SERVER_ONLY: SkillSource[] = ["global", "pi-agent", "agents"];
const MODES: SkillMode[] = ["auto", "manual", "off"];

/** The version cell's text ("": none shown): an installed one's ref and short commit, else "local" for $PIAYN_HOME/skills. */
function versionText(r: Row, t: (k: string) => string): string {
  if (r.managed) return [r.managed.ref, r.managed.short].filter(Boolean).join(" · ") || t("skills.version.local");
  return r.source === "global" ? t("skills.version.local") : "";
}

/** The row's states (the only color of the tab): an update there, its files changed, its last check failed. */
function States({ r, s }: { r: Row; s: SkillsTab }) {
  const t = useT();
  const m = r.managed;
  if (!m) return null;
  const failed = s.failed[m.id];
  return (
    <>
      {m.update ? <span className="ssk-state" data-state="update">{m.update.newerTag ? t("skills.state.newerTag", { tag: m.update.newerTag }) : t("skills.state.update")}</span> : null}
      {m.modified ? <span className="ssk-state" data-state="modified" title={t("skills.state.modifiedTitle")}>{t("skills.state.modified")}</span> : null}
      {failed ? <span className="ssk-state" data-state="failed" title={skillErrorText({ code: failed } as never, "skills.actionFailed")}>{t("skills.state.failed")}</span> : null}
    </>
  );
}

function Menu({ r, s }: { r: Row; s: SkillsTab }) {
  const t = useT();
  const m = r.managed;
  const busy = !!s.busy;
  const on = s.install === true;
  const hist = s.history && m && s.history.id === m.id ? s.history.list : null;
  return (
    <div className="ssk-menu" role="group" aria-label={t("skills.more", { name: r.name })}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); toggleMenu(r.name); document.querySelector<HTMLElement>(`[data-ui-key="more:${r.name}"]`)?.focus(); } }}>
      <code className="ssk-path">{r.path}</code>
      <div className="ssk-menu-acts">
        {m && on ? <button type="button" className="btn btn-sm btn-outline" data-ui-key={`update:${r.name}`} disabled={busy} onClick={() => void updateSkill(r)}><Icon name="download" cls="ssk-ico" /><span>{t("skills.update")}</span></button> : null}
        {m && on && m.rollback ? <button type="button" className="btn btn-sm btn-outline" data-ui-key={`rollback:${r.name}`} disabled={busy} aria-expanded={String(!!hist) as "true" | "false"}
          onClick={() => void showHistory(r)}><Icon name="rotate-ccw" cls="ssk-ico" /><span>{t("skills.rollback")}</span></button> : null}
        <button type="button" className="btn btn-sm btn-outline" data-ui-key={`copy:${r.name}`} onClick={() => void copyPath(r)}><Icon name="copy" cls="ssk-ico" /><span>{t("skills.copyPath")}</span></button>
        {m ? <button type="button" className="btn btn-sm btn-outline danger" data-ui-key={`remove:${r.name}`} disabled={busy} onClick={() => void removeSkill(r)}><Icon name="trash" cls="ssk-ico" /><span>{t("skills.remove")}</span></button> : null}
      </div>
      {hist ? (
        hist.length ? (
          <ul className="ssk-hist" aria-label={t("skills.rollbackTo")}>
            {hist.map((h) => (
              <li key={h.commit}><button type="button" className="btn btn-sm btn-ghost ssk-hist-btn" data-ui-key={`to:${r.name}:${h.commit.slice(0, 12)}`} disabled={busy} onClick={() => void rollbackSkill(r, h.commit)}>
                <code className="ssk-hist-commit">{h.commit.slice(0, 12)}</code>{h.at ? <span className="ssk-hist-at">{new Date(h.at).toLocaleString()}</span> : null}</button></li>
            ))}
          </ul>
        ) : <p className="field-hint ssk-hist-none">{t("skills.rollbackNone")}</p>
      ) : null}
    </div>
  );
}

function SkillRowView({ r, s, remote }: { r: Row; s: SkillsTab; remote: boolean }) {
  const t = useT();
  const busy = !!s.busy;
  const limited = remote && SERVER_ONLY.includes(r.source);
  const own = s.scope ? r.modeFrom === "project" : r.modeFrom === "global";
  const version = versionText(r, t);
  const noteId = limited ? `ssk-note-${r.name}` : undefined;
  const menuOpen = s.menu === r.name;
  return (
    <li className="card st-card ssk-row" data-skill={r.name} data-source={r.source} data-mode={r.mode} data-kind={r.managed?.kind}>
      <div className="ssk-head">
        <span className="ssk-name">{r.name}</span>
        <span className="ssk-source">{r.managed ? t(`skills.kind.${r.managed.kind === "npx" ? "npx" : "git"}`) : t(`skills.source.${r.source}`)}</span>
        {version ? <span className="ssk-version">{version}</span> : null}
        <States r={r} s={s} />
        <span className="ssk-spacer" />
        <button type="button" className="icon-btn ssk-more" data-ui-key={`more:${r.name}`} aria-expanded={String(menuOpen) as "true" | "false"}
          aria-label={t("skills.more", { name: r.name })} title={t("skills.moreTitle")} onClick={() => toggleMenu(r.name)}><Icon name="more" /></button>
      </div>
      {r.description ? <p className="ssk-desc" title={r.description}>{r.description}</p> : null}
      <div className="ssk-mode">
        <UiSeg uiKey={`mode:${r.name}`} label={t("skills.modeLabel", { name: r.name })} choices={MODES.map((m) => [m, t(`skills.mode.${m}`)] as [SkillMode, string])}
          value={r.mode} disabled={busy} off={limited ? ["auto"] : undefined} describedBy={noteId} onPick={(m) => void setMode(r, m)} />
        <span className="ssk-from">{t(`skills.from.${r.modeFrom}`)}</span>
        {own ? <button type="button" className="btn btn-sm btn-ghost ssk-reset" data-ui-key={`reset:${r.name}`} disabled={busy}
          aria-label={t("skills.resetLabel", { name: r.name })} onClick={() => void setMode(r, null)}>{t("skills.reset")}</button> : null}
      </div>
      {limited ? <p id={noteId} className="field-hint ssk-note">{t("skills.remoteAuto")}</p> : null}
      {menuOpen ? <Menu r={r} s={s} /> : null}
    </li>
  );
}

/** The top line: [Add skill] and [Check for updates], or (the switch off) why not and where to turn it on. */
function Top({ s }: { s: SkillsTab }) {
  const t = useT();
  if (s.install === null) return null;
  if (!s.install) {
    return (
      <p id="ssk-off" className="pv-banner ssk-off"><span>{t("skills.installOff")}</span>
        <button type="button" className="link-btn" data-ui-key="extensions" onClick={() => openExtension("skills-install")}>{t("skills.installOffGo")}</button></p>
    );
  }
  return (
    <div className="ssk-top">
      <button type="button" className="btn btn-primary ssk-add" data-ui-key="add" disabled={!!s.busy} onClick={openAdd}><Icon name="plus" cls="ssk-ico" /><span>{t("skills.addSkill")}</span></button>
      <button type="button" className="btn btn-outline ssk-check" data-ui-key="check" disabled={!!s.busy} aria-busy={s.busy === "*" ? "true" : undefined}
        onClick={() => void checkUpdates()}>{t(s.busy === "*" ? "skills.checking" : "skills.checkUpdates")}</button>
    </div>
  );
}

export default function SkillsPane() {
  const t = useT();
  const s = useStore(skillsTab, (x) => x);
  const events = useStore(skillsUi, (x) => x.events);
  const wantN = useStore(skillsUi, (x) => x.wantN);
  const shown = usePaneShown("skills");
  useEffect(() => { if (shown) void load(); }, [shown, wantN]);
  // `event: skills` while it shows: this scope's rows again (./store.ts onEvent decides)
  useEffect(() => { if (shown && events) onEvent(skillsUi.getState().evProject); }, [events]);
  // the ⋯ part's first button takes the focus when it opens
  useLayoutEffect(() => {
    if (!s.menu) return;
    const row = [...document.querySelectorAll<HTMLElement>("#ssk-list .ssk-row")].find((n) => n.dataset.skill === s.menu);
    row?.querySelector<HTMLElement>(".ssk-menu button:not([disabled])")?.focus();
  }, [s.menu]);
  const ps = projects();
  const proj = projectOf(s.scope);
  const remote = !!proj?.host;
  const rows = s.rowsFor === s.scope ? s.rows : null;
  return (
    <div className="pv-col ssk-col">
      <p className="pv-lede">{t("skills.lede")}</p>
      <Top s={s} />
      <label className="field"><span className="field-label">{t("skills.scope")}</span>
        <PartSelect name={t("skills.scope")}><select id="ssk-scope" className="input" value={proj ? s.scope : ""} disabled={!!s.busy} onChange={(e) => setScope(e.currentTarget.value)}>
          <option value="">{t("skills.scope.global")}</option>
          {ps.length ? <optgroup label={t("skills.scope.projects")}>
            {ps.map((p) => <option key={p.id} value={p.id}>{p.host ? `${projectLabel(p)} · ${projectPlace(p)}` : projectLabel(p)}</option>)}
          </optgroup> : null}
        </select></PartSelect></label>
      <p className="field-hint ssk-scope-hint">{t(proj ? (remote ? "skills.scope.remoteHint" : "skills.scope.projectHint") : "skills.scope.globalHint")}</p>
      <ul id="ssk-list" className="ssk-list" aria-busy={rows ? undefined : "true"}>
        {rows ? (rows.length ? rows.map((r) => <SkillRowView key={`${r.source}:${r.name}`} r={r} s={s} remote={remote} />) : <li className="field-hint ssk-empty">{t("skills.none")}</li>)
          : <li className="field-hint ssk-empty">{t(s.loadFailed && s.rowsFor === s.scope ? "skills.loadFailed" : "skills.loading")}</li>}
      </ul>
      <MsgLine id="ssk-msg" msg={s.msg ? { text: s.msg.fn(), kind: s.msg.kind } : null} />
      {s.install ? (
        <div className="ssk-auto">
          <div className="ssk-auto-text"><span id="ssk-auto-h" className="ssk-auto-name">{t("skills.autoCheck")}</span><span className="field-hint ssk-auto-hint">{t("skills.autoCheckHint")}</span></div>
          <UiSeg uiKey="auto" label={t("skills.autoCheck")} choices={[[false, t("ext.off")], [true, t("ext.on")]]} value={s.autoCheck} disabled={!!s.busy} onPick={(on) => void setAutoCheck(on)} />
        </div>
      ) : null}
    </div>
  );
}
