// The sign-in card in a built-in provider's row (Stage 2.5h; React since Stage 8.7h — was app.js renderFlow, promptDom
// and lib flowNoticeDom): the flow's events (a sign-in page link, a device code with Copy, info and progress lines,
// prompts — a choice of options or a field), the waiting / done / failed foot and Retry. A typed answer stays in its
// (uncontrolled) field only until it is sent; links are https (or loopback http) from the server, checked with
// safeHref. A new step puts the keyboard on it (the answer field, else the recommended option); the same step keeps the
// focus where it was (the card's nodes are kept across draws).
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { answerFlow, closeFlow, flowActive, focusProviderButton, pv, startFlow, type Flow, type FlowEv } from "./store.ts";
import { safeHref } from "../../lib/core-markdown.ts";
import { flowErrorText } from "../../lib/core-pane-providers.ts";


function LinkBtn({ href, label }: { href: string; label: string }) {
  return <a className="btn btn-outline flow-link" href={href} target="_blank" rel="noopener noreferrer"><Icon name="external" />{label}</a>;
}

/** A device code's Copy (the code blocks' fallback): "Copied" for a moment. */
function CopyCode({ code }: { code: string }) {
  const t = useT();
  const [said, setSaid] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copy = async () => {
    const ok = await (page.copyText(code) ?? Promise.resolve(false));
    setSaid(ok ? "code.copied" : "code.copyFailed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(""), 1500);
  };
  return <button type="button" className="btn btn-outline flow-copy" data-copy={code} onClick={() => void copy()}><Icon name="copy" /><span>{t(said || "flow.copy_code")}</span></button>;
}

/** auth_url, device_code, info, progress (unknown types: nothing). */
function Notice({ ev }: { ev: FlowEv }) {
  const t = useT();
  const safe = (u: unknown): string | undefined => safeHref(u) || undefined;
  if (ev.kind !== "event") return null;
  if (ev.type === "auth_url") {
    const href = safe(ev.url);
    return <div className="flow-ev flow-auth_url">{href ? <LinkBtn href={href} label={t("flow.open_page")} /> : null}{ev.instructions ? <div className="flow-msg">{String(ev.instructions)}</div> : null}</div>;
  }
  if (ev.type === "device_code") {
    const href = safe(ev.verificationUri);
    let shown = String(ev.verificationUri || "");
    try { if (href) { const u = new URL(href); shown = u.host + (u.pathname === "/" ? "" : u.pathname); } } catch {}
    return (
      <div className="flow-ev flow-device_code">
        <div className="flow-msg">{t("flow.device_code", { uri: shown })}</div>
        <div className="flow-code-row"><code className="flow-code">{String(ev.userCode || "")}</code><CopyCode code={String(ev.userCode || "")} /></div>
        {href ? <LinkBtn href={href} label={t("flow.open_page")} /> : null}
      </div>
    );
  }
  if (ev.type === "info" || ev.type === "progress") {
    const links = (Array.isArray(ev.links) ? ev.links : []) as { url?: unknown; label?: unknown }[];
    return (
      <div className={`flow-ev flow-${ev.type}`}>
        <div className="flow-msg">{String(ev.message || "")}</div>
        {links.map((l, i) => { const href = safe(l && l.url); return href ? <LinkBtn key={i} href={href} label={String((l && l.label) || href)} /> : null; })}
      </div>
    );
  }
  return null;
}

function Prompt({ f, ev }: { f: Flow; ev: FlowEv }) {
  const t = useT();
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const pid = String(ev.promptId);
  const active = f.state === "running" && f.pending === ev.promptId && !f.answered.has(pid);
  if (!active) {
    const a = f.answered.get(pid);
    return (
      <div className={`flow-ev flow-prompt flow-${ev.type} past`}>
        <div className="flow-msg">{String(ev.message || "")}</div>
        {f.answered.has(pid) ? <span className="tag">{a ? `${t("flow.answered")} · ${a}` : t("flow.answered")}</span> : null}
      </div>
    );
  }
  const err = f.answerErr && f.answerErr.pid === pid ? <p className="flow-err">{f.answerErr.fn()}</p> : null;
  if (ev.type === "select") {
    const opts = (Array.isArray(ev.options) ? ev.options : []) as { id: string; label?: string; description?: string }[];
    return (
      <div className={`flow-ev flow-prompt flow-${ev.type}`}>
        <div className="flow-msg">{String(ev.message || "")}</div>
        <div className="flow-options">
          {opts.map((o) => {
            const rec = o.id === ev.recommended;
            return (
              <button key={String(o.id)} type="button" className={`btn flow-opt ${rec ? "btn-primary" : "btn-outline"}`} data-opt={String(o.id)} onClick={() => void answerFlow(f, ev, o.id, String(o.label || o.id))}>
                <span className="flow-opt-text"><span className="flow-opt-label">{String(o.label || o.id)}</span>{o.description ? <span className="flow-opt-desc">{String(o.description)}</span> : null}</span>
                {rec ? <span className="tag flow-rec">{t("flow.recommended")}</span> : null}
              </button>
            );
          })}
        </div>
        {err}
      </div>
    );
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void answerFlow(f, ev, field.current?.value ?? "", "", field.current); };
  const common = { ref: field, className: "input flow-input", autoCapitalize: "off", spellCheck: false, "data-answer": pid, placeholder: ev.placeholder ? String(ev.placeholder) : undefined, "aria-label": String(ev.message || "") };
  return (
    <div className={`flow-ev flow-prompt flow-${ev.type}`}>
      <div className="flow-msg">{String(ev.message || "")}</div>
      {ev.type === "manual_code" ? <p className="field-hint">{t("flow.paste_hint")}</p> : null}
      <form className="flow-form" noValidate onSubmit={submit}>
        {ev.type === "manual_code"
          ? <textarea {...common} rows={2} maxLength={4096} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
          : <input {...common} type={ev.type === "secret" ? "password" : "text"} autoComplete={ev.type === "secret" ? "new-password" : "off"} maxLength={ev.type === "secret" ? 8192 : 2048} />}
        <button type="submit" className="btn btn-primary flow-submit">{t("flow.submit")}</button>
      </form>
      {ev.type === "secret" ? <p className="field-hint">{t("flow.secret_hint")}</p> : null}
      {err}
    </div>
  );
}

export function FlowCard({ f }: { f: Flow }) {
  const t = useT();
  useStore(pv, (s) => s.rev); // (the flow changes in place)
  const box = useRef<HTMLDivElement>(null);
  const autoStep = useRef<string | null>(null);
  const step = `${f.pending}|${f.state}`;
  // a new step: the keyboard on it (the answer field, else the recommended option of a choice)
  useLayoutEffect(() => {
    if (autoStep.current === step) return;
    const u = stores().ui.getState();
    if (pv.getState().flow !== f || u.page !== "settings" || u.settingsTab !== "providers" || !box.current) return;
    autoStep.current = step;
    const n = box.current.querySelector<HTMLElement>("[data-answer]") || box.current.querySelector<HTMLElement>(".flow-opt.btn-primary") || box.current.querySelector<HTMLElement>(".flow-opt");
    const a = document.activeElement;
    if (n && (!a || a === document.body || box.current.contains(a))) n.focus();
  });
  const title = t("flow.title", { name: f.name });
  const xl = t(flowActive() && pv.getState().flow === f ? "flow.cancel" : "flow.close");
  const code = (f.error && f.error.code) || "login_failed";
  const detail = f.error && f.error.detail && f.error.detail !== code ? String(f.error.detail) : "";
  const notes: string[] = [];
  if (f.state === "done") {
    if (f.defaultSet) notes.push(t("warn.default_set", { model: f.def ? `${f.def.provider}/${f.def.modelId}` : "" }));
    if ((f.warnings || []).includes("short_key")) notes.push(t("warn.short_key"));
  }
  const retry = () => { const r = (pv.getState().rows || []).find((x) => x.id === f.provider) || { id: f.provider, name: f.name }; void startFlow(r, f.type); };
  return (
    <div className="flow-card" role="group" aria-label={title} ref={box}>
      <div className="flow-head">
        <span className="flow-title">{title}</span>
        <button type="button" className="icon-btn flow-x" title={xl} aria-label={xl} onClick={() => { const pid = f.provider; closeFlow(); focusProviderButton(pid); }}><Icon name="x" /></button>
      </div>
      <div className="flow-body">{f.events.map((ev) => (ev.kind === "prompt" ? <Prompt key={ev.seq} f={f} ev={ev} /> : <Notice key={ev.seq} ev={ev} />))}</div>
      {f.state === "starting" || (f.state === "running" && !f.pending) ? <div className="flow-foot"><Icon name="loader" cls="spin" /><span>{t("flow.waiting")}</span></div>
        : f.state === "done" ? <div className="flow-foot ok"><Icon name="check" /><span>{t("flow.done")}</span>{notes.map((n, i) => <p key={i} className="flow-note">{n}</p>)}</div>
        : f.state === "failed" ? (
          <div className="flow-foot error"><Icon name="alert" /><span>{flowErrorText(code)}</span>
            {detail ? <details className="flow-detail"><summary>{t("flow.details")}</summary><pre>{detail}</pre></details> : null}
            <button type="button" className="btn btn-sm btn-outline flow-retry" onClick={retry}><Icon name="rotate-ccw" /><span>{t("flow.retry")}</span></button>
          </div>
        ) : <div className="flow-foot" />}
    </div>
  );
}
