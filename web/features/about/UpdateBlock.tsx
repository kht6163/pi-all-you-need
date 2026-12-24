// Settings > General > About's update block (Stage 10.9o, D548, D549; design .wt/notes/10.9/design-update.md §4.1), in
// About's lazy chunk: GET /api/update each time the general tab shows and after each SSE `update` event (the me store's
// `update`, web/core/page/me.ts onUpdate). The status line (role=status), [Update] (the card's one filled button: only
// when the checkout can move — else the reason and what to run by hand in a pre, and for a folder that is no checkout
// the release page), [Check for updates] (outlined), the release notes folded behind a toggle (aria-expanded), the last
// check's time and the daily look's switch (the server's, POST /api/update {auto}). [Update] asks first
// (page.confirmDanger: an outlined, red button), then POST /api/update/apply and holds the request: its step comes by the
// SSE event; under a supervisor the server restarts and this tab reloads once a new process answers (as the restart
// card), else the line says to restart it by hand. Notes are plain text — React text nodes only, no markup, no links
// made from them; the one link per release is the server's GitHub URL (checked again here). (Stage 10.9o P2, D551) A bun
// global package's [Update] (apply.how "package"): bun installs the release from npm or GitHub — the confirmation says so,
// and what to run by hand is a terminal's `bun install -g …`, not the piayn folder's git.
import { useEffect, useRef, useState } from "react";
import type { UpdateStatus } from "../../../src/shared/update.ts";
import { api } from "../../core/api.ts";
import { reloadPage } from "../../core/chunk.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon, MsgLine } from "../../ui/controls.tsx";
import { restartedServer } from "../../lib/core-composer.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { relTime } from "../../lib/core-sessions.ts";
import "./errors.ts";
import type { DrainView } from "../../../src/shared/drain.ts";
import { DrainNotice } from "../general/drain.tsx";
import { drainBusy, drainStore, drainWhat, loadDrain } from "../general/drain-store.ts";

type T = ReturnType<typeof useT>;
type Msg = { text: () => string; kind: string } | null;

/** The server builds release links as https://github.com/<owner>/<name>/releases/tag/<tag>: anything else is no link. */
const RELEASE_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\/v[\d.-]+$/;
const errText = (e: ApiError) => requestErrorText(e.code, e.message, e.params);
const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null);

/** The status line: an update's step, off, a restart to take, checking, a newer release, never checked (or failed), up to date. */
export function updateLine(s: UpdateStatus, step: string | undefined, t: T): string {
  if (step) return t("update.applying", { step: t(`update.step.${step}`) });
  if (s.unfinished) return t(s.unfinished.what === "deps" ? "update.depsNotBack" : "update.notBack"); // (Stage 13.2f: never "restart to run it")
  if (s.source === "off") return t("update.off");
  if (s.restartNeeded && s.disk) return t("update.restartNeeded", { version: s.disk.version });
  if (s.checking) return t("update.checking");
  if (s.available && s.latest) return t("update.available", { version: s.latest.version });
  if (!s.checkedAt) return s.lastError ? t("update.failed", { error: requestErrorText(s.lastError.code) }) : t("update.never");
  return t(s.ahead ? "update.newer" : "update.current");
}

export function UpdateBlock() {
  const t = useT();
  const shown = useStore(stores().ui, (s) => (s.settingsTab === "general" ? s.tabShown : 0));
  const badge = useStore(stores().me, (s) => s.update);
  const [st, setSt] = useState<UpdateStatus | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [detail, setDetail] = useState("");
  const [cmds, setCmds] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [liveStep, setLiveStep] = useState<string | undefined>();
  const drainWaits = useStore(drainStore, (s) => !!s.view?.waiting);
  const seq = useRef(0);
  const load = async () => {
    const n = ++seq.current;
    try {
      const v = (await api("/api/update")) as UpdateStatus;
      if (n === seq.current && v && typeof v === "object") setSt(v);
    } catch {} // (a sign-out shows the login; another failure keeps what was shown)
  };
  useEffect(() => { if (shown) void load(); }, [shown]);
  // the SSE event: its step at once, then the whole status again
  useEffect(() => {
    if (!badge) return;
    setLiveStep(badge.applying?.step);
    if (st) void load();
  }, [badge]);
  if (!st) return null;

  const step = liveStep ?? st.applying?.step ?? (applying ? "fetch" : undefined);
  const busy = applying || !!step || drainWaits;
  const a = st.available ? st.apply : undefined;
  // (while an update runs the status has no `apply`: [Update] stays, disabled)
  const canApply = st.available && !!st.latest && !st.restartNeeded && (!!a?.ok || !!step);
  const refused = a && !a.ok && !step ? a : undefined;
  const hand = (step ? undefined : st.unfinished?.commands) ?? cmds ?? strings(refused?.params?.commands);
  const lock = step ? undefined : st.unfinished?.lock;
  const link = st.latest && RELEASE_URL.test(st.latest.url) && (refused?.code === "update_not_git" || refused?.code === "update_no_git") ? st.latest.url : "";
  const failedLate = st.lastError && st.checkedAt && st.lastError.at > st.checkedAt ? st.lastError : undefined;
  const line: Msg = msg
    ?? (refused ? { text: () => requestErrorText(refused.code, "", refused.params), kind: "" } : null)
    ?? (failedLate ? { text: () => t("update.failed", { error: requestErrorText(failedLate.code) }), kind: "" } : null);

  const setAuto = async (on: boolean) => {
    try {
      const r = (await api("/api/update", { method: "POST", body: JSON.stringify({ auto: on }) })) as { status?: UpdateStatus };
      if (r?.status) setSt(r.status);
    } catch (e) { if (!loggedOut(e)) setMsg({ text: () => errText(e as ApiError), kind: "error" }); }
  };
  const check = async () => {
    if (busy || checking) return;
    setChecking(true);
    setMsg(null);
    try {
      const r = (await api("/api/update/check", { method: "POST", body: "{}" })) as { status?: UpdateStatus };
      if (r?.status) setSt(r.status);
      void load(); // (the answer has no `apply`: whether [Update] can move the checkout)
    } catch (e) {
      if (!loggedOut(e)) setMsg({ text: () => errText(e as ApiError), kind: "error" });
    } finally { setChecking(false); }
  };
  const apply = async () => {
    if (busy || !st.latest) return;
    const pk = a?.ok && a.how === "package" ? a : undefined;
    const p = { from: st.disk?.version ?? st.current.version, to: st.latest.version, repo: st.source, where: pk?.via === "github" ? "GitHub" : "npm" }, tag = st.latest.tag;
    const body = pk ? (st.supervised ? "update.confirmPackage" : "update.confirmPackageManual") : st.supervised ? "update.confirm" : "update.confirmManual";
    // (Stage 11.2a, D565) under a supervisor with work going on: "when idle" (the primary button) or "now"
    const v = st.supervised ? await loadDrain() : null, atWork = drainBusy(v?.counts);
    let now = false;
    const yes = await page.confirmDanger({
      title: () => t("update.confirmTitle"),
      body: () => [["", t(body, p)], ...(atWork ? [["", t("drain.busyNow", { what: drainWhat(v!.counts, t) })] as [string, string]] : [])],
      ok: () => t(atWork ? "drain.updateIdle" : "update.apply"),
      cancel: () => t("ctx.cancel"),
      ...(atWork ? { plain: true, alt: { text: () => t("drain.updateNow"), pick: () => { now = true; } } } : {}),
    });
    if (!yes && !now) return;
    const idle = atWork && yes;
    setApplying(true);
    setMsg(null);
    setDetail("");
    setCmds(null);
    const before = stores().me.getState().me?.boot;
    let r: { restart?: string; installed?: boolean; waiting?: boolean; drain?: DrainView };
    try {
      r = (await api("/api/update/apply", { method: "POST", body: JSON.stringify(idle ? { tag, when: "idle" } : { tag }) })) as typeof r;
    } catch (e) {
      const err = e as ApiError, q = err.params ?? {};
      setApplying(false);
      setLiveStep(undefined);
      if (loggedOut(err)) return;
      setMsg({ text: () => [errText(err), q.rolledBack ? t("update.rolledBack") : ""].filter(Boolean).join(" "), kind: "error" });
      // the output behind a failed check, fetch or move (masked by the server)
      if (typeof q.detail === "string" && q.detail) setDetail([err.message, q.detail].join("\n\n"));
      setCmds(strings(q.commands));
      void load();
      return;
    }
    if (r?.waiting) {
      // it waits for the work to end (the line under the buttons: DrainNotice)
      if (r.drain) drainStore.setState({ view: r.drain });
      setApplying(false);
      setLiveStep(undefined);
      return;
    }
    if (r?.restart === "auto") {
      // the server restarts after its answer: a new process (another boot id) answering reloads this tab
      setMsg({ text: () => t("settings.restart.waiting"), kind: "" });
      const until = Date.now() + (r.installed ? 180_000 : 60_000);
      while (Date.now() < until) {
        await new Promise((res) => setTimeout(res, 500));
        const res = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
        if (res && res.status === 401) { reloadPage(); return; }
        const next = res && res.ok ? await res.json().catch(() => null) : null;
        if (restartedServer(before, next)) { reloadPage(); return; }
      }
      setApplying(false);
      setMsg({ text: () => t("settings.restart.timeout"), kind: "error" });
      return;
    }
    setApplying(false);
    setLiveStep(undefined);
    setMsg({ text: () => t("update.doneManual"), kind: "" });
    void load();
  };

  const off = st.source === "off";
  return (
    <div id="sg-update" className="sg-update" role="group" aria-labelledby="sg-update-h">
      <h4 id="sg-update-h" className="sg-update-h">{t("update.title")}</h4>
      <p id="sg-update-status" className="sg-update-status" role="status">{updateLine(st, step, t)}</p>
      <div className="sg-update-acts">
        {canApply ? <button id="sg-update-apply" className="btn btn-primary" type="button" disabled={busy} onClick={() => void apply()}>{t("update.apply")}</button> : null}
        {off ? null : <button id="sg-update-check" className="btn btn-outline" type="button" disabled={busy || checking || st.checking} onClick={() => void check()}>{t("update.check")}</button>}
        {link ? <a className="sg-update-open btn btn-outline" href={link} target="_blank" rel="noopener noreferrer"><span>{t("update.openRelease")}</span><Icon name="external" /></a> : null}
      </div>
      <DrainNotice kind="update" />
      <MsgLine id="sg-update-msg" msg={line ? { text: line.text(), kind: line.kind } : null} />
      {hand ? <p className="field-hint sg-update-hint">{lock ? `${t("update.lockLeft", { path: lock })} ` : ""}{t(hand.some((c) => /^bun \w+ -g /.test(c)) ? "update.commandsHintPackage" : "update.commandsHint")}</p> : null}
      <pre id="sg-update-commands" className="term sg-update-pre" hidden={!hand}>{hand ? hand.join("\n") : ""}</pre>
      <pre id="sg-update-detail" className="term sg-update-pre" hidden={!detail}>{detail}</pre>
      {st.releases.length ? (
        <button id="sg-update-notes-toggle" className="btn btn-ghost sg-update-toggle" type="button" aria-expanded={open ? "true" : "false"} aria-controls="sg-update-notes" onClick={() => setOpen(!open)}>
          <Icon name="chevron" /><span>{t("update.notes", { count: st.releases.length })}</span>
        </button>
      ) : null}
      <div id="sg-update-notes" className="sg-update-notes" hidden={!open || !st.releases.length}>
        {open ? st.releases.map((r) => (
          <section key={r.tag} className="sg-update-rel">
            <p className="sg-update-rel-h">
              <span className="sg-update-ver">{r.version}</span>
              {r.publishedAt ? <span className="muted">{` · ${relTime(r.publishedAt)}`}</span> : null}
              {RELEASE_URL.test(r.url) ? <>{" · "}<a className="sg-update-link" href={r.url} target="_blank" rel="noopener noreferrer">{t("update.openRelease")}</a></> : null}
            </p>
            <div className="sg-update-note">{r.notes}</div>
          </section>
        )) : null}
        {open && st.more ? <p className="field-hint">{t("update.notesMore")}</p> : null}
      </div>
      {st.checkedAt ? <p id="sg-update-last" className="field-hint">{t("update.lastChecked", { when: relTime(st.checkedAt) })}</p> : null}
      {off ? null : (
        <label className="ui-check sg-update-auto">
          <input id="sg-update-auto" className="ui-check-input" type="checkbox" checked={st.auto} onChange={(e) => void setAuto(e.currentTarget.checked)} />
          <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
          <span className="ui-check-text"><span className="ui-check-label">{t("update.auto")}</span><span className="field-hint">{t("update.autoHint")}</span></span>
        </label>
      )}
    </div>
  );
}
