// Antigravity's settings sheet (Stage 9.5l, D451; design .wt/notes/9.5/design-agy.md §1.3, §1.4, §4.2, §5, §6.2): the
// lazy chunk ./set-open.ts fetches, opened from the switch's card on Settings > Extensions. A sheet (#agy-set, layer
// "agy-settings") with what is shared and sent (the warning), agy's path with the binary found and its version, how a run
// runs (permission mode — plan by default, skip-permissions in red —, agy's own isolation, a card for each run, resume
// after a restart, the agent and piayn's worker agent), the model (agy's list, family by family, or typed), its effort
// (not for a model whose name carries one), the time limit and auto-compact, the run spec the owner approves (argv,
// env names, folder rule, hash; Approve / Withdraw) and the steer worker (its state; Install / Update show its folder,
// files with their hashes and the hook commands first; Remove). Every server string goes in as text.
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck } from "../../ui/controls.tsx";
import { approve, askInstall, cancelInstall, closeSettings, lookups, openSettings, saveSetting, setView, workerAct, type AgyModel, type AgySettings, type WorkerView } from "./set-store.ts";
import { extCard as cardButton } from "./Card.tsx";

export { closeSettings, openSettings } from "./set-store.ts";
export { toolCard } from "./Card.tsx";
export { agyAsksState as asksState } from "./asks.ts";
/** The switch's card's Settings button (into ./index.ts's host). */
export const extCard = (host: HTMLElement): void => cardButton(host, openSettings);

const MODES = ["plan", "accept-edits", "auto", "skip-permissions"] as const;
const EFFORTS = ["", "low", "medium", "high", "xhigh", "max"] as const;
const SANDBOX_FLAG = "--sandbox";

/** A text setting: typed, saved with Save or Enter (the server's value shows again after a refusal). */
function TextSetting({ id, name, label, hint, value, list, type, disabled }: { id: string; name: keyof AgySettings; label: string; hint?: string; value: string; list?: string; type?: string; disabled: boolean }) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const save = () => {
    if (draft === value) return;
    const v = name === "timeLimitMinutes" ? Number(draft) : draft.trim();
    void saveSetting({ [name]: v } as Partial<AgySettings>).then((ok) => { if (!ok) setDraft(value); });
  };
  return (
    <div className="agy-set-field">
      <label className="agy-set-label" htmlFor={id}>{label}</label>
      <div className="agy-set-row">
        <input id={id} className="input agy-set-input" type={type ?? "text"} value={draft} list={list} spellCheck={false} autoComplete="off" disabled={disabled}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => setDraft(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } }} />
        <button className="btn btn-outline btn-sm agy-set-save" type="button" data-setting={name} disabled={disabled || draft === value} onClick={save}>{t("agy.set.save")}</button>
      </div>
      {hint ? <p id={`${id}-hint`} className="field-hint">{hint}</p> : null}
    </div>
  );
}

const familyOf = (m: AgyModel) => m.family || m.id.split("-").slice(0, 2).join("-");

function Models({ s, disabled }: { s: AgySettings; disabled: boolean }) {
  const t = useT();
  const v = useStore(setView, (x) => x);
  const models = v.models ?? [];
  const chosen = models.find((m) => m.id === s.model);
  const groups = new Map<string, AgyModel[]>();
  for (const m of models) { const f = familyOf(m); groups.set(f, [...(groups.get(f) ?? []), m]); }
  const known = !s.model || !!chosen;
  return (
    <section className="agy-set-sec" aria-labelledby="agy-set-model-h">
      <div className="agy-set-head">
        <h3 id="agy-set-model-h" className="agy-set-h">{t("agy.set.modelHead")}</h3>
        <button className="btn btn-outline btn-sm agy-set-refresh" type="button" disabled={!v.view?.enabled || v.looking} onClick={() => void lookups(true)}><Icon name="rotate-ccw" /><span>{t("agy.set.refresh")}</span></button>
      </div>
      {v.looking ? <p className="field-hint agy-set-looking">{t("agy.set.looking")}</p> : null}
      {v.lookupMsg ? <p className="agy-set-lookup-msg" role="status">{v.lookupMsg}</p> : null}
      <div className="agy-set-field">
        <label className="agy-set-label" htmlFor="agy-set-model">{t("agy.set.model")}</label>
        <select id="agy-set-model" className="input agy-set-select" value={known ? s.model : "\u0000"} disabled={disabled}
          onChange={(e) => { const m = e.currentTarget.value; if (m !== "\u0000") void saveSetting({ model: m, ...(models.find((x) => x.id === m)?.bakedEffort ? { effort: "" } : {}) }); }}>
          <option value="">{t("agy.set.modelDefault")}</option>
          {[...groups].map(([f, ms]) => <optgroup key={f} label={f}>{ms.map((m) => <option key={m.id} value={m.id}>{m.label ? `${m.label} (${m.id})` : m.id}</option>)}</optgroup>)}
          {!known ? <option value={"\u0000"}>{s.model}</option> : null}
        </select>
      </div>
      <TextSetting id="agy-set-model-id" name="model" label={t("agy.set.modelTyped")} hint={t("agy.set.modelTypedHint")} value={s.model} disabled={disabled} />
      {chosen?.bakedEffort ? <p className="field-hint agy-set-baked">{t("agy.set.effortBaked")}</p> : (
        <div className="agy-set-field">
          <label className="agy-set-label" htmlFor="agy-set-effort">{t("agy.set.effort")}</label>
          <select id="agy-set-effort" className="input agy-set-select" value={s.effort} disabled={disabled} onChange={(e) => void saveSetting({ effort: e.currentTarget.value })}>
            {EFFORTS.map((x) => <option key={x} value={x}>{x ? x : t("agy.set.effortDefault")}</option>)}
          </select>
        </div>
      )}
      <TextSetting id="agy-set-minutes" name="timeLimitMinutes" type="number" label={t("agy.set.minutes")} hint={t("agy.set.minutesHint")} value={String(s.timeLimitMinutes)} disabled={disabled} />
      <TextSetting id="agy-set-compact" name="autoCompact" label={t("agy.set.compact")} hint={t("agy.set.compactHint")} value={s.autoCompact} disabled={disabled} />
    </section>
  );
}

function Spec() {
  const t = useT();
  const v = useStore(setView, (x) => x);
  const sp = v.spec, view = v.view;
  if (!view) return null;
  const tone = view.approval === "approved" ? "ok" : view.approval === "changed" ? "warning" : "muted";
  return (
    <section className="agy-set-sec agy-set-spec" aria-labelledby="agy-set-spec-h" data-approval={view.approval}>
      <div className="agy-set-head">
        <h3 id="agy-set-spec-h" className="agy-set-h">{t("agy.set.specHead")}</h3>
        <span className={`badge badge-${tone} agy-set-approval`}>{t(`agy.set.approval.${view.approval}`)}</span>
      </div>
      <p className="field-hint">{t("agy.set.specHint")}</p>
      {sp ? (
        <dl className="agy-set-facts">
          <div><dt>{t("agy.set.argv")}</dt><dd><code className="agy-set-argv">{sp.argv.join(" ")}</code></dd></div>
          <div><dt>{t("agy.set.env")}</dt><dd><code className="agy-set-env">{sp.env.join(" ")}</code></dd></div>
          <div><dt>{t("agy.set.cwd")}</dt><dd>{t("agy.set.cwdRule")}</dd></div>
          <div><dt>{t("agy.set.hash")}</dt><dd><code className="agy-set-hash" title={sp.hash}>{sp.hash.slice(0, 16)}</code></dd></div>
        </dl>
      ) : null}
      <div className="agy-set-acts">
        <button className="btn btn-sm agy-set-approve" type="button" disabled={v.busy || !sp || view.approval === "approved"} onClick={() => sp && void approve(sp.hash)}>{t("agy.set.approve")}</button>
        <button className="btn btn-outline btn-sm agy-set-withdraw" type="button" disabled={v.busy || view.approval === "none"} onClick={() => void approve(null)}>{t("agy.set.withdraw")}</button>
      </div>
    </section>
  );
}

function WorkerConfirm({ c }: { c: WorkerView }) {
  const t = useT();
  const busy = useStore(setView, (x) => x.busy);
  return (
    <div className="agy-set-confirm" role="group" aria-labelledby="agy-set-confirm-h">
      <h4 id="agy-set-confirm-h" className="agy-set-h4">{t("agy.set.confirmHead")}</h4>
      <p className="field-hint">{t("agy.set.confirmHint")}</p>
      <dl className="agy-set-facts">
        <div><dt>{t("agy.set.folder")}</dt><dd><code className="agy-set-dir">{c.dir}</code></dd></div>
        <div><dt>{t("agy.set.files")}</dt><dd><ul className="agy-set-files">{(c.files ?? []).map((f) => <li key={f.path}><code>{f.path}</code> <span className="agy-set-sha" title={f.sha256}>{f.sha256.slice(0, 12)}</span> <span className="field-hint">{t("agy.set.bytes", { count: f.bytes })}</span></li>)}</ul></dd></div>
        <div><dt>{t("agy.set.hooks")}</dt><dd><ul className="agy-set-hooks">{(c.hooks ?? []).map((h, i) => <li key={i}><code>{h}</code></li>)}</ul></dd></div>
        <div><dt>{t("agy.set.hash")}</dt><dd><code className="agy-set-hash" title={c.hash}>{(c.hash ?? "").slice(0, 16)}</code></dd></div>
      </dl>
      <div className="agy-set-acts">
        <button className="btn btn-sm agy-set-install-ok" type="button" disabled={busy} onClick={() => void workerAct("install")}>{t(c.state === "none" ? "agy.set.install" : "agy.set.update")}</button>
        <button className="btn btn-outline btn-sm agy-set-install-no" type="button" disabled={busy} onClick={cancelInstall}>{t("agy.set.cancel")}</button>
      </div>
    </div>
  );
}

function Worker() {
  const t = useT();
  const v = useStore(setView, (x) => x);
  const w = v.worker;
  if (!w) return null;
  const st = w.state;
  return (
    <section className="agy-set-sec agy-set-worker" aria-labelledby="agy-set-worker-h" data-state={st}>
      <div className="agy-set-head">
        <h3 id="agy-set-worker-h" className="agy-set-h">{t("agy.set.workerHead")}</h3>
        <span className={`badge badge-${st === "installed" ? "ok" : st === "none" ? "muted" : "warning"} agy-set-worker-state`}>{t(`agy.set.worker.${st}`)}</span>
      </div>
      <p className="field-hint">{t(`agy.set.workerWhy.${st}`)}</p>
      {w.error ? <p className="agy-set-err">{w.error}</p> : null}
      <p className="field-hint"><code className="agy-set-dir">{w.dir}</code></p>
      {v.confirm ? <WorkerConfirm c={v.confirm} /> : (
        <div className="agy-set-acts">
          {st === "none" ? <button className="btn btn-sm agy-set-install" type="button" disabled={v.busy || !v.view?.enabled} onClick={() => void askInstall()}>{t("agy.set.install")}</button> : null}
          {st === "outdated" || st === "changed" ? <button className="btn btn-sm agy-set-install" type="button" disabled={v.busy || !v.view?.enabled} onClick={() => void askInstall()}>{t("agy.set.update")}</button> : null}
          {st === "installed" || st === "changed" || st === "outdated" ? <button className="btn btn-outline btn-sm agy-set-remove" type="button" disabled={v.busy} onClick={() => void workerAct("remove")}>{t("agy.set.remove")}</button> : null}
        </div>
      )}
    </section>
  );
}

function Body() {
  const t = useT();
  const v = useStore(setView, (x) => x);
  useLayoutEffect(() => { document.getElementById("agy-set-close")?.focus(); }, []);
  const view = v.view, s = view?.settings, dis = v.busy;
  let content: ReactNode = <p className="field-hint">{t("agy.set.loading")}</p>;
  if (view && s) {
    const agents = v.agents ?? [];
    content = (
      <>
        {!view.enabled ? <p className="agy-set-note">{t("agy.set.offNote")}</p> : !view.background ? <p className="agy-set-note">{t("agy.set.bgNote")}</p> : null}
        <section className="agy-set-sec" aria-labelledby="agy-set-agy-h">
          <h3 id="agy-set-agy-h" className="agy-set-h">{t("agy.set.agyHead")}</h3>
          <TextSetting id="agy-set-path" name="path" label={t("agy.set.path")} hint={t("agy.set.pathHint")} value={s.path} disabled={dis} />
          <p className="agy-set-found">{v.spec?.binary ? t("agy.set.found", { path: v.spec.binary, version: v.spec.version ?? "?" }) : v.spec ? t("agy.set.notFound") : ""}</p>
        </section>
        <section className="agy-set-sec" aria-labelledby="agy-set-run-h">
          <h3 id="agy-set-run-h" className="agy-set-h">{t("agy.set.runHead")}</h3>
          <div className="agy-set-field">
            <label className="agy-set-label" htmlFor="agy-set-mode">{t("agy.set.mode")}</label>
            <div className="agy-set-row">
              <select id="agy-set-mode" className="input agy-set-select" value={s.mode} disabled={dis} onChange={(e) => void saveSetting({ mode: e.currentTarget.value })}>
                {MODES.map((m) => <option key={m} value={m}>{t(`agy.set.modeName.${m}`)}</option>)}
              </select>
              {s.mode === "skip-permissions" ? <span className="badge badge-danger agy-set-skip">{t("agy.set.skipBadge")}</span> : null}
            </div>
            <p className="field-hint">{t(`agy.set.modeHint.${s.mode}`)}</p>
          </div>
          <UiCheck uiKey="agy-isolate" label={t("agy.set.isolate", { flag: SANDBOX_FLAG })} hint={t("agy.set.isolateHint")} checked={s.sandbox} disabled={dis} onChange={(on) => void saveSetting({ sandbox: on })} />
          <UiCheck uiKey="agy-each" label={t("agy.set.each")} hint={t("agy.set.eachHint")} checked={s.approveEachRun} disabled={dis} onChange={(on) => void saveSetting({ approveEachRun: on })} />
          <UiCheck uiKey="agy-resume" label={t("agy.set.resume")} hint={t("agy.set.resumeHint")} checked={s.autoResume} disabled={dis} onChange={(on) => void saveSetting({ autoResume: on })} />
          <UiCheck uiKey="agy-worker" label={t("agy.set.useWorker")} hint={t("agy.set.useWorkerHint")} checked={s.useWorker} disabled={dis} onChange={(on) => void saveSetting({ useWorker: on })} />
          <datalist id="agy-set-agents">{agents.map((a) => <option key={a.id} value={a.id}>{a.description || a.id}</option>)}</datalist>
          <TextSetting id="agy-set-agent" name="agent" label={t("agy.set.agent")} hint={t("agy.set.agentHint")} value={s.agent} list="agy-set-agents" disabled={dis} />
        </section>
        <Models s={s} disabled={dis} />
        <Spec />
        <Worker />
      </>
    );
  }
  return (
    <>
      <div className="agy-set-top">
        <h2 id="agy-set-title" className="cf-title agy-set-title"><Icon name="settings" /><span>{t("agy.set.title")}</span></h2>
        <button id="agy-set-close" className="icon-btn" type="button" aria-label={t("agy.set.close")} title={t("agy.set.close")} onClick={() => closeSettings(true)}><Icon name="x" /></button>
      </div>
      <div className="agy-set-warn" role="note">
        <p>{t("agy.set.warnShare")}</p>
        <p>{t("agy.set.warnGoogle")}</p>
      </div>
      {content}
      <p className={`agy-set-msg${v.msg?.kind === "error" ? " agy-set-msg-err" : ""}`} role="status">{v.msg?.text ?? ""}</p>
    </>
  );
}

export function AgySettingsSheet() {
  const s = useStore(setView, (x) => x);
  return (
    <Sheet id="agy-set" box="agy-set-box" panel="agy-set-pnl" title="agy-set-title" layer="agy-settings" state={s}
      onBack={() => closeSettings(true)} onBackdrop={() => closeSettings(true)} onEscape={() => closeSettings(true)}>
      <Body />
    </Sheet>
  );
}
