// Settings > Skills' add sheet (#ssk-add; Stage 11.1h, D563; design 11.1 §7): a glass sheet (web/core/sheet.tsx) over
// the settings. A public https git repository's URL, a ref and a folder (both optional), [Preview] (outlined), then one
// row per skill found — a box to tick, its name and description, its files' count and size, its executables, links and
// submodules (not installed), its SKILL.md behind a fold, why it cannot be installed —, and [Install], the sheet's one
// filled button. A folder of that name there already: a line in the sheet asks (Replace: a neutral button in red words).
// Esc, Back, the backdrop and × close it; the page's login and hash changes too.
// (c2) Two tabs (a segment): "git repository" (the above) and "npx skills" — one source line, the CLI's names and
// descriptions (its files are seen in the list once installed), a line when the CLI cannot run (missing, changed, no git);
// the names typed when the CLI's list could not be read (its output shown).
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useOccasion } from "../../core/layers.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon, UiSeg } from "../../ui/controls.tsx";
import { formatBytes } from "../../lib/core-errors.ts";
import { addSheet, closeAdd, installNow, keepExisting, picked, previewNow, rawNpx, setField, setTab, setTyped, togglePick, type AddState, type AddTab, type PreviewSkill } from "./add.ts";
import { byText, skillsTab } from "./store.ts";

/** A preview row's refusal reasons said in their own words (src/skills/extract.ts, install.ts). */
const REFUSED = new Set(["path", "collision", "file", "files", "bytes", "name", "description", "duplicate"]);

function Field({ id, label, value, place, k, busy, first }: { id: string; label: string; value: string; place: string; k: "url" | "ref" | "path" | "npx"; busy: boolean; first?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  // (not while the tab segment has the focus: its arrows go on picking)
  useEffect(() => { if (first && !document.activeElement?.closest?.('[role="radiogroup"]')) ref.current?.focus(); }, []);
  return (
    <label className="field ssk-add-field" htmlFor={id}><span className="field-label">{label}</span>
      <input ref={ref} id={id} className="input" value={value} placeholder={place} disabled={busy} maxLength={k === "url" ? 2000 : 500}
        spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={(e) => setField(k, e.currentTarget.value)} /></label>
  );
}

function SkillPick({ s, on, busy }: { s: PreviewSkill; on: boolean; busy: boolean }) {
  const t = useT();
  const id = `ssk-add-pick-${s.name}`;
  const off = !!s.refused || !s.name;
  return (
    <li className="ssk-pv" data-skill={s.name} data-refused={s.refused}>
      <label className="ssk-pv-head" htmlFor={id}>
        <input id={id} className="ui-check-input" type="checkbox" checked={on && !off} disabled={off || busy} onChange={() => togglePick(s.name)} />
        <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
        <span className="ssk-pv-name">{s.name || s.path}</span>
        <span className="ssk-pv-meta">{t("skills.add.size", { count: s.files, size: formatBytes(s.bytes) })}</span>
      </label>
      {s.description ? <p className="ssk-pv-desc">{s.description}</p> : null}
      {s.path ? <p className="ssk-pv-line"><span>{t("skills.add.folder")}</span> <code className="ssk-pv-code">{s.path}</code></p> : null}
      {s.executables.length ? <p className="ssk-pv-line ssk-pv-exec"><span>{t("skills.add.executables")}</span> <code className="ssk-pv-code">{s.executables.join(", ")}</code></p> : null}
      {s.links.length ? <p className="ssk-pv-line"><span>{t("skills.add.links")}</span> <code className="ssk-pv-code">{s.links.join(", ")}</code></p> : null}
      {s.submodules.length ? <p className="ssk-pv-line"><span>{t("skills.add.submodules")}</span> <code className="ssk-pv-code">{s.submodules.join(", ")}</code></p> : null}
      {s.refused ? <p className="ssk-pv-refused">{t(REFUSED.has(s.refused) ? `skills.add.refused.${s.refused}` : "skills.add.refused.other")}</p> : null}
      {s.body ? (
        <details className="ssk-pv-body">
          <summary className="ssk-pv-sum"><Icon name="chevron" cls="ssk-pv-chev" /><span>{t("skills.add.body")}</span></summary>
          <pre className="ssk-pv-pre">{s.body}</pre>
        </details>
      ) : null}
    </li>
  );
}

function NpxPick({ name, description, refused, on, busy }: { name: string; description: string; refused?: string; on: boolean; busy: boolean }) {
  const t = useT();
  const id = `ssk-add-pick-${name}`;
  return (
    <li className="ssk-pv" data-skill={name} data-refused={refused}>
      <label className="ssk-pv-head" htmlFor={id}>
        <input id={id} className="ui-check-input" type="checkbox" checked={on && !refused} disabled={!!refused || busy} onChange={() => togglePick(name)} />
        <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
        <span className="ssk-pv-name">{name}</span>
      </label>
      {description ? <p className="ssk-pv-desc">{description}</p> : null}
      {refused ? <p className="ssk-pv-refused">{t(refused === "folder" ? "skills.add.refused.folder" : "skills.add.refused.other")}</p> : null}
    </li>
  );
}

/** (c2) The git tab: URL, ref, folder; the found skills with their files. */
function GitTab({ s, busy }: { s: AddState; busy: boolean }) {
  const t = useT();
  const p = s.preview;
  return (
    <>
      <p className="field-hint ssk-add-lede">{t("skills.add.lede")}</p>
      <Field id="ssk-add-url" label={t("skills.add.url")} value={s.url} place="https://github.com/owner/repo" k="url" busy={busy} first />
      <div className="ssk-add-two">
        <Field id="ssk-add-ref" label={t("skills.add.ref")} value={s.ref} place={t("skills.add.refPlace")} k="ref" busy={busy} />
        <Field id="ssk-add-path" label={t("skills.add.path")} value={s.path} place="skills/" k="path" busy={busy} />
      </div>
      <PreviewRow s={s} busy={busy} can={!!s.url.trim()} after={p ? <span className="field-hint ssk-add-commit">{t("skills.add.commit", { commit: p.commit.slice(0, 12) })}</span> : null} />
      {p ? (
        <ul id="ssk-add-list" className="ssk-pv-list" aria-label={t("skills.add.found", { count: p.skills.length })}>
          {p.skills.map((x) => <SkillPick key={`${x.path}:${x.name}`} s={x} on={s.pick.includes(x.name)} busy={busy} />)}
        </ul>
      ) : null}
    </>
  );
}

/** (c2) The npx skills tab: the CLI's state, one source line, the CLI's names (or its output and the names typed). */
function NpxTab({ s, busy }: { s: AddState; busy: boolean }) {
  const t = useT();
  const cli = useStore(skillsTab, (x) => x.cli);
  const p = s.npxPreview;
  const ready = !cli || cli.state === "ready";
  return (
    <>
      <p className="field-hint ssk-add-lede">{t("skills.add.npxLede")}</p>
      {ready ? (cli?.version ? <p className="field-hint ssk-add-cli">{t("skills.cli.ready", { version: cli.version })}</p> : null)
        : <p id="ssk-add-cli" className="pv-banner ssk-add-cli" data-state={cli!.state}>{t(`skills.cli.${cli!.state}`)}</p>}
      <Field id="ssk-add-npx" label={t("skills.add.npxSource")} value={s.npx} place="owner/repo · owner/repo@skill" k="npx" busy={busy || !ready} first />
      <PreviewRow s={s} busy={busy || !ready} can={!!s.npx.trim()} after={null} />
      {p && p.skills.length ? (
        <ul id="ssk-add-list" className="ssk-pv-list" aria-label={t("skills.add.found", { count: p.skills.length })}>
          {p.skills.map((x) => <NpxPick key={x.name} name={x.name} description={x.description} refused={x.refused} on={s.pick.includes(x.name)} busy={busy} />)}
        </ul>
      ) : null}
      {p && rawNpx(s) ? (
        <>
          <p className="field-hint ssk-add-lede">{t("skills.add.raw")}</p>
          {p.raw ? <pre id="ssk-add-raw" className="ssk-pv-pre">{p.raw}</pre> : null}
          <label className="field ssk-add-field" htmlFor="ssk-add-names"><span className="field-label">{t("skills.add.names")}</span>
            <input id="ssk-add-names" className="input" value={s.typed} disabled={busy} maxLength={2000} spellCheck={false} autoComplete="off" autoCapitalize="off"
              onChange={(e) => setTyped(e.currentTarget.value)} /></label>
        </>
      ) : null}
    </>
  );
}

function PreviewRow({ s, busy, can, after }: { s: AddState; busy: boolean; can: boolean; after: ReactNode }) {
  const t = useT();
  return (
    <div className="ssk-add-row">
      <button type="button" id="ssk-add-preview" className="btn btn-outline ssk-add-pvbtn" disabled={busy || !can} aria-busy={s.busy === "preview" ? "true" : undefined}
        onClick={() => void previewNow()}>{t("skills.add.preview")}</button>
      {s.busy === "preview" ? <span className="field-hint">{t("skills.add.fetching")}</span> : null}
      {after}
    </div>
  );
}

function Body(): ReactNode {
  const t = useT();
  const s = useStore(addSheet, (x) => x);
  const busy = !!s.busy;
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229 || !(e.target as Element).matches?.("input.input") || (e.target as Element).id === "ssk-add-names") return;
    e.preventDefault();
    void previewNow();
  };
  const p = s.tab === "npx" ? s.npxPreview : s.preview;
  const n = picked(s).length;
  return (
    <div className="ssk-add-body" onKeyDown={key}>
      <div className="ssk-add-head"><h2 id="ssk-add-title" className="cf-title">{t("skills.add.title")}</h2>
        <button type="button" id="ssk-add-close" className="icon-btn" aria-label={t("skills.add.close")} title={t("skills.add.close")} onClick={() => closeAdd(true)}><Icon name="x" /></button></div>
      <UiSeg uiKey="ssk-add-tab" label={t("skills.add.tabs")} choices={[["git", t("skills.add.tab.git")], ["npx", t("skills.add.tab.npx")]] as [AddTab, string][]}
        value={s.tab} disabled={busy} onPick={setTab} />
      {s.tab === "npx" ? <NpxTab key="npx" s={s} busy={busy} /> : <GitTab key="git" s={s} busy={busy} />}
      {s.exists ? (
        <div id="ssk-add-exists" className="ssk-add-exists" role="alert">
          <p className="ssk-add-q">{t("skills.add.exists", { name: s.exists.name, by: byText(s.exists.by) })}</p>
          <div className="ssk-add-row">
            <button type="button" id="ssk-add-replace" className="btn btn-outline danger" disabled={busy} onClick={() => void installNow(true)}>{t("skills.add.replace")}</button>
            <button type="button" id="ssk-add-keep" className="btn" disabled={busy} onClick={keepExisting}>{t("skills.add.keep")}</button>
          </div>
        </div>
      ) : null}
      <p id="ssk-add-err" className="ssk-add-err" role="alert" hidden={!s.err}>{s.err}</p>
      <div className="cf-actions">
        <button type="button" id="ssk-add-go" className="btn btn-primary" disabled={busy || !p || !n || !!s.exists} aria-busy={s.busy === "install" ? "true" : undefined}
          onClick={() => void installNow()}>{n > 1 ? t("skills.add.installN", { count: n }) : t("skills.add.install")}</button>
      </div>
    </div>
  );
}

export default function AddSheet(): ReactNode {
  const s = useStore(addSheet, (x) => x);
  useOccasion(s.open, ["login", "hashchange"], () => closeAdd(false));
  return (
    <Sheet id="ssk-add" box="ssk-add-board" panel="ssk-add-pnl" title="ssk-add-title" layer="skills-add" state={s}
      onBack={() => closeAdd(true)} onBackdrop={() => closeAdd(true)}>
      <Body key={s.run} />
    </Sheet>
  );
}
