// Settings > General (Stage 2.4; React since Stage 8.7g, D426: was index.html's #st-general markup and app.js's
// syncSettingsGeneral, radioGroup wiring and restart). The ids, classes, data-*-opt, ARIA and texts it had: the language
// (a native select, as the login card's), the theme, the appearance (text size, width, density) with the shortcuts
// list's button, the thinking (shown or hidden, keep activity folded), the busy-input mode, the server's restart (only
// when supervised: serve's default, not --no-supervise) and About. Each row of choices is a role="radio" group: arrows, Home and End move and
// choose, Space / Enter / a click choose. The choices are this browser's: app.js applies and stores them (setTheme,
// setAppearance, setShowThinking, setFoldActivity, setBusyMode) and the ui store holds them.
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { chunk, reloadPage } from "../../core/chunk.ts";
import { api } from "../../core/api.ts";
import { i18nApi, loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon, MsgLine } from "../../ui/controls.tsx";
import { PartSelect } from "../../ui/select.tsx";
import { openKeys } from "../launcher/store.ts";
import { restartedServer } from "../../lib/core-composer.ts";
import { errText, stepIndex } from "../../lib/core-models.ts";
import { SystemFilesLines } from "../system-files/lazy.ts";
import type { DrainView } from "../../../src/shared/drain.ts";
import { DrainNotice } from "./drain.tsx";
import { drainBusy, drainStore, drainWhat, loadDrain } from "./drain-store.ts";

type T = ReturnType<typeof useT>;

// (Stage 10.2b, D483) About in a chunk of its own: this pane's chunk is General's alone, so the rules only it draws
// (./general.css) are its lazy stylesheet's, not the first one's (src/web-build.ts seenBy: one feature per chunk)
const AboutCard = lazy(() => chunk(import("../about/AboutCard.tsx").then((m) => ({ default: m.AboutCard }))));

/** A role="radio" row (app.js radioGroup + setRadio): `attr` is the data attribute naming each choice. */
function Radios({ id, labelledBy, attr, choices, value, pick }: { id: string; labelledBy: string; attr: string; choices: { v: string; label: ReactNode; title?: string; icon?: string }[]; value: string; pick: (v: string) => void }) {
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const bs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => !b.disabled), i = bs.indexOf(document.activeElement as HTMLButtonElement);
    const k = ({ ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" } as Record<string, string>)[e.key];
    if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const b = bs[stepIndex(bs.length, i, k)]!;
    b.focus();
    pick(b.getAttribute(`data-${attr}`)!);
  };
  return (
    <div id={id} className="seg st-seg" role="radiogroup" aria-labelledby={labelledBy} onKeyDown={keys}>
      {choices.map((c) => {
        const on = c.v === value;
        return (
          <button key={c.v} type="button" className="seg-btn" role="radio" {...{ [`data-${attr}`]: c.v }} title={c.title} aria-checked={on ? "true" : "false"} tabIndex={on ? 0 : -1} onClick={() => pick(c.v)}>
            {c.icon ? <Icon name={c.icon} /> : null}<span>{c.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The language picker (the dictionaries' own names): a pick fetches a dictionary not on the page first (D309). */
function LangSelect() {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLSelectElement>(null);
  const i18n = i18nApi() as (ReturnType<typeof i18nApi> & { LOCALES?: string[]; nameOf?: (c: string) => string; setLocale?: (c: string) => void; ready?: () => Promise<unknown> }) | undefined;
  // (a native listener: the page and the e2e dispatch a plain, non-bubbling "change")
  useEffect(() => {
    const sel = ref.current;
    if (!sel || !i18n?.setLocale) return;
    const pick = () => { i18n.setLocale!(sel.value); void i18n.ready?.().then(() => { if (sel.value !== i18n.locale()) sel.value = i18n.locale(); }); };
    sel.addEventListener("change", pick);
    return () => sel.removeEventListener("change", pick);
  }, []);
  useEffect(() => { const sel = ref.current; if (sel && sel.value !== locale) sel.value = locale; }, [locale]);
  // (Stage 10.2b, D483) the design system's select: the menu part over the native one (web/ui/select.tsx)
  return (
    <PartSelect name={t("lang.label")}>
      <select id="lang-select" ref={ref} className="input lang-select" defaultValue={locale}>
        {(i18n?.LOCALES ?? [locale]).map((c) => <option key={c} value={c} lang={c}>{i18n?.nameOf ? i18n.nameOf(c) : c}</option>)}
      </select>
    </PartSelect>
  );
}

/**
 * Restart server (Stage 2.5g; shown when /api/me says supervised): after the confirmation, POST /api/restart, then
 * /api/me until a new process (another boot id) answers, then a reload (a restart is mostly for changed server or
 * public/ files). Gives up after 60 s. Only this tab reloads: other tabs and devices reconnect their streams.
 * (Stage 9.7b, D454) The server checks first that the new process could come up (piayn's dependencies against bun.lock,
 * bun install when they differ, the code on disk loads): "checking" meanwhile, which can take minutes; when it could
 * not, the server goes on and the answer's reason (its English text and the install's or check's output) is shown below.
 */
function RestartCard({ t }: { t: T }) {
  const me = useStore(stores().me, (s) => s.me) as { supervised?: boolean; service?: boolean; boot?: string } | null;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: () => string; kind: string } | null>(null);
  const [detail, setDetail] = useState("");
  const waiting = useStore(drainStore, (s) => !!s.view?.waiting);
  const restart = async () => {
    if (busy || waiting) return;
    // (Stage 11.2a, D565) work going on: "when idle" (the primary button) or "now"
    const v = await loadDrain(), atWork = drainBusy(v?.counts);
    let now = false;
    const ok = await page.confirmDanger({
      title: () => t("settings.restart.title"),
      body: () => [["", t("settings.restart.confirm")], ...(atWork ? [["", t("drain.busyNow", { what: drainWhat(v!.counts, t) })] as [string, string]] : [])],
      ok: () => t(atWork ? "drain.restartIdle" : "settings.restart.button"),
      cancel: () => t("ctx.cancel"),
      ...(atWork ? { plain: true, alt: { text: () => t("drain.restartNow"), pick: () => { now = true; } } } : {}),
    });
    if (!ok && !now) return;
    if (atWork && ok) {
      const was = stores().me.getState().me?.boot;
      setMsg(null);
      setDetail("");
      try {
        const r = (await api("/api/restart?when=idle", { method: "POST", body: "{}" })) as { waiting?: boolean; drain?: DrainView };
        if (r?.drain) drainStore.setState({ view: r.drain });
        if (r?.waiting) return;
      } catch (e) {
        const err = e as ApiError;
        if (!loggedOut(err)) setMsg({ text: () => t("settings.restart.error", { error: errText(err.code, err.message, err.params) }), kind: "error" });
        return;
      }
      // (the work ended meanwhile: restarting as at once)
      setBusy(true);
      setMsg({ text: () => t("settings.restart.waiting"), kind: "" });
      return void waitNew(was);
    }
    setBusy(true);
    setMsg({ text: () => t("settings.restart.checking"), kind: "" });
    setDetail("");
    const before = stores().me.getState().me?.boot;
    try {
      await api("/api/restart", { method: "POST", body: "{}" });
    } catch (e) {
      const err = e as ApiError;
      setBusy(false);
      const has = (i18nApi() as { has?: (k: string) => boolean } | undefined)?.has;
      if (loggedOut(err)) { setMsg(null); return; }
      setMsg({ text: () => t("settings.restart.error", { error: err.code && has?.(`err.${err.code}`) ? errText(err.code, err.message, err.params) : err.message }), kind: "error" });
      // (Stage 9.7b) a check that failed: the server's reason and the output behind it
      const out = typeof err.params?.detail === "string" ? err.params.detail : "";
      if (err.code === "restart_deps" || err.code === "restart_start") setDetail([err.message, out].filter(Boolean).join("\n\n"));
      return;
    }
    setMsg({ text: () => t("settings.restart.waiting"), kind: "" });
    await waitNew(before);
  };
  const waitNew = async (before: unknown) => {
    const until = Date.now() + 60000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 500));
      const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
      if (r && r.status === 401) { reloadPage(); return; } // (the new process wants a login)
      const next = r && r.ok ? await r.json().catch(() => null) : null;
      if (restartedServer(before, next)) { reloadPage(); return; }
    }
    setBusy(false);
    setMsg({ text: () => t("settings.restart.timeout"), kind: "error" });
  };
  // (Stage 6.7e, D363) as a systemd service the restart is the whole service's, the supervisor too
  const hint = me?.service ? "settings.restart.hintService" : "settings.restart.hint";
  return (
    <section id="sg-restart-card" className="card st-card" aria-labelledby="sg-restart-h" hidden={!me?.supervised}>
      <h3 id="sg-restart-h" className="card-title">{t("settings.restart")}</h3>
      <p id="sg-restart-hint" className="field-hint">{t(hint)}</p>
      <div><button id="sg-restart" className="btn btn-outline" type="button" disabled={busy || waiting} onClick={() => void restart()}><Icon name="rotate-ccw" /><span>{t("settings.restart.button")}</span></button></div>
      <DrainNotice kind="restart" load />
      <MsgLine id="sg-restart-msg" msg={msg ? { text: msg.text(), kind: msg.kind } : null} />
      <pre id="sg-restart-detail" className="term sg-restart-detail" hidden={!detail}>{detail}</pre>
    </section>
  );
}

export default function GeneralPane() {
  const t = useT();
  // (Stage 13.3g, D675) the storage closed: the restart card first, as the setup bar's link opens this tab for it (the key keeps it the same card)
  const closed = useStore(stores().me, (s) => !!s.me?.storage), restart = <RestartCard key="restart" t={t} />;
  const ui = stores().ui;
  const theme = useStore(ui, (s) => s.themePref);
  const look = useStore(ui, (s) => s.appearance);
  const thinking = useStore(ui, (s) => s.showThinking);
  const fold = useStore(ui, (s) => s.foldActivity);
  const busyMode = useStore(stores().composer, (s) => s.busyMode); // (the composer's store since Stage 8.7a)
  const ap = (kind: string, opts: [string, string][]) => (
    <div className="gp-row"><span id={`sg-${kind}-h`} className="ap-label">{t(`appearance.${kind}`)}</span>
      <Radios id={`sg-${kind}`} labelledBy={`sg-${kind}-h`} attr={`${kind}-opt`} value={look[kind] ?? opts[0]![0]} pick={(v) => page.setAppearance(kind, v)}
        choices={opts.map(([v, k]) => ({ v, label: t(k) }))} />
    </div>
  );
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.general.lede")}</p>
      {closed ? restart : null}
      {/* (Stage 10.2b, D483; sheet s5 Settings) each section a group of rows: the name (and its hint) at the left, the
          control at the right; no card on the glass panel (web/features/settings/settings.css, ./general.css) */}
      <section className="card st-card">
        <div className="gp-row"><span className="ap-label">{t("lang.label")}</span><LangSelect /></div>
      </section>
      <section className="card st-card" aria-labelledby="sg-theme-h">
        <div className="gp-row"><h3 id="sg-theme-h" className="card-title">{t("settings.theme")}</h3>
          <Radios id="sg-theme" labelledBy="sg-theme-h" attr="theme-opt" value={theme} pick={(v) => page.setTheme(v)}
            choices={[{ v: "light", icon: "sun", label: t("theme.light") }, { v: "dark", icon: "moon", label: t("theme.dark") }, { v: "system", icon: "monitor", label: t("theme.system") }]} /></div>
      </section>
      {/* appearance (Stage 2.5u): text size, content width, density; saved in this browser, applied by theme.js */}
      <section className="card st-card" aria-labelledby="sg-look-h">
        <h3 id="sg-look-h" className="card-title">{t("settings.appearance")}</h3>
        {ap("font", [["s", "appearance.fontS"], ["m", "appearance.fontM"], ["l", "appearance.fontL"]])}
        {ap("width", [["normal", "appearance.widthNormal"], ["wide", "appearance.widthWide"], ["full", "appearance.widthFull"]])}
        {ap("density", [["comfortable", "appearance.densityComfortable"], ["compact", "appearance.densityCompact"]])}
        {/* (Stage 9.8d, D460) the glass made opaque, or opaque with strong edges; auto = the OS's choice (web/styles/glass.css) */}
        {ap("transparency", [["auto", "appearance.transparencyAuto"], ["reduce", "appearance.transparencyReduce"]])}
        {ap("contrast", [["auto", "appearance.contrastAuto"], ["more", "appearance.contrastMore"]])}
        <div className="gp-row"><button id="sg-keys" className="btn btn-outline" type="button" aria-haspopup="dialog" onClick={() => openKeys()}><Icon name="keyboard" /><span>{t("keys.title")}</span></button></div>
      </section>
      <section className="card st-card" aria-labelledby="sg-think-h">
        <div className="gp-row"><div className="gp-text"><h3 id="sg-think-h" className="card-title">{t("settings.thinking")}</h3>
          <p className="field-hint">{t("settings.thinkingHint")}</p></div>
          <Radios id="sg-think" labelledBy="sg-think-h" attr="think-opt" value={thinking ? "show" : "hide"} pick={(v) => page.setShowThinking(v === "show")}
            choices={[{ v: "show", label: t("settings.thinkingShow") }, { v: "hide", label: t("settings.thinkingHide") }]} /></div>
        {/* Keep activity folded (Stage 3.9z2, D185): this browser only (localStorage piayn.foldActivity), off by default */}
        <div className="gp-row"><label className="ui-check sg-fold">
          <input id="sg-fold" className="ui-check-input" type="checkbox" checked={fold} onChange={(e) => page.setFoldActivity(e.currentTarget.checked)} />
          <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
          <span className="ui-check-text"><span className="ui-check-label">{t("settings.foldActivity")}</span><span className="field-hint">{t("settings.foldActivityHint")}</span></span>
        </label></div>
      </section>
      <section className="card st-card" aria-labelledby="sg-busy-h">
        {/* (Stage 9.9c, D466, Q5) the one place for the default: "Now | After it" (the queue bar's buttons went) */}
        <div className="gp-row"><div className="gp-text"><h3 id="sg-busy-h" className="card-title">{t("queue.groupLabel")}</h3>
          <p className="field-hint">{t("general.busyModeHint")}</p></div>
          <Radios id="sg-busy" labelledBy="sg-busy-h" attr="busy-opt" value={busyMode} pick={(v) => page.setBusyMode(v)}
            choices={[{ v: "steer", label: t("queue.now"), title: t("queue.steerTitle") }, { v: "followUp", label: t("queue.after"), title: t("queue.followUpTitle") }]} /></div>
      </section>
      {/* (Stage 11.1l) the global SYSTEM.md / APPEND_SYSTEM.md in use ($PIAYN_HOME's; a project's own: Settings > Projects) */}
      <section id="sg-system-card" className="card st-card" aria-labelledby="sg-system-h">
        <div className="gp-row"><div className="gp-text"><h3 id="sg-system-h" className="card-title">{t("sysfiles.title")}</h3>
          <p className="field-hint">{t("sysfiles.hint")}</p>
          <Suspense fallback={null}><SystemFilesLines tab="general" /></Suspense></div></div>
      </section>
      {closed ? null : restart}
      {/* GET /api/version: piayn's version, the git commit of this checkout, Bun's version */}
      <Suspense fallback={null}><section id="sg-about-card" className="card st-card" aria-labelledby="sg-about-h"><AboutCard /></section></Suspense>
    </div>
  );
}
