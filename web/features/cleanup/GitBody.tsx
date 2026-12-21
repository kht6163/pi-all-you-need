// (Stage 11.9z, D604) The cleanup sheet's git kind (design-worktree-life.md §4.9, the mockup MKW): one project's
// worktrees no session uses and the piayn branches no worktree holds (GET /api/cleanup/git?project=, asked only when
// this shows — the card runs no git), by group; the clean ones and the safe branches ticked; a confirm one ticked shows
// what it loses in red; manual, in_use and checked_out rows have no box (a dot) and say why (a lock: the terminal's
// line). The records whose folder is gone: [Clean up records] (POST {prune}); a locked record's line; the live sessions
// whose folder is gone: their banner's. Remove picked asks in the sheet with the totals, then POSTs the plain picks, then
// the confirm ones with force (./git.ts gitBodies), says what was removed and what stayed, and looks again. In the
// sheet's lazy chunk (CleanupBody imports it): the first JS gains nothing. Server strings go in as text only.
import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { PartSelect } from "../../ui/select.tsx";
import { page } from "../../core/page-ref.ts";
import { formatBytes, requestErrorText } from "../../lib/core-errors.ts";
import { projectLabel, relTime } from "../../lib/core-sessions.ts";
import { brCheckable, brMeta, brPick, brSub, gitBodies, gitDefaults, gitLookOf, gitTally, GROUP_KEY, GROUPS, shortPath, WHY_KEY, wtCheckable, wtLoss, wtMeta, wtPick, wtSubs, type BranchRow, type GitLook, type Word, type WtRow } from "./git.ts";
import { cleanup, cuStep, focus, type CleanupState } from "./store.ts";

type ApiError = Error & { code?: string; params?: Record<string, unknown> };
type T = ReturnType<typeof useT>;
const loggedOut = (err: unknown) => err instanceof Error && err.message === "unauthorized" && !(err as ApiError).code;
const errText = (err: ApiError | null | undefined) => requestErrorText(err?.code, err?.message, err?.params);
const set = (p: Partial<CleanupState>) => cleanup.setState(p);

/** A phone (the sheet at the bottom): the short words and paths. */
const NARROW = "(max-width: 599px)";
const narrowNow = () => typeof matchMedia === "function" && matchMedia(NARROW).matches;
function subscribeNarrow(cb: () => void) {
  if (typeof matchMedia !== "function") return () => {};
  const m = matchMedia(NARROW);
  m.addEventListener?.("change", cb);
  return () => m.removeEventListener?.("change", cb);
}
export const useNarrow = () => useSyncExternalStore(subscribeNarrow, narrowNow, () => false);

/** The project the sheet starts on: the picked one, else the open session's, else the first. */
function projectFirst(): string {
  const s = cleanup.getState();
  if (s.project) return s.project;
  const list = page.projects?.() ?? [];
  const cur = page.currentProjectId?.();
  return (cur && list.some((p) => p.id === cur) ? cur : list[0]?.id) || "";
}
/** When the look answered (the "seen" line). */
let seenAt = 0;

/** The look for the opening `run`'s project (an answer for another, a closed or newer opening's, is dropped); the picks reset. */
export async function gitLoad(run: number): Promise<void> {
  const project = projectFirst();
  set({ project, plan: undefined, err: null, picks: {} });
  if (!project) { set({ plan: null }); return; }
  const mine = () => { const s = cleanup.getState(); return s.open && s.run === run && s.kind === "git" && s.project === project; };
  try {
    const r = await api(`/api/cleanup/git?project=${encodeURIComponent(project)}`);
    if (!mine()) return;
    const look = gitLookOf(r);
    seenAt = Date.now();
    set({ plan: look, picks: gitDefaults(look) });
  } catch (err) {
    if (!mine() || loggedOut(err)) return;
    set({ plan: null, err: err as ApiError });
  }
}
/** Remove the picks (or `prune`: the records only): the plain request, then the forced one; the result; the look again. */
async function gitRun(prune = false): Promise<void> {
  const me = cleanup.getState();
  if (!me.open || !me.plan || me.step === "run") return;
  const run = me.run, mine = () => { const s = cleanup.getState(); return s.open && s.run === run; };
  const bodies = prune ? [{ project: me.project, prune: true }] : gitBodies(me.project, me.plan as GitLook, me.picks);
  const result = { mode: "git" as const, done: [] as string[], stayed: [] as unknown[], err: null as ApiError | null, prune };
  set({ step: "run", result: null, progress: null });
  for (const body of bodies) {
    try {
      const r = (await api("/api/cleanup/git", { method: "POST", body: JSON.stringify(body) })) as { done?: unknown[]; stayed?: unknown[] };
      result.done.push(...(Array.isArray(r.done) ? r.done.map((d) => JSON.stringify(d)) : []));
      result.stayed.push(...(Array.isArray(r.stayed) ? r.stayed : []));
    } catch (err) {
      if (loggedOut(err)) return;
      result.err = err as ApiError;
      break;
    }
  }
  page.refreshSessions?.()?.catch(() => {});
  if (!mine()) return;
  set({ step: "list", result });
  await gitLoad(run);
  if (mine()) focus.next = "#cu-git-again";
  set({});
}

const Note = ({ cls, text, id }: { cls?: string; text: string; id?: string }) => <p id={id} className={`cu-note${cls ? ` ${cls}` : ""}`}>{text}</p>;
const say = (t: T, w: Word) => (w[0] ? t(w[0], w[1]) : formatBytes(Number(w[1]?.bytes) || 0));

/** A row's box (the whole row is its label), or a dot when it cannot be ticked. */
function Pick({ id, on, can, busy }: { id: string; on: boolean; can: boolean; busy: boolean }) {
  if (!can) return <span className="cu-gdot" aria-hidden="true">·</span>;
  return (
    <span className="ui-check cu-gbox">
      <input className="ui-check-input" type="checkbox" checked={on} disabled={busy}
        onChange={(e) => { const p = { ...cleanup.getState().picks }; if (e.currentTarget.checked) p[id] = true; else delete p[id]; set({ picks: p }); }} />
      <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
    </span>
  );
}
function Path({ p }: { p: string }) {
  const short = shortPath(p);
  return <span className="cu-gpath" title={p} data-short={short !== p ? "1" : undefined}><span className="cu-gfull">{p}</span>{short !== p ? <span className="cu-gshort">{short}</span> : null}</span>;
}
function WtLine({ r, s, t }: { r: WtRow; s: CleanupState; t: T }) {
  const can = wtCheckable(r), on = can && !!s.picks[wtPick(r)], busy = s.step !== "list";
  const sub = wtSubs(r).map((w) => say(t, w)).join(" · "), meta = wtMeta(r).map((w) => say(t, w)).join(" · ");
  const inner = (
    <>
      <Pick id={wtPick(r)} on={on} can={can} busy={busy} />
      <span className="cu-gmain">
        <span className="cu-gl1">
          <Path p={r.path} />
          {r.branch || r.detached ? <span className="cu-gbr"><Icon name="git-branch" />{r.branch || (r.head || "").slice(0, 7)}</span> : null}
          <span className="cu-gmeta">{meta}</span>
        </span>
        <span className="cu-gsub">{sub}</span>
        {r.unlock ? <code className="cu-gcode">{r.unlock}</code> : null}
        {on ? wtLoss(r).map((w) => <span key={w[0]} className="cu-gloss">{say(t, w)}</span>) : null}
      </span>
    </>
  );
  return <li className="cu-grow" data-key={r.key} data-remove={r.remove} data-on={on ? "1" : undefined}>{can ? <label className="cu-gin">{inner}</label> : <div className="cu-gin">{inner}</div>}</li>;
}
function BrLine({ b, s, t }: { b: BranchRow; s: CleanupState; t: T }) {
  const can = brCheckable(b), on = can && !!s.picks[brPick(b)], busy = s.step !== "list";
  const inner = (
    <>
      <Pick id={brPick(b)} on={on} can={can} busy={busy} />
      <span className="cu-gmain">
        <span className="cu-gl1"><span className="cu-gpath cu-gname">{b.name}</span><span className="cu-gmeta">{say(t, brMeta(b))}</span></span>
        <span className="cu-gsub">{brSub(b).map((w) => say(t, w)).join(" · ")}</span>
        {b.unlock ? <code className="cu-gcode">{b.unlock}</code> : null}
        {on && b.remove === "confirm" && b.unique ? <span className="cu-gloss">{t("cleanup.gitLossCommits", { count: b.unique })}</span> : null}
      </span>
    </>
  );
  return <li className="cu-grow" data-key={b.name} data-remove={b.remove} data-on={on ? "1" : undefined}>{can ? <label className="cu-gin">{inner}</label> : <div className="cu-gin">{inner}</div>}</li>;
}
/** A group's head: its name and count; a click folds it. */
function Head({ id, text, n, open, onFold }: { id: string; text: string; n: number; open: boolean; onFold: () => void }) {
  return (
    <h3 className="cu-ghead">
      <button className="cu-gfold" type="button" aria-expanded={open} aria-controls={id} onClick={onFold}>
        <Icon name="chevron" cls="cu-gchev" /><span className="cu-ghead-text">{text}</span><span className="cu-gn">{n}</span>
      </button>
    </h3>
  );
}

/** The loss in the question: changes and commits in one sentence when both. */
function askLoss(t: T, x: { changes: number; env: number; commits: number }): string[] {
  const out: string[] = [];
  if (x.changes && x.commits) out.push(t("cleanup.gitAskLoss", { changes: x.changes, commits: x.commits }));
  else if (x.changes) out.push(t("cleanup.gitLossChanges", { count: x.changes }));
  else if (x.commits) out.push(t("cleanup.gitLossCommits", { count: x.commits }));
  if (x.env) out.push(t("cleanup.gitLossEnv", { count: x.env }));
  return out;
}
function Acts({ look, s, t, narrow }: { look: GitLook; s: CleanupState; t: T; narrow: boolean }) {
  const x = gitTally(look, s.picks);
  if (s.step === "run") return <div className="cu-acts" />;
  if (s.step === "ask") {
    const q = x.wt && x.br ? t("cleanup.gitAsk", { wt: x.wt, br: x.br }) : x.wt ? t("cleanup.gitAskWt", { count: x.wt }) : t("cleanup.gitAskBr", { count: x.br });
    return (
      <div className="cu-acts">
        <div className="cu-ask" role="group" aria-label={t("cleanup.gitTitle")}>
          <p className="cu-note cf-warn">{q}{askLoss(t, x).map((l) => <span key={l} className="cu-gloss-in"> {l}</span>)}</p>
          <div className="cu-ask-acts">
            <button id="cu-no" className="btn btn-outline" type="button" onClick={() => cuStep("list")}>{t("cleanup.cancel")}</button>
            <button className="btn btn-outline danger" type="button" data-cu="yes" onClick={() => void gitRun()}>{t("cleanup.yesWorktrees")}</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="cu-acts">
      <button className="btn btn-outline danger" type="button" data-cu="git" disabled={!x.wt && !x.br} onClick={() => cuStep("ask", "git")}>
        {narrow ? <span className="cu-gshortbtn">{t("cleanup.gitRemoveShort", { count: x.wt + x.br })}</span> : <span className="cu-glong">{t("cleanup.gitRemove", { wt: x.wt, br: x.br })}</span>}
      </button>
    </div>
  );
}

/** The git kind's body: the project, the groups, the records, the branches, the way. */
export function GitBody({ s }: { s: CleanupState }) {
  const t = useT();
  const narrow = useNarrow();
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const run = useStore(cleanup, (x) => x.run);
  useEffect(() => { setFolded({}); }, [run]);
  const busy = s.step !== "list";
  const projects = page.projects?.() ?? [];
  const look = s.plan && typeof s.plan === "object" ? (s.plan as GitLook) : null;
  const fold = (k: string) => setFolded((f) => ({ ...f, [k]: !f[k] }));
  const out = [];
  if (s.result && s.result.mode === "git") {
    const r = s.result as CleanupState["result"] & { prune?: boolean };
    if ((r as any).prune) { if (r.done.length) out.push(<Note key="done" cls="cu-done" text={t("cleanup.gitPruned")} />); }
    else out.push(<Note key="done" cls="cu-done" text={t("cleanup.gitDone", { count: r.done.length })} />);
    if (r.stayed.length) {
      const whys = [...new Set(r.stayed.map((x: any) => t(WHY_KEY[String(x?.why)] ?? "cleanup.gitWhy.failed")))].join(", ");
      out.push(<Note key="stayed" cls="cf-warn" text={t("cleanup.gitStayed", { count: r.stayed.length, why: whys })} />);
    }
    if (r.err) out.push(<Note key="runerr" cls="cu-error" text={t("cleanup.runFailed", { error: errText(r.err) })} />);
  }
  if (!projects.length) out.push(<Note key="noproj" text={t("cleanup.gitNoProject")} />);
  else if (s.plan === undefined && s.step !== "run") out.push(<Note key="loading" text={t("cleanup.gitLoading")} />);
  else if (s.plan === null) out.push(<Note key="failed" cls="cu-error" text={t("cleanup.gitFailed", { error: errText(s.err) })} />);
  else if (look) {
    const rec = look.records;
    const empty = !look.worktrees.length && !look.branches.length && !rec.prunable && !rec.locked.length && !rec.gone.length;
    if (empty) out.push(<Note key="none" text={t("cleanup.gitNone")} />);
    else {
      const items = [];
      for (const g of GROUPS) {
        const rows = look.worktrees.filter((r) => r.group === g);
        if (!rows.length) continue;
        const id = `cu-g-${g}`;
        items.push(<Head key={`h:${g}`} id={id} text={t(GROUP_KEY[g])} n={rows.length} open={!folded[g]} onFold={() => fold(g)} />);
        items.push(<ul key={`l:${g}`} id={id} className="cu-gul" hidden={!!folded[g]}>{rows.map((r) => <WtLine key={r.key} r={r} s={s} t={t} />)}</ul>);
      }
      if (rec.prunable) {
        items.push(
          <div key="rec" id="cu-git-records" className="cu-grec">
            <span>{t("cleanup.gitRecords", { count: rec.prunable })}</span>
            <button className="btn btn-outline" type="button" data-cu="prune" disabled={busy} onClick={() => void gitRun(true)}>{t("cleanup.gitPrune")}</button>
          </div>,
        );
      }
      for (const l of rec.locked) {
        items.push(
          <div key={`lk:${l.path}`} className="cu-glocked">
            <span>{t("cleanup.gitLockedRecord", { path: l.path, reason: l.reason || "—" })}</span>
            <code className="cu-gcode">{l.unlock}</code>
          </div>,
        );
      }
      if (rec.gone.length) items.push(<p key="gone" id="cu-git-gone" className="cu-ggone"><Icon name="triangle-alert" />{t("cleanup.gitGone", { count: rec.gone.length, titles: rec.gone.map((g) => `"${g.title}"`).join(", ") })}</p>);
      if (look.branches.length) {
        items.push(<Head key="h:br" id="cu-g-br" text={t("cleanup.gitBranches")} n={look.branches.length} open={!folded.br} onFold={() => fold("br")} />);
        items.push(<ul key="l:br" id="cu-g-br" className="cu-gul" hidden={!!folded.br}>{look.branches.map((b) => <BrLine key={b.name} b={b} s={s} t={t} />)}</ul>);
      }
      out.push(<div key="list" className="cu-glist" aria-label={t("cleanup.gitTitle")}>{items}</div>);
      if (look.more) out.push(<Note key="more" text={t("cleanup.gitMore")} />);
      if (look.unknown.length) out.push(<Note key="unk" cls="cf-warn" text={t("cleanup.gitUnknown", { what: look.unknown.join(", ") })} />);
      if (look.worktrees.some(wtCheckable) || look.branches.some(brCheckable)) out.push(<Acts key="acts" look={look} s={s} t={t} narrow={narrow} />);
    }
  }
  if (s.step === "run") out.push(<Note key="prog" cls="cu-progress" text={t("cleanup.gitRunning")} />);
  return (
    <>
      {projects.length ? (
        <div className="cu-gproj">
          <span className="cu-age-label">{t("cleanup.gitProject")}</span>
          <PartSelect name={t("cleanup.gitProject")}>
            <select id="cu-git-project" className="input" value={s.project} disabled={busy}
              onChange={(e) => { set({ project: e.currentTarget.value, result: null, step: "list" }); void gitLoad(s.run); }}>
              {projects.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
            </select>
          </PartSelect>
          {look && seenAt && !narrow ? <span className="cu-gseen">{t("cleanup.gitSeen", { when: relTime(seenAt) })}</span> : null}
          <button id="cu-git-again" className={narrow ? "icon-btn cu-gagain" : "btn btn-outline cu-gagain"} type="button" disabled={busy}
            aria-label={t("cleanup.gitAgain")} title={t("cleanup.gitAgain")} onClick={() => { set({ result: null }); void gitLoad(s.run); }}>
            {narrow ? <Icon name="rotate-ccw" /> : t("cleanup.gitAgain")}
          </button>
        </div>
      ) : null}
      {out}
    </>
  );
}
