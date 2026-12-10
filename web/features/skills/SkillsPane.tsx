// Settings > Skills (Stage 11.1e, D563; a lazy chunk drawn into the dialog's #st-skills). The scope chooser (global, or
// a project: what its sessions find, with that project's and the global overrides), then one row per skill in the
// search order: its name, description (one line, cut), where it was found, its version (a $PIAYN_HOME/skills one:
// "local", or an installed one's ref and short commit), how it loads (auto / when asked / off) with what decided it,
// [Default] while this scope's override decides it, and ⋯ (copy the path). An SSH project's view: this server's own
// folders cannot load automatically there (its tools cannot read them), so Auto is off for them, said under the row.
import { useEffect, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, MsgLine, UiSeg } from "../../ui/controls.tsx";
import { PartSelect } from "../../ui/select.tsx";
import { projectLabel, projectPlace } from "../../lib/core-sessions.ts";
import type { SkillMode, SkillSource } from "../../../src/shared/skills.ts";
import { skillsUi } from "./state.ts";
import { copyPath, load, onEvent, projectOf, projects, setMode, setScope, skillsTab, toggleMenu, type Row, type SkillsTab } from "./store.ts";

/** This server's folders: an SSH project's sessions cannot auto-load them (src/prompts.ts withModes). */
const SERVER_ONLY: SkillSource[] = ["global", "pi-agent", "agents"];
const MODES: SkillMode[] = ["auto", "manual", "off"];

/** The version cell's text ("": none shown): an installed one's ref and short commit, else "local" for $PIAYN_HOME/skills. */
function versionText(r: Row, t: (k: string) => string): string {
  if (r.managed) return [r.managed.ref, r.managed.short].filter(Boolean).join(" · ") || t("skills.version.local");
  return r.source === "global" ? t("skills.version.local") : "";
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
    <li className="card st-card ssk-row" data-skill={r.name} data-source={r.source} data-mode={r.mode}>
      <div className="ssk-head">
        <span className="ssk-name">{r.name}</span>
        <span className="ssk-source">{t(`skills.source.${r.source}`)}</span>
        {version ? <span className="ssk-version">{version}</span> : null}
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
      {menuOpen ? (
        <div className="ssk-menu" role="group" aria-label={t("skills.more", { name: r.name })}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); toggleMenu(r.name); document.querySelector<HTMLElement>(`[data-ui-key="more:${r.name}"]`)?.focus(); } }}>
          <code className="ssk-path">{r.path}</code>
          <button type="button" className="btn btn-sm btn-outline" data-ui-key={`copy:${r.name}`} onClick={() => void copyPath(r)}><Icon name="copy" /><span>{t("skills.copyPath")}</span></button>
        </div>
      ) : null}
    </li>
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
  // the ⋯ part's button takes the focus when it opens
  useLayoutEffect(() => { if (s.menu) document.querySelector<HTMLElement>(`[data-ui-key="copy:${s.menu}"]`)?.focus(); }, [s.menu]);
  const ps = projects();
  const proj = projectOf(s.scope);
  const remote = !!proj?.host;
  const rows = s.rowsFor === s.scope ? s.rows : null;
  return (
    <div className="pv-col ssk-col">
      <p className="pv-lede">{t("skills.lede")}</p>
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
    </div>
  );
}
