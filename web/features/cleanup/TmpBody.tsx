// (Stage 12.1v, D624) The cleanup sheet's temporary files kind: every project's sessions' temporary folders (Stage 12.3g,
// D627: an SSH project's on its host; a host not connected: a line, not waited for)
// (<project>/.piayn/tmp/<session>, the $TMPDIR of their commands; GET /api/cleanup/tmp, asked when this shows), the most
// recently changed first: the session's title (a deleted one's: "Deleted session"), its project, size, files and last
// change. Those of sessions not in use are ticked; Remove picked asks in the sheet (a live session's folder: a warning
// that a command of it may be writing there), then POSTs (live: true when one is picked), says what was removed and
// looks again. In the sheet's lazy chunk (CleanupBody imports it). Server strings go in as text only.
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { page } from "../../core/page-ref.ts";
import { formatBytes, requestErrorText } from "../../lib/core-errors.ts";
import { projectLabel, relTime, sessionTitle } from "../../lib/core-sessions.ts";
import { cleanup, cuStep, focus, type CleanupState } from "./store.ts";

type ApiError = Error & { code?: string; params?: Record<string, unknown> };
type T = ReturnType<typeof useT>;
const loggedOut = (err: unknown) => err instanceof Error && err.message === "unauthorized" && !(err as ApiError).code;
const errText = (err: ApiError | null | undefined) => requestErrorText(err?.code, err?.message, err?.params);
const set = (p: Partial<CleanupState>) => cleanup.setState(p);

/** One folder as GET /api/cleanup/tmp answers it. */
export type TmpFolder = { projectId: string; id: string; state: "live" | "trash" | "deleted"; title?: string; busy?: true; bytes: number | null; files: number | null; modifiedAt: number | null; partial?: true };
/** (Stage 12.3g, D627) An SSH project whose host was not looked at: not connected, or its list failed. */
export type TmpHost = { projectId: string; why: "offline" | "failed" };
export type TmpPlan = { folders: TmpFolder[]; more: boolean; hosts?: TmpHost[] };
/** The answer as the body reads it (anything else: no folders). */
export function tmpPlanOf(r: unknown): TmpPlan {
  const x = r as { folders?: unknown; more?: unknown } | null;
  const folders = Array.isArray(x?.folders) ? (x!.folders as TmpFolder[]).filter((f) => f && typeof f.id === "string" && typeof f.projectId === "string") : [];
  const h = (r as { hosts?: unknown } | null)?.hosts;
  const hosts = Array.isArray(h) ? (h as TmpHost[]).filter((x) => x && typeof x.projectId === "string" && (x.why === "offline" || x.why === "failed")) : [];
  return { folders, more: x?.more === true, hosts };
}
/** A folder's pick key. */
export const tmpPick = (f: Pick<TmpFolder, "projectId" | "id">) => `t:${f.projectId}:${f.id}`;
/** The picks a look starts with: every folder of a session not in use. */
export const tmpDefaults = (p: TmpPlan): Record<string, true> => Object.fromEntries(p.folders.filter((f) => f.state !== "live").map((f) => [tmpPick(f), true as const]));
/** The picked folders, their size and how many are a live session's. */
export function tmpTally(p: TmpPlan, picks: Record<string, true>): { folders: TmpFolder[]; bytes: number; live: number } {
  const folders = p.folders.filter((f) => picks[tmpPick(f)]);
  return { folders, bytes: folders.reduce((n, f) => n + (f.bytes ?? 0), 0), live: folders.filter((f) => f.state === "live").length };
}

/** The look for the opening `run` (an answer for a closed or newer opening's, or another kind's, is dropped); the picks reset. */
export async function tmpLoad(run: number): Promise<void> {
  set({ plan: undefined, err: null, picks: {} });
  const mine = () => { const s = cleanup.getState(); return s.open && s.run === run && s.kind === "tmp"; };
  try {
    const r = tmpPlanOf(await api("/api/cleanup/tmp"));
    if (!mine()) return;
    set({ plan: r, picks: tmpDefaults(r) });
  } catch (err) {
    if (!mine() || loggedOut(err)) return;
    set({ plan: null, err: err as ApiError });
  }
}
/** Remove the picks (live: true when a live session's is among them); the result; the look again. */
async function tmpRun(): Promise<void> {
  const me = cleanup.getState();
  if (!me.open || !me.plan || me.step === "run") return;
  const run = me.run, mine = () => { const s = cleanup.getState(); return s.open && s.run === run; };
  const x = tmpTally(me.plan as TmpPlan, me.picks);
  const result = { mode: "tmp" as const, done: [] as string[], stayed: [] as unknown[], err: null as ApiError | null };
  set({ step: "run", result: null, progress: null });
  try {
    const r = (await api("/api/cleanup/tmp", { method: "POST", body: JSON.stringify({ folders: x.folders.map((f) => ({ projectId: f.projectId, id: f.id })), ...(x.live ? { live: true } : {}) }) })) as { done?: unknown[]; stayed?: unknown[] };
    result.done.push(...(Array.isArray(r.done) ? r.done.map((d) => JSON.stringify(d)) : []));
    result.stayed.push(...(Array.isArray(r.stayed) ? r.stayed : []));
  } catch (err) {
    if (loggedOut(err)) return;
    result.err = err as ApiError;
  }
  if (!mine()) return;
  set({ step: "list", result });
  await tmpLoad(run);
  if (mine()) focus.next = "#cu-body .cu-acts button:not([disabled])";
  set({});
}

const Note = ({ cls, text }: { cls?: string; text: string }) => <p className={`cu-note${cls ? ` ${cls}` : ""}`}>{text}</p>;

function Row({ f, s, t }: { f: TmpFolder; s: CleanupState; t: T }) {
  const on = !!s.picks[tmpPick(f)], busy = s.step !== "list";
  const p = page.projectById(f.projectId);
  const size = f.bytes === null ? t("cleanup.sizeNA") : f.partial ? t("cleanup.tmpAtLeast", { size: formatBytes(f.bytes) }) : formatBytes(f.bytes);
  const meta = [p ? projectLabel(p) : "", size, f.files === null ? "" : t("cleanup.tmpFiles", { count: f.files }), f.modifiedAt ? t("cleanup.tmpChanged", { when: relTime(f.modifiedAt) }) : ""].filter(Boolean).join(" · ");
  const mark = f.state === "trash" ? t("cleanup.tmpTrash") : f.state === "live" && f.busy ? t("cleanup.tmpBusy") : "";
  return (
    <li className="cu-grow" data-id={f.id} data-state={f.state} data-on={on ? "1" : undefined}>
      <label className="cu-gin">
        <span className="ui-check cu-gbox">
          <input className="ui-check-input" type="checkbox" checked={on} disabled={busy}
            onChange={(e) => { const q = { ...cleanup.getState().picks }; if (e.currentTarget.checked) q[tmpPick(f)] = true; else delete q[tmpPick(f)]; set({ picks: q }); }} />
          <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
        </span>
        <span className="cu-gmain">
          <span className="cu-gl1">
            <span className="cu-name">{f.state === "deleted" && !f.title ? t("cleanup.tmpGoneSession") : sessionTitle(f.title ?? "")}</span>
            {mark ? <span className="cu-badge">{mark}</span> : null}
          </span>
          <span className="cu-gsub">{meta}</span>
        </span>
      </label>
    </li>
  );
}

function Acts({ plan, s, t }: { plan: TmpPlan; s: CleanupState; t: T }) {
  const x = tmpTally(plan, s.picks);
  if (s.step === "run") return <div className="cu-acts" />;
  if (s.step === "ask") {
    return (
      <div className="cu-acts">
        <div className="cu-ask" role="group" aria-label={t("cleanup.tmpTitle")}>
          <Note cls="cf-warn" text={t("cleanup.tmpAsk", { count: x.folders.length, size: formatBytes(x.bytes) })} />
          {x.live ? <Note cls="cf-warn" text={t("cleanup.tmpAskLive", { count: x.live })} /> : null}
          <div className="cu-ask-acts">
            <button id="cu-no" className="btn btn-outline" type="button" onClick={() => cuStep("list")}>{t("cleanup.cancel")}</button>
            <button className="btn btn-outline danger" type="button" data-cu="yes" onClick={() => void tmpRun()}>{t("cleanup.tmpYes")}</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="cu-acts">
      <button className="btn btn-outline danger" type="button" data-cu="tmp" disabled={!x.folders.length} onClick={() => cuStep("ask", "tmp")}>{t("cleanup.tmpRemove", { count: x.folders.length })}</button>
    </div>
  );
}

/** The temporary files kind's body: the result of a run, the folders, the way. */
export function TmpBody({ s }: { s: CleanupState }) {
  const t = useT();
  const out = [];
  if (s.result && s.result.mode === "tmp") {
    const r = s.result;
    out.push(<Note key="done" cls="cu-done" text={t("cleanup.tmpDone", { count: r.done.length })} />);
    if (r.stayed.length) out.push(<Note key="stayed" cls="cf-warn" text={t("cleanup.tmpStayed", { count: r.stayed.length })} />);
    if (r.err) out.push(<Note key="runerr" cls="cu-error" text={t("cleanup.runFailed", { error: errText(r.err) })} />);
  }
  const plan = s.plan && typeof s.plan === "object" ? (s.plan as TmpPlan) : null;
  if (s.plan === undefined && s.step !== "run") out.push(<Note key="loading" text={t("cleanup.tmpLoading")} />);
  else if (s.plan === null) out.push(<Note key="failed" cls="cu-error" text={t("cleanup.tmpFailed", { error: errText(s.err) })} />);
  else if (plan) {
    // (Stage 12.3g) an SSH project's host not looked at: one line each, its project's name
    for (const h of plan.hosts ?? []) {
      const p = page.projectById(h.projectId);
      out.push(<Note key={`host-${h.projectId}`} cls="cf-warn" text={t(h.why === "offline" ? "cleanup.tmpHostOff" : "cleanup.tmpHostFailed", { project: p ? projectLabel(p) : h.projectId })} />);
    }
    if (!plan.folders.length) out.push(<Note key="none" text={t("cleanup.tmpNone")} />);
    else {
      const bytes = plan.folders.reduce((n, f) => n + (f.bytes ?? 0), 0);
      out.push(<Note key="sum" cls="cu-sum" text={t("cleanup.tmpSummary", { count: plan.folders.length, size: formatBytes(bytes) })} />);
      if (plan.more) out.push(<Note key="more" text={t("cleanup.tmpMore", { count: plan.folders.length })} />);
      out.push(<ul key="list" id="cu-tmp-list" className="cu-gul cu-tmp-list" aria-label={t("cleanup.tmpTitle")}>{plan.folders.map((f) => <Row key={tmpPick(f)} f={f} s={s} t={t} />)}</ul>);
      out.push(<Acts key="acts" plan={plan} s={s} t={t} />);
    }
  }
  if (s.step === "run") out.push(<Note key="prog" cls="cu-progress" text={t("cleanup.tmpRunning")} />);
  return <>{out}</>;
}
