// Antigravity's settings sheet: its state and requests (Stage 9.5l, D451; the lazy chunk's: ./SettingsSheet.tsx imports
// it; routes: src/features/antigravity.ts). Opening reads the view (GET /api/antigravity), the run spec the owner
// approves (GET /spec: agy's path, version, argv, env names) and the steer worker (GET /worker); while the switch is on,
// agy's models and agents too (GET /models, /agents: agy runs once per lookup, kept 5 minutes; Refresh asks again with
// refresh=1). A setting is saved at once (POST /settings {name: value}) and the spec read again (a change of what it
// covers leaves the approval "changed"). Approve posts the hash of the spec shown; the worker's Install / Update first
// shows what it writes (its folder, files and their hashes, the hook commands) and posts that content's hash.
import { createStore } from "zustand/vanilla";
import { api, latest } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import "./errors.ts";

export type AgySettings = {
  path: string; mode: string; sandbox: boolean; approveEachRun: boolean; agent: string; useWorker: boolean; autoResume: boolean;
  model: string; effort: string; timeLimitMinutes: number; autoCompact: string;
};
export type WorkerState = "none" | "installed" | "changed" | "outdated" | "foreign" | "unsafe";
export type AgyView = { enabled: boolean; background: boolean; settings: AgySettings; hash: string; approval: "none" | "approved" | "changed"; approvedAt?: number; worker?: WorkerState };
export type AgySpec = { hash: string; path: string; binary?: string; version?: string; argv: string[]; env: string[]; cwd: string; worker?: WorkerState };
export type WorkerView = { state: WorkerState; dir: string; hash?: string; approvedHash?: string; installedAt?: number; bun?: string; hooks?: string[]; mark?: string; files?: { path: string; sha256: string; bytes: number }[]; error?: string };
export type AgyModel = { id: string; label?: string; family?: string; variant?: string; orchestrator?: boolean; bakedEffort?: boolean | string };
export type AgyAgent = { id: string; description?: string };
type Msg = { text: string; kind?: string } | null;
export type SetView = SheetState & {
  view: AgyView | null; spec: AgySpec | null; worker: WorkerView | null;
  models: AgyModel[] | null; agents: AgyAgent[] | null; lookupMsg: string; looking: boolean;
  /** A save or an action under way (its controls disabled). */
  busy: boolean; msg: Msg;
  /** The worker's confirm window: what Install / Update writes. */
  confirm: WorkerView | null;
};

const blank = () => ({ view: null, spec: null, worker: null, models: null, agents: null, lookupMsg: "", looking: false, busy: false, msg: null, confirm: null });
export const setView = createStore<SetView>(() => ({ ...sheetClosed(), ...blank() }));

type ApiErr = Error & { code?: string; params?: Record<string, unknown> };
const errText = (e: unknown) => { const x = e as ApiErr; return requestErrorText(x?.code, x?.message, x?.params); };
const fail = (e: unknown) => setView.setState({ msg: { text: errText(e), kind: "error" } });

/** (Stage 11.6c, RV2 #7) The spec's reads and the lookups: the newest asked only (an opening's slow read, a save's). */
const specs = latest(), looks = latest();
/** The spec and the worker read again (after a change of the settings or the worker). */
async function readSpec(): Promise<void> {
  const fresh = specs.ask();
  const [spec, worker] = await Promise.all([api("/api/antigravity/spec") as Promise<AgySpec>, api("/api/antigravity/worker") as Promise<WorkerView>]);
  if (setView.getState().open && fresh()) setView.setState({ spec, worker });
}
/** agy's models and agents (refresh: agy asked again). Only while the switch is on. */
export async function lookups(refresh = false): Promise<void> {
  if (!setView.getState().view?.enabled) return;
  setView.setState({ looking: true, lookupMsg: "" });
  const q = refresh ? "?refresh=1" : "", fresh = looks.ask();
  const one = async <T,>(path: string, key: "models" | "agents") => {
    try { return { [key]: ((await api(`/api/antigravity/${path}${q}`)) as Record<string, T[]>)[key] ?? [] }; } catch (e) {
      const x = e as ApiErr;
      return { error: x?.code === "agy_lookup_failed" ? t("agy.set.lookupFailed", { error: x.message || "" }) : errText(e) };
    }
  };
  const [m, a] = await Promise.all([one<AgyModel>("models", "models"), one<AgyAgent>("agents", "agents")]);
  if (!setView.getState().open || !fresh()) return;
  const errs = [m.error, a.error].filter((x): x is string => !!x);
  setView.setState({
    looking: false, lookupMsg: [...new Set(errs)].join(" "),
    ...("models" in m ? { models: m.models as AgyModel[] } : {}), ...("agents" in a ? { agents: a.agents as AgyAgent[] } : {}),
  });
}
/** Everything read again. */
export async function loadAll(): Promise<void> {
  try {
    const view = (await api("/api/antigravity")) as AgyView;
    if (!setView.getState().open) return;
    setView.setState({ view });
    await readSpec();
  } catch (e) { fail(e); return; }
  await lookups();
}

export function openSettings(): void {
  if (!openSheet(setView, blank())) return;
  void loadAll();
}
export function closeSettings(refocus = false): void { closeSheet(setView, refocus, { confirm: null }); }

/** Saves settings `patch` (the controls follow the server's answer; a refusal says why). */
export async function saveSetting(patch: Partial<AgySettings>): Promise<boolean> {
  setView.setState({ busy: true, msg: null });
  try {
    const view = (await api("/api/antigravity/settings", { method: "POST", body: JSON.stringify(patch) })) as AgyView;
    setView.setState({ view, msg: { text: t("agy.set.saved") } });
    await readSpec();
    return true;
  } catch (e) { fail(e); return false; } finally { setView.setState({ busy: false }); }
}
/** Approves the spec shown (its hash), or withdraws the approval (null). */
export async function approve(hash: string | null): Promise<void> {
  setView.setState({ busy: true, msg: null });
  try {
    const view = (await api("/api/antigravity/approve", { method: "POST", body: JSON.stringify({ hash }) })) as AgyView;
    setView.setState({ view, msg: { text: t(hash ? "agy.set.approvedNow" : "agy.set.withdrawn") } });
    await readSpec();
  } catch (e) { fail(e); if ((e as ApiErr)?.code === "agy_spec_changed") void readSpec().catch(() => {}); } finally { setView.setState({ busy: false }); }
}
/** Install / Update: the confirm window with what it writes (read again now). */
export async function askInstall(): Promise<void> {
  try {
    const w = (await api("/api/antigravity/worker")) as WorkerView;
    setView.setState({ worker: w, confirm: w.hash ? w : null });
  } catch (e) { fail(e); }
}
export const cancelInstall = () => setView.setState({ confirm: null });
/** The worker installed (the confirm window's hash) or removed. */
export async function workerAct(action: "install" | "remove"): Promise<void> {
  const c = setView.getState().confirm;
  if (action === "install" && !c?.hash) return;
  setView.setState({ busy: true, msg: null });
  try {
    const worker = (await api("/api/antigravity/worker", { method: "POST", body: JSON.stringify(action === "install" ? { action, hash: c!.hash } : { action }) })) as WorkerView;
    setView.setState({ worker, confirm: null, msg: { text: t(action === "install" ? "agy.set.workerInstalled" : "agy.set.workerRemoved") } });
    const fresh = specs.ask();
    const [view, spec] = await Promise.all([api("/api/antigravity") as Promise<AgyView>, api("/api/antigravity/spec") as Promise<AgySpec>]);
    setView.setState(fresh() ? { view, spec } : { view });
  } catch (e) { setView.setState({ confirm: null }); fail(e); } finally { setView.setState({ busy: false }); }
}
