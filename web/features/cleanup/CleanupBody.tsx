// The archived sessions' cleanup sheet's inside (Stage 6.0l, D334; after pi-pocket (MIT) 0.30.0 #367 8b5f6197 ·
// 87252bef; React since Stage 8.2j, D418 — this file is its lazy chunk): the archived sessions not used for 7, 30 or 90
// days or any (GET /api/cleanup?days=: the oldest first, at most 500, each worktree's look and size), their worktrees
// only or the sessions too (POST /api/cleanup {ids, mode}, CLEANUP_BATCH at a time: the progress between them). The
// question is asked in the sheet (confirmDanger would close it): how many, how many worktrees and their size, and what
// goes with them (the delete's lines, D333); the plan is asked again after. Server strings go in as text only.
import { useEffect, useLayoutEffect } from "react";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon, UiSeg } from "../../ui/controls.tsx";
import { CLEANUP_AGES, cleanupBatches, cleanupPlanView, cleanupRowMarks, cleanupTotalLines, orphanLine, orphanMarks, orphanPlanView, type OrphanSession, type PlanSession, type PlanView } from "./plan.ts";
import { cleanup, closeCleanup, cuStep, focus, type CleanupState, type Kind, type Mode, type Result } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { formatBytes, requestErrorText } from "../../lib/core-errors.ts";
import { projectLabel, relTime, sessionTitle } from "../../lib/core-sessions.ts";
import { GitBody, gitLoad, useNarrow } from "./GitBody.tsx";
import { TmpBody, tmpLoad } from "./TmpBody.tsx";

type ApiError = Error & { code?: string; params?: Record<string, unknown> };
const loggedOut = (err: unknown) => err instanceof Error && err.message === "unauthorized" && !(err as ApiError).code;
const errText = (err: ApiError | null | undefined) => requestErrorText(err?.code, err?.message, err?.params);
const set = (p: Partial<CleanupState>) => cleanup.setState(p);
const panelSel = "#cu-sheet .cu-pnl";

/** The plan for the opening `run`'s age or (Stage 11.2d) kind (an answer for another, or a closed or newer opening's, is dropped). */
export async function cuLoad(run: number): Promise<void> {
  const { days, kind } = cleanup.getState();
  if (kind === "git") return gitLoad(run); // (Stage 11.9z, D604)
  if (kind === "tmp") return tmpLoad(run); // (Stage 12.1v, D624)
  set({ plan: undefined, err: null });
  const mine = () => { const s = cleanup.getState(); return s.open && s.run === run && s.days === days && s.kind === kind; };
  try {
    const r = await api(kind === "orphans" ? "/api/cleanup/orphans" : `/api/cleanup?days=${days}`);
    if (!mine()) return;
    set({ plan: r });
  } catch (err) {
    if (!mine() || loggedOut(err)) return;
    set({ plan: null, err: err as ApiError });
  }
}
/** The run: the plan's sessions (Remove worktrees: those with one), CLEANUP_BATCH a request; then the lists and the plan again. */
async function cuRun(mode: Mode): Promise<void> {
  const me = cleanup.getState();
  if (!me.open || !me.plan || me.step === "run") return;
  const run = me.run, mine = () => { const s = cleanup.getState(); return s.open && s.run === run; };
  const v = cleanupPlanView(me.plan), ids = mode === "orphans" ? orphanPlanView(me.plan).ids : mode === "worktrees" ? v.worktreeIds : v.ids;
  const result: Result = { mode, done: [], stayed: [], err: null };
  set({ step: "run", result: null, progress: { done: 0, total: ids.length } });
  let done = 0;
  for (const batch of cleanupBatches(ids)) {
    // (the open session among them: its own `gone` shows no notice, as a delete from its menu)
    const cur = page.currentSession() || "";
    const open = mode !== "worktrees" && cur && batch.includes(cur) ? cur : null;
    if (open) page.setDeleting(open);
    try {
      const r = (await api(mode === "orphans" ? "/api/cleanup/orphans" : "/api/cleanup", { method: "POST", body: JSON.stringify(mode === "orphans" ? { ids: batch } : { ids: batch, mode }) })) as { done?: unknown[]; stayed?: unknown[] };
      result.done.push(...(Array.isArray(r.done) ? r.done.map(String) : []));
      result.stayed.push(...(Array.isArray(r.stayed) ? r.stayed : []));
    } catch (err) {
      if (loggedOut(err)) return;
      result.err = err as ApiError;
      break;
    } finally { if (open && page.deletingNow() === open) page.setDeleting(null); }
    done += batch.length;
    if (mine()) set({ progress: { done, total: ids.length } });
  }
  if (mode !== "worktrees") { for (const id of result.done) page.forgetSession(id, false); page.renderSessions(); }
  page.refreshSessions()?.catch(() => {});
  if (!mine()) return;
  set({ step: "list", progress: null, result });
  await cuLoad(run);
  if (mine()) focus.next = "#cu-body .cu-acts button:not([disabled])";
  set({}); // (a draw for the focus)
}

const Note = ({ cls, text }: { cls?: string; text: string }) => <p className={`cu-note${cls ? ` ${cls}` : ""}`}>{text}</p>;

/** One session's row: its title, project and last use, its worktree's branch and size and what it holds. */
function Row({ s }: { s: PlanSession }) {
  const t = useT();
  const p = s.projectId ? page.projectById(s.projectId) : null;
  return (
    <li className="cu-row" data-id={s.id}>
      <span className="cu-name">{sessionTitle(s.title)}</span>
      <span className="cu-meta">{[p ? projectLabel(p) : "", relTime(s.updatedAt)].filter(Boolean).join(" · ")}</span>
      {s.worktree ? (
        <span className="cu-wt">
          <Icon name="git-branch" />
          <span className="cu-branch">{s.worktree.branch}</span>
          <span className="cu-size">{s.worktree.bytes === null || s.worktree.bytes === undefined ? t("cleanup.sizeNA") : formatBytes(s.worktree.bytes)}</span>
          {cleanupRowMarks(s).map(([cls, key, params]) => <span key={key} className={`cu-badge ${cls}`}>{t(key, params)}</span>)}
        </span>
      ) : null}
    </li>
  );
}

/** The two ways, or the question about one (asked here: confirmDanger would close the sheet), or nothing while one runs. */
function Acts({ v, s }: { v: PlanView; s: CleanupState }) {
  const t = useT();
  if (s.step === "run") return <div className="cu-acts" />;
  if (s.step === "ask") {
    const wts = s.mode === "worktrees";
    return (
      <div className="cu-acts">
        <div className="cu-ask" role="group" aria-label={t("cleanup.title")}>
          <Note cls="cf-warn" text={wts ? t("cleanup.askWorktrees", { count: v.worktreeIds.length, size: formatBytes(v.bytes) }) : t("cleanup.askSessions", { count: v.ids.length })} />
          {cleanupTotalLines(v.totals).map(([cls, key, params]) => <Note key={key} cls={cls} text={t(key, params)} />)}
          <div className="cu-ask-acts">
            <button id="cu-no" className="btn btn-outline" type="button" onClick={() => cuStep("list")}>{t("cleanup.cancel")}</button>
            <button className="btn btn-outline danger" type="button" data-cu="yes" onClick={() => void cuRun(s.mode!)}>{t(wts ? "cleanup.yesWorktrees" : "cleanup.yesSessions")}</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="cu-acts">
      <button className="btn btn-outline" type="button" data-cu="worktrees" disabled={!v.worktreeIds.length} onClick={() => cuStep("ask", "worktrees")}>{t("cleanup.removeWorktrees", { count: v.worktreeIds.length })}</button>
      <button className="btn btn-outline danger" type="button" data-cu="sessions" onClick={() => cuStep("ask", "sessions")}>{t("cleanup.deleteSessions", { count: v.ids.length })}</button>
    </div>
  );
}

/** (Stage 11.2d, D568) One session left without its parent: its title, what it was (a member and its lead, a subagent and its parent), project, last use, marks. */
function OrphanRow({ s }: { s: OrphanSession }) {
  const t = useT();
  const p = s.projectId ? page.projectById(s.projectId) : null;
  const [key, params] = orphanLine(s);
  return (
    <li className="cu-row" data-id={s.id}>
      <span className="cu-name">{sessionTitle(s.title)}</span>
      <span className="cu-meta">{[t(key, params), p ? projectLabel(p) : "", relTime(s.updatedAt)].filter(Boolean).join(" · ")}</span>
      {orphanMarks(s).length ? <span className="cu-wt">{orphanMarks(s).map(([cls, k]) => <span key={k} className={`cu-badge ${cls}`}>{t(k)}</span>)}</span> : null}
    </li>
  );
}
/** (Stage 11.2d) Its one way (to the trash, not those at work), or the question about it. */
function OrphanActs({ ids, s }: { ids: string[]; s: CleanupState }) {
  const t = useT();
  if (s.step === "run") return <div className="cu-acts" />;
  if (s.step === "ask") {
    return (
      <div className="cu-acts">
        <div className="cu-ask" role="group" aria-label={t("cleanup.orphansTitle")}>
          <Note cls="cf-warn" text={t("cleanup.askOrphans", { count: ids.length })} />
          <div className="cu-ask-acts">
            <button id="cu-no" className="btn btn-outline" type="button" onClick={() => cuStep("list")}>{t("cleanup.cancel")}</button>
            <button className="btn btn-outline danger" type="button" data-cu="yes" onClick={() => void cuRun("orphans")}>{t("cleanup.yesSessions")}</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="cu-acts">
      <button className="btn btn-outline danger" type="button" data-cu="orphans" disabled={!ids.length} onClick={() => cuStep("ask", "orphans")}>{t("cleanup.orphansDelete", { count: ids.length })}</button>
    </div>
  );
}
/** (Stage 11.2d) The orphans' plan: a summary, those at work left out, the rows, the way. */
function orphanParts(plan: unknown, s: CleanupState, t: ReturnType<typeof useT>) {
  const v = orphanPlanView(plan), out = [];
  if (!v.sessions.length) { out.push(<Note key="none" text={t("cleanup.orphansNone")} />); return out; }
  out.push(<Note key="sum" cls="cu-sum" text={t("cleanup.orphansSummary", { count: v.sessions.length })} />);
  if (v.busy) out.push(<Note key="busy" cls="cf-warn" text={t("cleanup.orphansBusy", { count: v.busy })} />);
  if (v.more) out.push(<Note key="more" text={t("cleanup.orphansMore", { count: v.sessions.length })} />);
  out.push(<ul key="list" className="cu-list" aria-label={t("cleanup.orphansTitle")}>{v.sessions.map((x) => <OrphanRow key={x.id} s={x} />)}</ul>);
  out.push(<OrphanActs key="acts" ids={v.ids} s={s} />);
  return out;
}
const KINDS: Kind[] = ["archived", "orphans", "git", "tmp"];
/** (Stage 11.9z) the kinds' words: a phone's are short */
const KIND_KEY: Record<Kind, [string, string]> = {
  archived: ["cleanup.kindArchived", "cleanup.kindArchivedShort"], orphans: ["cleanup.kindOrphans", "cleanup.kindOrphansShort"], git: ["cleanup.kindGit", "cleanup.kindGitShort"],
  tmp: ["cleanup.kindTmp", "cleanup.kindTmpShort"],
};
const TITLE_KEY: Record<Kind, [string, string]> = { archived: ["cleanup.title", "cleanup.lead"], orphans: ["cleanup.orphansTitle", "cleanup.orphansLead"], git: ["cleanup.gitTitle", "cleanup.gitLead"], tmp: ["cleanup.tmpTitle", "cleanup.tmpLead"] };

function Body() {
  const t = useT();
  const s = useStore(cleanup, (x) => x);
  const narrow = useNarrow();
  const busy = s.step === "run";
  // the focus a step asked for, once the step is drawn (none there: the panel)
  useLayoutEffect(() => {
    if (focus.next === null) return;
    const sel = focus.next;
    focus.next = null;
    ((document.querySelector(sel) ?? document.querySelector(panelSel)) as HTMLElement | null)?.focus();
  });
  const out = [];
  const own = s.kind === "git" || s.kind === "tmp"; // (bodies of their own: results and progress there)
  if (s.result && !own) {
    const r = s.result;
    out.push(<Note key="done" cls="cu-done" text={t(r.mode === "worktrees" ? "cleanup.doneWorktrees" : r.mode === "orphans" ? "cleanup.doneOrphans" : "cleanup.doneSessions", { count: r.done.length })} />);
    if (r.stayed.length) out.push(<Note key="stayed" cls="cf-warn" text={t("cleanup.stayed", { count: r.stayed.length })} />);
    if (r.err) out.push(<Note key="runerr" cls="cu-error" text={t("cleanup.runFailed", { error: errText(r.err) })} />);
  }
  const orphans = s.kind === "orphans";
  if (s.kind === "git") out.push(<GitBody key="git" s={s} />);
  else if (s.kind === "tmp") out.push(<TmpBody key="tmp" s={s} />);
  else if (s.plan === undefined && !busy) out.push(<Note key="loading" text={t(orphans ? "cleanup.orphansLoading" : "cleanup.loading")} />);
  else if (s.plan === null) out.push(<Note key="failed" cls="cu-error" text={t(orphans ? "cleanup.orphansFailed" : "cleanup.loadFailed", { error: errText(s.err) })} />);
  else if (s.plan && orphans) out.push(...orphanParts(s.plan, s, t));
  else if (s.plan) {
    const v = cleanupPlanView(s.plan);
    if (!v.sessions.length) out.push(<Note key="none" text={t("cleanup.none")} />);
    else {
      out.push(<Note key="sum" cls="cu-sum" text={t("cleanup.summary", { count: v.sessions.length })} />);
      if (v.worktreeIds.length) out.push(<Note key="wts" text={t("cleanup.worktrees", { count: v.worktreeIds.length, size: formatBytes(v.bytes) })} />);
      for (const [cls, key, params] of cleanupTotalLines(v.totals).filter((l) => l[0] === "cf-warn")) out.push(<Note key={`w:${key}`} cls={cls} text={t(key, params)} />);
      if (v.bytesUnknown) out.push(<Note key="unk" text={t("cleanup.sizeUnknown", { count: v.bytesUnknown })} />);
      if (v.more) out.push(<Note key="more" text={t("cleanup.more", { count: v.sessions.length })} />);
      out.push(<ul key="list" className="cu-list" aria-label={t("cleanup.title")}>{v.sessions.map((x) => <Row key={x.id} s={x} />)}</ul>);
      out.push(<Acts key="acts" v={v} s={s} />);
    }
  }
  if (busy && s.progress && !own) out.push(<Note key="prog" cls="cu-progress" text={t("cleanup.running", { done: s.progress.done, total: s.progress.total })} />);
  return (
    <div id="cu-body" className="cu-body">
      {/* (Stage 11.2d, D568) what it cleans up: the archived sessions, or those left without their parent */}
      <UiSeg uiKey="cu-kind" label={t("cleanup.kind")} choices={KINDS.map((k) => [k, t(KIND_KEY[k][narrow ? 1 : 0])] as [Kind, string])}
        value={s.kind} disabled={busy || s.step === "ask"}
        onPick={(k) => { set({ kind: k, step: "list", result: null, mode: null }); void cuLoad(s.run); }} />
      {orphans || own ? null : <div className="cu-age">
        <span className="cu-age-label">{t("cleanup.age")}</span>
        <UiSeg uiKey="cu-days" label={t("cleanup.age")} choices={CLEANUP_AGES.map((d) => [String(d), d ? t("cleanup.days", { count: d }) : t("cleanup.any")] as [string, string])}
          value={String(s.days)} disabled={busy || s.step === "ask"}
          onPick={(d) => { set({ days: Number(d), step: "list", result: null }); void cuLoad(s.run); }} />
      </div>}
      {out}
    </div>
  );
}

/** The sheet's inside: its head, lead and body; the plan asked for when it shows. */
export default function CleanupBody() {
  const t = useT();
  const run = useStore(cleanup, (x) => x.run);
  const kind = useStore(cleanup, (x) => x.kind);
  useEffect(() => {
    (document.querySelector(panelSel) as HTMLElement | null)?.focus();
    void cuLoad(run);
  }, [run]);
  return (
    <>
      <div className="cu-head">
        <h2 id="cu-title" className="cf-title cu-title"><Icon name="archive" /><span className="cu-title-text">{t(TITLE_KEY[kind][0])}</span></h2>
        <button id="cu-close" className="icon-btn cu-close" type="button" aria-label={t("cleanup.close")} title={t("cleanup.close")} onClick={() => closeCleanup(true)}><Icon name="x" /></button>
      </div>
      <p id="cu-lead" className="cu-lead">{t(TITLE_KEY[kind][1])}</p>
      <Body />
    </>
  );
}
