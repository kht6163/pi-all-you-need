// Settings > Providers' pane (Stage 2.1–2.5l, 4.7q; React since Stage 8.7h, the tab's lazy chunk — was index.html's
// #st-providers and app.js's providers and sign-in sections): the lede, the search and "Check all", the message line,
// the CLIProxyAPI card (its address + key form, fetched model list and default model), the OpenAI-compatible
// endpoints' card (web/features/endpoints), one row per built-in provider (legacy ones in a fold) with the sign-in card
// in its row, and the "Wait for a limit" card (web/features/limits). Every server string goes in as text.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { stores, useStore } from "../../core/store.ts";
import { Icon, UiCheck } from "../../ui/controls.tsx";
import EndpointsCard from "../endpoints/EndpointsCard.tsx";
import { LimitsCard } from "../limits/SettingsCard.tsx";
import { closeSettings } from "../settings/frame.ts";
import { FlowCard } from "./Flow.tsx";
import {
  checkAll, chooseModel, focused, loadProvider, localError, logoutProvider, pv, pvRequest, rowsLocked, selectedModel, setResponses, startFlow,
  txt, typeKey, typeUrl, type PvState,
} from "./store.ts";
import { filterModels, filterProviders, groupModels, lockText, modelLabel, modelTags, normalizeBaseUrl, providerErrorText, providerRowStatus, providerStatus, signInText, sortProviders } from "../../lib/core-pane-providers.ts";

/** Esc in a filled search box clears it (and nothing else: settings stays open). */
const clearOnEsc = (set: (v: string) => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "Escape" && e.currentTarget.value) { e.preventDefault(); e.stopPropagation(); set(""); }
};

function Search({ id, cls, value, set, label, placeholder }: { id: string; cls: string; value: string; set: (v: string) => void; label: string; placeholder: string }) {
  return (
    <label className={`search ${cls}`}><Icon name="search" />
      <input id={id} type="search" placeholder={placeholder} aria-label={label} autoComplete="off" enterKeyHint="search" value={value}
        onChange={(e) => set(e.currentTarget.value)} onKeyDown={clearOnEsc(set)} />
    </label>
  );
}

function BusyLabel({ on, icon, label }: { on: boolean; icon: string; label: string }) {
  const t = useT();
  return on ? <><Icon name="loader" cls="spin" /><span>{t("pv.loading")}</span></> : <><Icon name={icon} /><span>{label}</span></>;
}

/** The CLIProxyAPI default model's list: radio rows by owner (the non-chat models in a fold), filtered by #pv-q. */
function ModelList({ s, q }: { s: PvState; q: string }) {
  const t = useT();
  const models: any[] = (s.provider && s.provider.models) || [];
  const sel = selectedModel(s), locked = rowsLocked(s);
  const keep: Set<string> = filterModels(models, q);
  const groups: { label: string; models: any[]; hidden: boolean }[] = groupModels(models);
  // the non-chat group: open while a search matches in it; with no search as the person left it (at first: open when it
  // holds the selected model)
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const input = e.target as HTMLInputElement;
    if (!input || input.name !== "pv-model" || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    // arrows move between the visible rows without choosing (each choice saves a default for every session)
    if (step || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("label[data-id]")].filter((r) => r.offsetParent !== null);
      const i = rows.findIndex((r) => r.contains(input));
      const j = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, i + step!));
      const next = rows[j]?.querySelector("input");
      if (next) { next.focus(); next.scrollIntoView?.({ block: "nearest" }); }
    } else if (e.key === "Enter") { e.preventDefault(); if (!input.checked) input.click(); }
  };
  const row = (m: any) => (
    <label key={m.id} className={`pv-model${m.id === sel ? " selected" : ""}${locked ? " locked" : ""}`} data-id={m.id} hidden={!keep.has(m.id)}
      title={m.api === "anthropic-messages" ? "Anthropic Messages API" : m.api === "openai-responses" ? "OpenAI Responses API" : "OpenAI Chat Completions API"}>
      <input type="radio" name="pv-model" value={m.id} checked={m.id === sel} aria-disabled={locked ? "true" : undefined}
        onChange={() => { if (!rowsLocked()) void chooseModel(m.id); }} />
      <span className="pv-text"><span className="pv-name">{m.name || m.id}</span><span className="pv-id">{m.id}</span></span>
      <span className="pv-tags">{(modelTags(m) as string[]).map((tg, i) => <span key={i} className="tag">{tg}</span>)}</span>
    </label>
  );
  return (
    <div id="pv-models" className="pv-models" role="radiogroup" aria-labelledby="pv-model-h" onKeyDown={keys}>
      {groups.map((g) => {
        const none = g.models.every((m) => !keep.has(m.id));
        const head = <>{g.hidden ? t("pv.group.hiddenFull") : g.label}<span className="pv-count">{g.models.length}</span></>;
        if (!g.hidden) {
          return <div key={`g:${g.label}`} className="pv-group" role="group" aria-label={t("pv.group.label", { label: g.label, count: g.models.length })} hidden={none}><div className="pv-group-h">{head}</div>{g.models.map(row)}</div>;
        }
        const open = q.trim() ? !none : userOpen ?? g.models.some((m) => m.id === sel);
        return (
          <details key="hidden" className="pv-group pv-hidden" hidden={none} open={open}
            onToggle={(e) => { if (!q.trim() && e.currentTarget.open !== open) setUserOpen(e.currentTarget.open); }}>
            <summary>{head}</summary>{g.models.map(row)}
          </details>
        );
      })}
    </div>
  );
}

/** The CLIProxyAPI card: open while the person left it so (localStorage), its status from the providers list's row. */
function CustomCard({ s, custom, hidden }: { s: PvState; custom: any; hidden: boolean }) {
  const t = useT();
  const card = useRef<HTMLDetailsElement>(null), key = useRef<HTMLInputElement>(null), form = useRef<HTMLFormElement>(null);
  const [q, setQ] = useState("");
  // "fetched N minutes ago" stays current
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(id); }, []);
  useEffect(() => { try { if (card.current) card.current.open = localStorage.getItem("piayn-pv-card") === "1"; } catch {} }, []);
  const p = s.provider || {};
  const st = providerStatus(p, Date.now());
  const locked = !!p.managedExternally, dirty = s.url !== null || s.keyTyped;
  const url = s.url ?? (p.baseUrl || (p.modelCount ? "" : "http://127.0.0.1:8317"));
  const serverErr = p.lastError ? providerErrorText(p.lastError.code, p.lastError.message, p.lastError.params) : p.status === "error" && p.error ? t("pv.configUnusable", { error: p.error }) : "";
  const err = s.busy ? "" : txt(s.pvLocal) || txt(s.pvError) || serverErr;
  const meta = s.pvMeta ?? { text: st.meta, level: st.level === "ok" ? "" : st.level };
  const m = p.model || {}, models: any[] = Array.isArray(p.models) ? p.models : [];
  const lock = m.pinned ? lockText(m.source, m.current) : "";
  const modelMsg = s.modelMsg ?? (m.savedMissing && m.saved ? { text: t("pv.savedMissing", { saved: m.saved, current: modelLabel(m.current, models) }), kind: "warn" } : null);
  const keep: Set<string> = filterModels(models, q);
  const cStatus = custom ? providerRowStatus(custom) : null;
  const [p1a, p1b] = t("pv.help.p1").split("{path}");
  // after a save or refresh (the inputs were disabled, so the focus fell to <body>): where the keyboard continues
  useLayoutEffect(() => {
    const to = s.refocus;
    if (!to) return;
    focused();
    const u = stores().ui.getState(), a = document.activeElement;
    if (u.page !== "settings" || u.settingsTab !== "providers" || (a && a !== document.body)) return;
    const box = form.current?.parentElement;
    const rowInput = (id: string | null) => (id ? box?.querySelector<HTMLElement>(`#pv-models label[data-id="${CSS.escape(id)}"]:not([hidden]) input`) : null);
    const n = to === "model" ? rowInput(selectedModel()) || document.getElementById("pv-save")
      : to.startsWith("model:") ? rowInput(to.slice(6)) || rowInput(selectedModel())
      : document.getElementById(to === "save" ? "pv-save" : to === "refresh" ? "pv-refresh" : to);
    if (n && !(n as HTMLButtonElement).disabled) n.focus();
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n: any = normalizeBaseUrl(url);
    if (!n.ok) { localError(() => providerErrorText(n.code)); document.getElementById("pv-url")?.focus(); return; }
    const k = (key.current?.value || "").trim();
    const sameBase = p.baseUrl === n.url;
    if (!k && !(p.keyStored && sameBase)) {
      const baseChanged = !!p.keyStored;
      localError(() => providerErrorText("key_required", "", { baseChanged }));
      key.current?.focus();
      return;
    }
    typeUrl(n.url);
    void pvRequest("/api/provider", k ? { baseUrl: n.url, apiKey: k } : { baseUrl: n.url }, "save", key.current);
  };
  return (
    <details id="pv-card" ref={card} className="card prov-custom" hidden={hidden}
      onToggle={(e) => { try { localStorage.setItem("piayn-pv-card", e.currentTarget.open ? "1" : "0"); } catch {} }}>
      <summary className="prov-sum"><span className="prov-text"><span className="prov-name">{t("prov.custom_cliproxy")}</span>
        <span id="pv-card-status" className="prov-status" data-tone={cStatus?.tone}>{cStatus ? cStatus.text + (custom.configured && custom.modelCount ? ` · ${t("prov.models_n", { count: custom.modelCount })}` : "") : ""}</span></span><Icon name="chevron" cls="chev" /></summary>
      <div className="prov-custom-body">
        <p className="pv-lede">{t("pv.lede")}</p>
        <p id="pv-legacy" className="pv-banner" hidden={!(locked || p.managed === false)}>
          {locked ? t("pv.legacyExternal") : p.managed === false ? (p.envVar ? t("pv.legacyHandEnv", { name: p.envVar }) : t("pv.legacyHand")) : ""}
        </p>
        {/* method=post: should a submit ever bypass the page's handler, the key never lands in a URL query */}
        <form id="pv-form" ref={form} className="card pv-sub" method="post" action="/api/provider" noValidate aria-busy={s.busy ? "true" : "false"} onSubmit={submit}>
          <label className="field"><span className="field-label">{t("pv.urlLabel")}</span>
            <input id="pv-url" className="input" type="url" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} required
              placeholder="http://127.0.0.1:8317" value={url} disabled={!!s.busy || locked} onChange={(e) => typeUrl(e.currentTarget.value)} />
            <span className="field-hint">{t("pv.urlHint")}</span></label>
          <label className="field"><span className="field-label">{t("pv.keyLabel")}</span>
            {/* write-only: uncontrolled, read once for the POST body (the value is never written by the page) */}
            <input id="pv-key" ref={key} className="input" type="password" autoComplete="new-password" autoCapitalize="off" spellCheck={false}
              placeholder={st.keyPlaceholder} disabled={!!s.busy || locked} onInput={(e) => typeKey(e.currentTarget.value !== "")} />
            <span id="pv-key-hint" className="field-hint">{st.keyHint}</span></label>
          <div className="pv-actions">
            <button id="pv-save" type="submit" className="btn btn-primary" disabled={!!s.busy || locked}><BusyLabel on={s.busy === "save"} icon="check" label={t("pv.load")} /></button>
            <button id="pv-refresh" type="button" className="btn btn-outline" disabled={!!s.busy || locked || (!p.modelCount && !p.keyStored) || dirty}
              title={t(dirty ? "pv.refreshDirty" : "pv.refreshTitle")} onClick={() => void pvRequest("/api/provider/refresh", {}, "refresh", null)}>
              <BusyLabel on={s.busy === "refresh"} icon="rotate-ccw" label={t("pv.reload")} /></button>
          </div>
          <p id="pv-error" className="pv-banner error" role="alert" hidden={!err}>{err}</p>
          <p id="pv-meta" className={`pv-meta ${meta.level}`.trim()} role="status">{meta.text}</p>
          <button id="pv-start" type="button" className="btn btn-outline" hidden={!s.start} onClick={closeSettings}>{t("pv.start")}</button>
        </form>
        <section className="card pv-sub" aria-labelledby="pv-model-h">
          <h3 id="pv-model-h" className="card-title">{t("pv.modelTitle")}</h3>
          <p className="field-hint">{t("pv.modelHint")}</p>
          <div id="pv-current" className="pv-current"><span id="pv-current-name" className="pv-name">{m.current ? modelLabel(m.current, models) : t("model.unset")}</span><span id="pv-current-id" className="pv-id">{m.current || ""}</span></div>
          <p id="pv-model-msg" className={`pv-meta ${modelMsg ? modelMsg.kind : ""}`.trim()} role="status" hidden={!modelMsg}>{modelMsg ? modelMsg.text : ""}</p>
          <p id="pv-lock" className="pv-banner" hidden={!lock}>{lock}</p>
          <Search id="pv-q" cls="pv-search" value={q} set={setQ} label={t("pv.searchLabel")} placeholder={t("pv.searchPlaceholder")} />
          <ModelList s={s} q={q} />
          <p id="pv-empty" className="pv-empty" hidden={!!models.length && !!keep.size}>{!models.length ? t("pv.emptyList") : !keep.size ? t("pv.noMatch", { query: q.trim() }) : ""}</p>
        </section>
        {/* (Stage 10.4r, D506) pure Codex models through the Responses API; off: Chat Completions as before */}
        <section className="card pv-sub" id="pv-responses-card" hidden={!models.length}>
          <UiCheck uiKey="pv-responses" label={t("pv.responses")} hint={t(p.codexCount ? "pv.responsesHint" : "pv.responsesNone")}
            checked={p.responses !== false} disabled={!!s.respBusy || !!s.busy || locked} onChange={(on) => void setResponses(on)} />
          <p id="pv-responses-msg" className={`pv-meta ${s.respMsg ? s.respMsg.kind : ""}`.trim()} role="status" hidden={!s.respMsg}>{s.respMsg ? s.respMsg.text : ""}</p>
        </section>
        <details className="pv-help card pv-sub"><summary>{t("pv.help.summary")}</summary>
          <p>{p1a}{p1b !== undefined ? <><code>$PIAYN_HOME/data/provider-key</code>{p1b}</> : null}</p>
          <p>{t("pv.help.p2")}</p>
        </details>
      </div>
    </details>
  );
}

function provButton(label: string, icon: string, onClick: () => void, cls?: string) {
  return <button key={icon} type="button" className={`btn btn-sm ${cls || "btn-outline"}`} onClick={onClick}><Icon name={icon} /><span>{label}</span></button>;
}

function ProviderRow({ r, s }: { r: any; s: PvState }) {
  const t = useT();
  const st = providerRowStatus(r);
  const hint = st.envManaged ? t("prov.env_hint") : r.extra && !r.configured ? t(`prov.extra.${r.extra}`) : "";
  return (
    <div className="prov-row" role="listitem" data-id={r.id}>
      <div className="prov-head">
        <div className="prov-text">
          <span className="prov-name"><span className="prov-dot" data-tone={st.tone} /><span>{r.name}</span>{r.legacy ? <span className="tag">{t("prov.legacy")}</span> : null}</span>
          <span className="prov-status" data-tone={st.tone}>{st.text + (r.configured && r.modelCount ? ` · ${t("prov.models_n", { count: r.modelCount })}` : "")}</span>
          {hint ? <span className="prov-hint">{hint}</span> : null}
        </div>
        <div className="prov-actions">
          {/* (Stage 9.8c, D458) one filled button a screen (the pane's save): a row's sign-in is an outline button */}
          {r.oauth ? provButton(signInText(r), "log-in", () => void startFlow(r, "oauth"), "btn-outline") : null}
          {r.apiKeyLogin ? provButton(t("prov.api_key"), "key", () => void startFlow(r, "api_key"), "btn-outline") : null}
          {st.canLogout ? provButton(t("prov.logout"), "log-out", () => void logoutProvider(r), "btn-ghost") : null}
        </div>
      </div>
      {s.flow && s.flow.provider === r.id ? <FlowCard f={s.flow} /> : null}
    </div>
  );
}

export default function ProvidersPane() {
  const t = useT();
  const s = useStore(pv, (x) => x);
  const showing = usePaneShown("providers");
  useEffect(() => { if (showing) void loadProvider(); }, [showing]);
  const [q, setQ] = useState("");
  const [legacyOpen, setLegacyOpen] = useState(false);
  const all: any[] = s.rows || [];
  const custom = all.find((r) => r.kind === "custom");
  const shown: any[] = s.rows ? filterProviders(sortProviders(all), q) : [];
  // (Stage 4.7q) the OpenAI-compatible endpoints (kind "endpoint") have their own card
  const builtins = shown.filter((r) => r.kind !== "custom" && r.kind !== "endpoint"), old = builtins.filter((r) => r.legacy);
  const oldOpen = legacyOpen || !!q.trim() || old.some((r) => s.flow && s.flow.provider === r.id);
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("prov.lede")}</p>
      <div className="prov-tools">
        <Search id="prov-q" cls="prov-search" value={q} set={setQ} label={t("prov.search")} placeholder={t("prov.search")} />
        <button id="prov-check" type="button" className="btn btn-outline" disabled={s.checking} onClick={() => void checkAll()}><Icon name="rotate-ccw" /><span>{t(s.checking ? "prov.checking" : "prov.check")}</span></button>
      </div>
      <p id="prov-msg" className={`pv-meta ${s.msg ? s.msg.kind : ""}`.trim()} role="status" hidden={!s.msg}>{s.msg ? s.msg.fn() : ""}</p>
      <CustomCard s={s} custom={custom} hidden={!!s.rows && !!custom && !shown.includes(custom)} />
      {/* OpenAI-compatible endpoints (Stage 4.7q, D229) */}
      <details id="ep-card" className="card prov-custom ep-card"><EndpointsCard /></details>
      <div id="prov-list" className="prov-list" role="list" aria-label={t("prov.list_label")}>
        {builtins.filter((r) => !r.legacy).map((r) => <ProviderRow key={r.id} r={r} s={s} />)}
        {old.length ? (
          <details className="prov-legacy" open={oldOpen} onToggle={(e) => { if (!q.trim() && e.currentTarget.open !== oldOpen) setLegacyOpen(e.currentTarget.open); }}>
            <summary>{t("prov.legacy_group", { count: old.length })}</summary>
            {old.map((r) => <ProviderRow key={r.id} r={r} s={s} />)}
          </details>
        ) : null}
      </div>
      <p id="prov-empty" className="pv-empty" hidden={!s.rows || shown.length > 0}>{s.rows && !shown.length ? t("prov.no_match", { query: q.trim() }) : ""}</p>
      <LimitsCard />
    </div>
  );
}

