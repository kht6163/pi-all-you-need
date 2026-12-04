// OpenAI-compatible endpoints (Stage 4.7q, D229; adapted from pi-pocket (MIT) #255 703df0df
// web/sheets/custom-providers.js and 57460c19; React since Stage 8.2d, a lazy chunk): the foldable card right under the
// CLIProxyAPI card in Settings > Providers (index.html's <details id="ep-card">, drawn into). It lists the endpoints
// with Edit and Remove; its form adds or edits one: name, base URL, API key (or No key), Find models, the models found as
// checkboxes and ids typed by hand. (Stage 5.0f, D264) Under each model found, a folded "More" says what it can do and
// costs; its line says it in short. The key field is a password the page never fills again. A div, not a form: no
// login-form heuristics over the key field. Only the app's own controls (UiCheck, UiInput).
import { useEffect, useLayoutEffect, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput } from "../../ui/controls.tsx";
import { bump, close, ep, find, load, open, remove, save, type Draft, type EpState, type Model, type Row } from "./model.ts";
import { ENDPOINT_LEVELS, ENDPOINT_MAX_MODELS, endpointMetaDraft, endpointMetaSummary, endpointStatus, endpointThinkingOn, endpointWindow } from "../../lib/endpoints.ts";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const t = useT();
  return <div className="field"><span className="field-label">{t(label)}</span>{children}{hint ? <span className="field-hint">{t(hint)}</span> : null}</div>;
}

function RowView({ r, s }: { r: Row; s: EpState }) {
  const t = useT();
  const dis = !!s.busy || !!s.draft;
  const b = (label: string, ic: string, key: string, fn: () => void, cls: string) => (
    <button type="button" className={`btn btn-sm ${cls}`} data-ui-key={`${key}:${r.id}`} disabled={dis} onClick={fn}><Icon name={ic} /><span>{label}</span></button>
  );
  return (
    <div className="prov-row ep-row" data-id={r.id}>
      <div className="prov-head">
        <div className="prov-text">
          <span className="prov-name"><span className="prov-dot" data-tone={r.key === "missing" ? "warn" : "ok"} /><span>{r.name}</span></span>
          <span className="prov-status ep-url">{r.baseUrl}</span>
          <span className="prov-hint ep-status">{endpointStatus(r)}</span>
        </div>
        <div className="prov-actions">
          {b(t("ep.edit"), "pencil", "ep-edit", () => open(r), "btn-outline")}
          {b(t("ep.remove"), "trash", "ep-remove", () => void remove(r), "btn-ghost")}
        </div>
      </div>
    </div>
  );
}

/** A model's meta under its row (Stage 5.0f): folded, its line saying it in short; open, the controls. */
function Meta({ d, m, busy }: { d: Draft; m: Model; busy: boolean }) {
  const t = useT();
  if (!d.metas.has(m.id)) d.metas.set(m.id, endpointMetaDraft(m));
  const x = d.metas.get(m.id), k = (s: string) => `ep-meta:${m.id}:${s}`;
  const isOpen = d.metaOpen.has(m.id);
  const change = (f: () => void) => { f(); bump(); };
  const input = (key: string, value: string, set: (v: string) => void, ph: string, label: string) => (
    <UiInput uiKey={k(key)} value={value} onInput={(v) => change(() => set(v))} placeholder={ph} label={label} mono disabled={busy} />
  );
  return (
    // (its controls are made only while it is open: the form stays small with hundreds of models)
    <details className="ep-meta" open={isOpen} onToggle={(e) => { const o = e.currentTarget.open; if (o !== d.metaOpen.has(m.id)) change(() => { if (o) d.metaOpen.add(m.id); else d.metaOpen.delete(m.id); }); }}>
      <summary className="ep-meta-sum" data-ui-key={k("sum")}><span className="ep-meta-more">{t("ep.meta.more")}</span><span className="ep-meta-line">{endpointMetaSummary(x) || t("ep.meta.sumNone")}</span></summary>
      {isOpen ? (
        <div className="ep-meta-body">
          <UiCheck uiKey={k("images")} label={t("ep.meta.images")} hint={t("ep.meta.imagesHint")} checked={x.images} onChange={(on) => change(() => { x.images = on; })} disabled={busy} />
          <UiCheck uiKey={k("thinking")} label={t("ep.meta.thinking")} hint={t("ep.meta.thinkingHint")} checked={x.thinking} onChange={(on) => change(() => { if (on) endpointThinkingOn(x); else x.thinking = false; })} disabled={busy} />
          {x.thinking ? (
            <div className="ep-meta-levels" role="group" aria-label={t("ep.meta.thinking")}>
              {(ENDPOINT_LEVELS as string[]).map((l) => {
                const tier = x.tiers[l];
                return (
                  <div key={l} className="ep-meta-level">
                    <UiCheck uiKey={k(`lv:${l}`)} label={l} checked={tier.on} onChange={(on) => change(() => { tier.on = on; })} disabled={busy} />
                    {tier.on ? input(`lvv:${l}`, tier.value, (v) => { tier.value = v; }, l === "off" ? t("ep.meta.offNothing") : l, t("ep.meta.value", { level: l })) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
          <div className="ep-meta-grid">
            <Field label="ep.meta.window">{input("window", x.window, (v) => { x.window = v; }, "128000", t("ep.meta.window"))}</Field>
            <Field label="ep.meta.maxTokens">{input("max", x.maxTokens, (v) => { x.maxTokens = v; }, "16000", t("ep.meta.maxTokens"))}</Field>
          </div>
          <UiCheck uiKey={k("free")} label={t("ep.meta.free")} hint={t("ep.meta.freeHint")} checked={x.free} onChange={(on) => change(() => { x.free = on; })} disabled={busy} />
          {!x.free ? (
            <>
              <div className="ep-meta-grid ep-meta-prices">
                {([["input", "ep.meta.priceIn"], ["output", "ep.meta.priceOut"], ["cacheRead", "ep.meta.priceCacheRead"], ["cacheWrite", "ep.meta.priceCacheWrite"]] as const).map(([f, label]) => (
                  <Field key={f} label={label}>{input(`p:${f}`, x.price[f], (v) => { x.price[f] = v; }, "0", t(label))}</Field>
                ))}
              </div>
              <span className="field-hint">{t("ep.meta.priceHint")}</span>
            </>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}

function Editor({ d, s }: { d: Draft; s: EpState }) {
  const t = useT();
  const busy = !!s.busy;
  const edit = (f: () => void) => { f(); bump(); };
  const title = t(d.id ? "ep.editTitle" : "ep.addTitle");
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const tg = e.target as HTMLInputElement;
    if (e.key === "Enter" && tg instanceof HTMLInputElement && tg.type !== "checkbox" && !s.busy) { e.preventDefault(); void save(); }
    if (e.key === "Escape" && !s.busy) { e.preventDefault(); e.stopPropagation(); close(); }
  };
  return (
    <div className="card pv-sub ep-form" role="group" aria-label={title} onKeyDown={keys}>
      <h3 className="card-title">{title}</h3>
      <Field label="ep.name"><UiInput uiKey="ep-name" value={d.name} onInput={(v) => edit(() => { d.name = v; })} placeholder={t("ep.namePh")} label={t("ep.name")} disabled={busy} /></Field>
      <Field label="ep.url" hint="ep.urlHint"><UiInput uiKey="ep-url" value={d.baseUrl} onInput={(v) => edit(() => { d.baseUrl = v; d.allowLocal = false; })} placeholder="http://127.0.0.1:11434/v1" label={t("ep.url")} mono lead="globe" disabled={busy} /></Field>
      {!d.noKey ? <Field label="ep.key"><UiInput uiKey="ep-key" value={d.apiKey} onInput={(v) => edit(() => { d.apiKey = v; })} placeholder={t(d.keyState === "set" ? "ep.keyKeep" : "ep.keyPh")} label={t("ep.key")} secret mono lead="key" disabled={busy} /></Field> : null}
      <UiCheck uiKey="ep-nokey" label={t("ep.noKey")} hint={t("ep.noKeyHint")} checked={d.noKey} onChange={(on) => edit(() => { d.noKey = on; if (on) d.apiKey = ""; })} disabled={busy} />
      <button type="button" className="btn btn-outline btn-sm ep-find" data-ui-key="ep-find" disabled={busy} onClick={() => void find()}><Icon name="search" /><span>{t(s.busy === "find" ? "ep.finding" : "ep.find")}</span></button>
      <div className="ep-models" role="group" aria-label={t("ep.models")}>
        {d.found.length ? (
          <>
            <span className="field-label">{t("ep.models")}</span>
            {d.found.slice(0, ENDPOINT_MAX_MODELS).map((m) => (
              <div key={m.id} className="ep-model">
                <UiCheck uiKey={`ep-m:${m.id}`} label={m.id} hint={endpointWindow(m.contextWindow)} checked={d.picked.has(m.id)} onChange={(on) => edit(() => { if (on) d.picked.add(m.id); else d.picked.delete(m.id); })} disabled={busy} />
                <Meta d={d} m={m} busy={busy} />
              </div>
            ))}
          </>
        ) : null}
      </div>
      <Field label="ep.typed" hint="ep.typedHint"><UiInput uiKey="ep-typed" value={d.typed} onInput={(v) => edit(() => { d.typed = v; })} placeholder={t("ep.typedPh")} label={t("ep.typed")} mono disabled={busy} /></Field>
      <div className="pv-actions">
        <button type="button" className="btn btn-primary ep-save" data-ui-key="ep-save" disabled={busy} onClick={() => void save()}><Icon name="check" /><span>{t("ep.save")}</span></button>
        <button type="button" className="btn btn-ghost ep-cancel" data-ui-key="ep-cancel" disabled={busy} onClick={close}><span>{t("ep.cancel")}</span></button>
      </div>
    </div>
  );
}

export default function EndpointsCard() {
  const t = useT();
  const s = useStore(ep, (x) => x);
  const showing = usePaneShown("providers");
  useEffect(() => { if (showing && !ep.getState().busy) void load(); }, [showing]);
  // the card itself is index.html's <details> (hidden until drawn): its fold is kept in localStorage
  useEffect(() => {
    const card = document.getElementById("ep-card") as HTMLDetailsElement | null;
    if (!card) return;
    card.hidden = false;
    try { card.open = localStorage.getItem("piayn-ep-card") === "1"; } catch {}
    const keep = () => { try { localStorage.setItem("piayn-ep-card", card.open ? "1" : "0"); } catch {} };
    card.addEventListener("toggle", keep);
    return () => card.removeEventListener("toggle", keep);
  }, []);
  useLayoutEffect(() => {
    if (!s.focus) return;
    const n = s.focus.map((q) => document.querySelector<HTMLElement>(q)).find(Boolean);
    ep.setState({ focus: null });
    n?.focus();
  });
  const rows = s.rows;
  return (
    <>
      <summary className="prov-sum">
        <span className="prov-text"><span className="prov-name ep-title">{t("ep.title")}</span><span className="prov-status ep-sum-status">{rows ? (rows.length ? t("ep.count", { count: rows.length }) : t("ep.none")) : ""}</span></span>
        <Icon name="chevron" cls="chev" />
      </summary>
      <div className="prov-custom-body ep-body">
        <p className="pv-lede ep-lede">{t("ep.lede")}</p>
        <div className="ep-list">{(rows || []).filter((r) => !s.draft || s.draft.id !== r.id).map((r) => <RowView key={r.id} r={r} s={s} />)}</div>
        <div className="ep-editor">
          {s.draft ? <Editor d={s.draft} s={s} /> : (
            <button type="button" className="btn btn-outline btn-sm ep-add" data-ui-key="ep-add" disabled={!!s.busy || !rows || rows.length >= 20} onClick={() => open(null)}><Icon name="plus" /><span>{t("ep.add")}</span></button>
          )}
        </div>
        <p className={`pv-meta ep-msg ${s.msg ? s.msg.kind : ""}`.trim()} role="status" hidden={!s.msg}>{s.msg ? s.msg.fn() : ""}</p>
      </div>
    </>
  );
}
