// The "New worktree session" sheet (Stage 10.3e; design .wt/notes/10.3/design/01-choice-ui.md §3): #wts-sheet, a glass
// sheet (web/core/sheet.tsx, D482) over the app. The project (another can be picked), the base (the current HEAD,
// origin's default branch, the local and remote-tracking branches in their groups), a fetch first (only from a
// remote-tracking base), the changes carried (only from the HEAD), ignored files copied and the setup command on or off
// (what they are is the project's settings: Settings > Projects > Worktree), the new branch's name (empty: the prefix
// and the session's number). It starts at the project's settings (GET /api/projects/:id/worktree, the branches: no
// network). One filled button: Create (a session now: POST /api/sessions with what the sheet says; a refusal stays in
// the sheet) or, from the home's "Worktree settings…", Apply (this tab's next session in that project: ui.homeEnv).
// Enter is the button (not while an IME composes, not on a button), Esc and Cancel close it.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Sheet } from "../../core/sheet.tsx";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t, useT } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores, useStore } from "../../core/store.ts";
import { PartSelect } from "../../ui/select.tsx";
import { Icon } from "../../ui/controls.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { projectLabel } from "../../lib/core-sessions.ts";
import { newWorktreeSession } from "../new-session/model.ts";
import { baseOf, baseValue, loadBranches, loadLook, remoteBase, shortRef, type WtBranches, type WtLook } from "./api.ts";
import { closeWorktreeSheet, wtSheet, type WtOpts } from "./store.ts";

/** A bad_worktree's reasons the sheet says in its own words (the rest: the page's request errors). */
const REASONS = new Set(["not_worktree", "fetch_needs_remote", "carry_needs_head", "no_setup", "bad_base", "bad_copy", "bad_setup"]);
export function sheetError(e: ApiError): string {
  const r = e.params?.reason;
  if (e.code === "bad_worktree" && typeof r === "string" && REASONS.has(r)) return t(`worktree.sheet.err.${r}`);
  if (e.code === "bad_worktree_settings") return t("settings.projects.wt.bad", { field: String(e.params?.field ?? "") });
  return requestErrorText(e.code || "", e.message, e.params);
}

const Check = ({ id, on, off, set }: { id: string; on: boolean; off?: boolean; set: (v: boolean) => void }) => (
  <label className="ui-check"><input id={id} className="ui-check-input" type="checkbox" checked={on} disabled={off} onChange={(e) => set(e.currentTarget.checked)} />
    <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span></label>
);
function Row({ id, name, hint, children }: { id: string; name: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="wts-row">
      <div className="wts-text"><label className="wts-name" htmlFor={id}>{name}</label>{hint ? <p className="field-hint">{hint}</p> : null}</div>
      {children}
    </div>
  );
}

function Body(): ReactNode {
  const tr = useT();
  const sheet = useStore(wtSheet, (s) => s);
  const projects = (useStore(stores().list, (s) => s.projects) as any[]).filter((p) => p && p.available !== false);
  const [pid, setPid] = useState(sheet.pid ?? "");
  const [look, setLook] = useState<WtLook | null>(null);
  const [br, setBr] = useState<WtBranches | null>(null);
  const [base, setBase] = useState("head");
  const [fetch, setFetch] = useState(false);
  const [carry, setCarry] = useState(true);
  const [copy, setCopy] = useState(false);
  const [setup, setSetup] = useState(false);
  const [branch, setBranch] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const focused = useRef(false);
  useEffect(() => {
    let live = true;
    setLook(null); setBr(null); setErr("");
    loadLook(pid).then((l) => {
      if (!live || !l?.settings) return;
      const s = l.settings;
      setBase(baseValue(s.base)); setFetch(s.fetch); setCarry(s.carry); setCopy(s.copy.use !== "off"); setSetup(!!s.setup);
      setLook(l);
      if (l.support?.ok) loadBranches(pid).then((b) => { if (live) setBr(b); }, () => {});
    }, (e) => { if (live && !loggedOut(e)) setErr(sheetError(e as ApiError)); });
    return () => { live = false; };
  }, [pid]);
  useEffect(() => { if (look && !focused.current) { focused.current = true; document.getElementById("wts-base")?.focus(); } }, [look]);
  const apply = sheet.mode === "apply";
  const s = look?.settings, ok = !!look?.support?.ok;
  const b = baseOf(base), remote = remoteBase(b), head = b.kind === "head";
  const go = async () => {
    if (!look || !s || !ok || busy) return;
    const opts: WtOpts = { base: b.kind === "ref" ? { ref: b.ref } : b.kind, fetch: remote && fetch, carry: head && carry, copy, ...(s.setup ? { setup } : {}), ...(branch.trim() ? { branch: branch.trim() } : {}) };
    if (apply) {
      stores().ui.setState({ homeEnv: { pid, env: "worktree", opts } } as never);
      page.syncNewTarget();
      closeWorktreeSheet(true);
      return;
    }
    setBusy(true); setErr("");
    try { await newWorktreeSession(pid, opts, () => flushSync(() => closeWorktreeSheet(false))); }
    catch (e) { if (!loggedOut(e)) setErr(sheetError(e as ApiError)); }
    finally { setBusy(false); }
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229 || (e.target as Element).closest("button")) return;
    e.preventDefault();
    void go();
  };
  const pick = (l: WtBranches["local"] | undefined) => (l ?? []).filter((x) => !x.masked);
  const opt = (x: { name: string; ref: string }) => <option key={x.ref} value={`ref:${x.ref}`}>{x.name}</option>;
  const listed = [...pick(br?.local), ...pick(br?.remote)].some((x) => base === `ref:${x.ref}`);
  const headName = look?.head?.branch || look?.head?.detached;
  return (
    <div className="wts-sheet-body" onKeyDown={key}>
      <div className="wts-head"><h2 id="wts-title" className="cf-title">{tr("worktree.sheet.title")}</h2>
        <button type="button" className="icon-btn" aria-label={tr("worktree.sheet.cancel")} title={tr("worktree.sheet.cancel")} onClick={() => closeWorktreeSheet(true)}><Icon name="x" /></button></div>
      <div className="wts-group">
        <Row id="wts-project" name={tr("worktree.sheet.project")}>
          <PartSelect name={tr("worktree.sheet.project")}>
            <select id="wts-project" className="input" value={pid} disabled={busy} onChange={(e) => setPid(e.currentTarget.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
            </select>
          </PartSelect>
        </Row>
        {look && !ok ? <p className="wts-why">{requestErrorText("worktree_unavailable", "", { reason: look.support?.reason })}</p> : null}
        <Row id="wts-base" name={tr("settings.projects.wt.base")}>
          <PartSelect name={tr("settings.projects.wt.base")}>
            <select id="wts-base" className="input" value={base} disabled={!ok} onChange={(e) => setBase(e.currentTarget.value)}>
              <option value="head">{headName ? tr("settings.projects.wt.baseHead", { branch: headName }) : "HEAD"}</option>
              {look?.defaultBranch || base === "default" ? <option value="default">{tr("settings.projects.wt.baseDefault", { branch: look?.defaultBranch || "origin/HEAD" })}</option> : null}
              {pick(br?.local).length ? <optgroup label={tr("settings.projects.wt.local")}>{pick(br?.local).map(opt)}</optgroup> : null}
              {pick(br?.remote).length ? <optgroup label={tr("settings.projects.wt.remote")}>{pick(br?.remote).map(opt)}</optgroup> : null}
              {b.kind === "ref" && !listed ? opt({ name: shortRef(b.ref), ref: b.ref }) : null}
            </select>
          </PartSelect>
        </Row>
        {remote ? <Row id="wts-fetch" name={tr("settings.projects.wt.fetch")}><Check id="wts-fetch" on={fetch} off={!ok} set={setFetch} /></Row> : null}
        <Row id="wts-carry" name={tr("settings.projects.wt.carry")} hint={tr("settings.projects.wt.carryHint")}>
          <Check id="wts-carry" on={head && carry} off={!ok || !head} set={setCarry} />
        </Row>
        <Row id="wts-copy" name={tr("settings.projects.wt.copy")} hint={s?.copy.use === "custom" ? tr("worktree.sheet.copyCustom", { count: s.copy.patterns.length }) : tr(look?.include ? "settings.projects.wt.copyAutoInclude" : "settings.projects.wt.copyAutoEnv")}>
          <Check id="wts-copy" on={copy} off={!ok} set={setCopy} />
        </Row>
        {s?.setup ? (
          <Row id="wts-setup" name={tr("settings.projects.wt.setup")} hint={<code className="wts-cmd">{s.setup.command}</code>}>
            <Check id="wts-setup" on={setup} off={!ok} set={setSetup} />
          </Row>
        ) : <p className="wts-why wts-nosetup">{tr("worktree.sheet.noSetup")}</p>}
        <Row id="wts-branch" name={tr("worktree.sheet.branch")} hint={tr("worktree.sheet.branchHint", { prefix: s?.branchPrefix ?? "piayn/" })}>
          <input id="wts-branch" className="input wts-field" value={branch} disabled={!ok} maxLength={200} spellCheck={false} autoComplete="off" onChange={(e) => setBranch(e.currentTarget.value)} />
        </Row>
      </div>
      <p id="wts-err" className="wts-err" role="alert" hidden={!err}>{err}</p>
      <div className="cf-actions">
        <button type="button" id="wts-no" className="btn" onClick={() => closeWorktreeSheet(true)}>{tr("worktree.sheet.cancel")}</button>
        <button type="button" id="wts-go" className="btn btn-primary" disabled={!ok || busy} aria-busy={busy ? "true" : undefined} onClick={() => void go()}>{tr(apply ? "worktree.sheet.apply" : "worktree.sheet.make")}</button>
      </div>
    </div>
  );
}

export function WtSheet(): ReactNode {
  const s = useStore(wtSheet, (x) => x);
  return (
    <Sheet id="wts-sheet" box="wts-board" panel="wts-pnl" title="wts-title" layer="worktree-sheet" state={s}
      onBack={() => closeWorktreeSheet(true)} onBackdrop={() => closeWorktreeSheet(true)}>
      <Body key={s.run} />
    </Sheet>
  );
}
