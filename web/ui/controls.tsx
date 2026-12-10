// The app's form controls for the React parts (Stage 8.2d): app.js's icon, uiInput, uiCheck and uiSeg (Stage 3.7h,
// 3.7s; user rule 2026-10-22: no native select, no native-looking checkbox, no plain input) with the same markup,
// classes and data-ui-key, so css (the "form controls" block of web/styles/shell.css) and the e2e find them as before. `disabled`
// is the caller's whole answer (a busy flag included).
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../core/i18n.ts";
import { iconHref } from "../core/icons.ts";
import { asciiKeysOn } from "../lib/ascii-keys.ts";

/** A Lucide icon from the icons' sprite file (<svg class="i"><use href="/assets/icons.<hash>.svg#i-name">, Stage 8.8h). */
export function Icon({ name, cls }: { name: string; cls?: string }) {
  return <svg className={cls ? `i ${cls}` : "i"} aria-hidden="true"><use href={iconHref(name)} /></svg>;
}

export type UiInputProps = {
  uiKey: string;
  value: string;
  onInput: (v: string) => void;
  placeholder?: string;
  /** A password field with a show / hide button. */
  secret?: boolean;
  mono?: boolean;
  /** An icon inside, before the field. */
  lead?: string;
  label?: string;
  warn?: boolean;
  disabled?: boolean;
  type?: string;
  min?: number;
  max?: number;
  /** A field the last save refused (aria-invalid). */
  invalid?: boolean;
  id?: string;
  /** (Stage 8.3j) more classes on the .ui-input box */
  cls?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
};

/** A text input in the app's .input look (app.js uiInput). */
export function UiInput(p: UiInputProps) {
  const t = useT();
  const [shown, setShown] = useState(false);
  // (Stage 11.1o) a secret field takes the keys pressed with the Korean input method on (web/lib/ascii-keys.ts: its eye
  // makes it a text field, where the input method composes; U+3142 → q), its value reaching onInput as typed
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => (p.secret && ref.current ? asciiKeysOn(ref.current) : undefined), [p.secret]);
  const type = p.secret ? (shown ? "text" : "password") : p.type || "text";
  const eye = t(shown ? "ui.hideValue" : "ui.showValue");
  return (
    <div className={`ui-input${p.mono ? " ui-input-mono" : ""}${p.warn ? " ui-input-warn" : ""}${p.cls ? ` ${p.cls}` : ""}`}>
      {p.lead ? <Icon name={p.lead} cls="ui-input-icon" /> : null}
      <input
        ref={ref} className="ui-input-field" id={p.id} type={type} value={p.value} data-ui-key={p.uiKey}
        // a secret field is "new-password": a browser ignores "off" on password fields and could fill piayn's own
        // login token (#token, current-password) into it
        autoComplete={p.secret ? "new-password" : "off"} spellCheck={false} autoCapitalize="off"
        placeholder={p.placeholder || undefined} aria-label={p.label || undefined}
        min={p.min !== undefined ? String(p.min) : undefined} max={p.max !== undefined ? String(p.max) : undefined}
        step={p.max !== undefined ? "1" : undefined} aria-invalid={p.invalid ? "true" : undefined}
        disabled={!!p.disabled} onChange={(e) => p.onInput(e.currentTarget.value)} onKeyDown={p.onKeyDown}
      />
      {p.secret ? (
        <button type="button" className="icon-btn ui-eye" aria-label={eye} title={eye} aria-pressed={String(shown) as "true" | "false"} onClick={() => setShown(!shown)}>
          <Icon name={shown ? "eye-off" : "eye"} />
        </button>
      ) : null}
    </div>
  );
}

/** A checkbox: an 18px box drawn by CSS over a visually hidden real input (app.js uiCheck). */
export function UiCheck({ uiKey, label, hint, checked, onChange, disabled, describedBy }: { uiKey: string; label: ReactNode; hint?: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; describedBy?: string }) {
  return (
    <label className="ui-check">
      <input className="ui-check-input" type="checkbox" checked={!!checked} disabled={!!disabled} data-ui-key={uiKey} aria-describedby={describedBy} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
      <span className="ui-check-text">
        <span className="ui-check-label">{label}</span>
        {hint ? <span className="field-hint">{hint}</span> : null}
      </span>
    </label>
  );
}

const STEP: Record<string, string> = { ArrowDown: "next", ArrowRight: "next", ArrowUp: "prev", ArrowLeft: "prev", Home: "first", End: "last" };

/** A radio segment (app.js uiSeg + radioGroup): arrows, Home and End move and pick; a pick calls onPick(value). */
export function UiSeg<V extends string | boolean>({ uiKey, label, choices, value, onPick, disabled, cls, off, describedBy }: { uiKey: string; label: string; choices: [V, string][]; value: V; onPick: (v: V) => void; disabled?: boolean; /** (Stage 8.2i) more classes on the group */ cls?: string; /** (Stage 11.1e) choices that cannot be picked */ off?: V[]; describedBy?: string }) {
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = STEP[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    const bs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => !b.disabled);
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const n = bs.length, j = step === "next" ? (i + 1) % n : step === "prev" ? (i - 1 + n) % n : step === "first" ? 0 : n - 1;
    const b = bs[j]!;
    b.focus();
    const v = choices.find(([x]) => String(x) === b.dataset.value);
    if (v && v[0] !== value) onPick(v[0]);
  };
  return (
    <div className={`seg st-seg ui-seg${cls ? ` ${cls}` : ""}`} role="radiogroup" aria-label={label} aria-describedby={describedBy} onKeyDown={key}>
      {choices.map(([v, text]) => (
        <button key={String(v)} className="seg-btn" type="button" role="radio" data-ui-key={`${uiKey}:${v}`} data-value={String(v)}
          aria-checked={String(v === value) as "true" | "false"} tabIndex={v === value ? 0 : -1} disabled={!!disabled || !!off?.includes(v)}
          onClick={() => { if (v !== value) onPick(v); }}>{text}</button>
      ))}
    </div>
  );
}

/** A message line (app.js msgLine): `msg` {text, kind} shows, none: hidden and empty. */
export function MsgLine({ id, msg, base = "pv-meta", role = "status" }: { id?: string; msg: { text: string; kind?: string } | null; base?: string; role?: string }) {
  return <p id={id} className={`${base} ${msg?.kind || ""}`.trim()} role={role} hidden={!msg}>{msg ? msg.text : ""}</p>;
}
