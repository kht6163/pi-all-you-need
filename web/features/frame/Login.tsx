// #login's card (Stage 8.7i; index.html's markup and app.js until then), with the ids the page and the e2e read
// (login-form, login-lang, token, login-error). The token field is uncontrolled: its value is read once at the submit
// (login.ts signIn) and emptied, never held by React. The language picker (Stage 5.7t2, D309): a dictionary not on the
// page is fetched first and the switch comes with it; until then (or if it could not be fetched, or a later pick won)
// the picker shows the pick, then the language shown.
import { useState, type FormEvent } from "react";
import { i18nApi } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { loginStore, signIn } from "./login.ts";

const I = () => i18nApi() as any;

/** A pick in the login card's language picker: shown at once, the page's language once its dictionary is here. */
function LangPicker() {
  const t = useT(), locale = useLocale();
  const [picked, setPicked] = useState<string | null>(null);
  const pick = (v: string) => {
    setPicked(v);
    I().setLocale(v);
    Promise.resolve(I().ready?.()).finally(() => setPicked(null));
  };
  const locales: string[] = I()?.LOCALES ?? [];
  return (
    <label className="login-lang"><Icon name="globe" />
      <select id="login-lang" className="lang-select" aria-label={t("lang.label")} value={picked ?? locale} onChange={(e) => pick(e.currentTarget.value)}>
        {locales.map((code) => <option key={code} value={code} lang={code}>{I().nameOf(code)}</option>)}
      </select>
      {/* (Stage 10.2b, D483) the design system's select, closed: no native arrow, a chevron (frame.css) */}
      <Icon name="chevron-down" cls="login-chev" />
    </label>
  );
}

export function LoginCard() {
  const t = useT();
  const error = useStore(loginStore, (s) => s.error);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const field = e.currentTarget.querySelector<HTMLInputElement>("#token")!, token = field.value;
    field.value = ""; // (held nowhere: read once)
    void signIn(token);
  };
  return (
    <form id="login-form" className="login-card" onSubmit={submit}>
      <div className="login-top"><div className="brand"><span className="logo">π</span><span>Pi All You Need</span></div>
        <LangPicker /></div>
      <input id="token" className="input" type="password" autoComplete="current-password" placeholder={t("login.tokenPlaceholder")} aria-label={t("login.tokenLabel")} required />
      <button className="btn btn-primary">{t("login.submit")}</button>
      <p id="login-error" className="err">{error ? t(error) : ""}</p>
    </form>
  );
}
