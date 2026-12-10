// The login question (`event: ssh-auth`, design §9 "the login question window", Q12; React since Stage 8.2f): a dialog
// over everything (#app inert, above #confirm: web/features/ssh/ssh.css z-index), drawn into its own <div id="ssh-ask" class="confirm
// ssh-ask"> at the end of the body. The host's question as text, a password field unless the host echoes, Send /
// Cancel, the seconds left. The typed answer is never in React's state: the field is the DOM's own, emptied the moment
// it is sent, and it leaves the DOM with the dialog. Closing it without an answer (Esc, Back, the backdrop, another
// dialog) only puts it aside: the host's card offers [Answer] until it expires.
// (Stage 10.6s, D527; the keychain design §3.4) kind "keychain": "Unlock the Mac keychain — <host>", every word the
// dictionary's (nothing a host or an agent sent), the warning line (unlocked, the connection's commands — the agent's
// too — read the login keychain; the password is not kept), the Mac's password field (the DOM's own, as above), [Later]
// (no more asking on this connection: the card keeps its button) and [Unlock]. A wrong password keeps it open with the
// error line and the tries left; the hint says when it asks again (the connection ends after the host's idle minutes).
// (Stage 10.6v, D529; review SR7 B1, F2, S2) The warning says what is true: the password passes the host account's
// shell, so what runs as that account (an rc file an agent changed included) can take it — enter it only if you trust
// that account; an admin account's password reaches sudo. The scope: the whole connection to the host (every project,
// session, schedule, webhook and MCP server there). A host whose account the owner has not trusted yet shows the box
// "I trust this host's account": [Unlock] is off until it is checked and the answer carries trust: true (the server
// saves it once that answer unlocked). The field: where the browser has -webkit-text-security (CSS.supports), a text
// field masked by that CSS (ssh.css `input[data-mask=disc]`: the dialog draws once that stylesheet loaded, web/core/css.ts
// withCss) with autocomplete off — a password manager does not offer to save a text field's value as a
// password (the Mac's login password synced to a browser account) — and the eye changes only the CSS; elsewhere the
// password field it was (never the plain text).
// (Stage 11.1o) A secret field (the keychain's, a question the host does not echo) takes the keys pressed with the Korean
// input method on (web/lib/ascii-keys.ts asciiKeysOn: U+3142 → q): the masked text field, and the eye's, let it compose.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { clockNow, useNow } from "../../core/tick.ts";
import { Icon, UiCheck } from "../../ui/controls.tsx";
import { askExpired, bump, closeAsk, hostById, S, setMsg, sshUi, takeClosing } from "./model.ts";
import { askCancel, askSend } from "./ask.ts";
import { sshDestText, sshTimeLeft, sshVisible } from "../../lib/ssh.ts";
import { asciiKeysOn } from "../../lib/ascii-keys.ts";

/** (Stage 10.6v, S2) Whether the browser masks a text field with -webkit-text-security (else: a password field). */
const cssMask = (): boolean => typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("-webkit-text-security", "disc");

function Left({ expires, kc }: { expires: { q: unknown }; kc?: boolean }) {
  const t = useT();
  const now = Math.max(useNow(), clockNow()); // (Stage 11.0i: a question between the shared tick's ticks reads the clock afresh)
  const sec = sshTimeLeft(expires.q, now);
  useEffect(() => {
    if (sec > 0) return;
    askExpired();
    if (kc) setMsg(() => t("ssh.kc.expired"), "warn");
  }, [sec]);
  // (the keychain's question waits minutes: its seconds show only in the last one)
  return kc && sec > 60 ? null : <p className="field-hint ssh-ask-left">{t("ssh.ask.left", { sec })}</p>;
}

export function AskDialog({ box }: { box: HTMLElement }) {
  const t = useT();
  useStore(sshUi, (s) => s.rev);
  const s = S.ask;
  const field = useRef<HTMLInputElement>(null);
  const [shownValue, setShownValue] = useState(false);
  const [trustOk, setTrustOk] = useState(false);
  // shown: a back-stack layer, #app inert behind it, the field focused; hidden: the layer gone, the focus back
  useLayoutEffect(() => {
    const app = document.getElementById("app") as (HTMLElement & { inert: boolean }) | null;
    const stack = page.backStack as { open(key: string, close: () => void): void; close(key: string): Promise<void>; has(key: string): boolean } | undefined;
    if (s && box.hidden) {
      box.hidden = false;
      stack?.open("ssh-auth", () => closeAsk(false));
      if (app) app.inert = true;
    }
    if (!s && !box.hidden) {
      const c = takeClosing();
      void stack?.close("ssh-auth");
      box.hidden = true;
      if (app) app.inert = c ? c.prevInert : false;
      page.syncInert();
      if (c && c.refocus) page.focusBack(c.refocus);
    }
  });
  useLayoutEffect(() => { if (s) { setShownValue(false); setTrustOk(false); field.current?.focus(); } }, [s?.q.id]);
  // (Stage 11.1o) a secret field: the keys, not the input method's letters (the field is new for each question)
  const secretField = !!s && (s.q.kind === "keychain" || !s.q.echo);
  useEffect(() => (secretField && field.current ? asciiKeysOn(field.current) : undefined), [s?.q.id, secretField]);
  // the keys on the whole box (its backdrop and panel are its own children, as the other sheets')
  const keysRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});
  useEffect(() => {
    const f = (e: globalThis.KeyboardEvent) => keysRef.current(e);
    box.addEventListener("keydown", f);
    return () => box.removeEventListener("keydown", f);
  }, [box]);
  if (!s) return null;
  const h = hostById(s.q.hostId);
  const kc = s.q.kind === "keychain";
  // (Stage 10.6v, D529) the account not trusted yet: the box first (the server refuses an answer without it)
  const needTrust = kc && !(h && h.keychainTrustedAt);
  const send = () => void askSend(field.current, needTrust ? trustOk : undefined);
  keysRef.current = (e: globalThis.KeyboardEvent) => {
    if (!S.ask || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeAsk(true); return; }
    if (e.key === "Enter" && e.target === field.current) { e.preventDefault(); send(); return; }
    if (e.key === "Tab") {
      // the focus stays in the panel
      const stops = [...box.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])")];
      const i = stops.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1]?.focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0]?.focus(); }
    }
  };
  const secret = kc || !s.q.echo;
  const mask = kc && cssMask();
  const eye = t(shownValue ? "ui.hideValue" : "ui.showValue");
  const name = h ? h.name : s.q.hostId;
  return (
    <>
      <div className="cf-backdrop" onClick={() => closeAsk(true)} />
      <div className={`cf-panel ssh-ask-panel${kc ? " ssh-kc-panel" : ""}`} role="dialog" aria-modal="true" aria-labelledby="ssh-ask-title" aria-describedby="ssh-ask-prompt" data-kind={kc ? "keychain" : undefined}>
        <h2 id="ssh-ask-title" className="cf-title ssh-ask-title">{kc ? t("ssh.kc.title", { name }) : t("ssh.ask.title")}</h2>
        {kc ? <p className="ssh-ask-host">{h ? sshVisible(sshDestText(h)) : ""}</p>
          : <p className="ssh-ask-host">{t("ssh.ask.host", { name, dest: h ? sshVisible(sshDestText(h)) : "" })}</p>}
        {kc ? (
          <>
            <p id="ssh-ask-prompt" className="ssh-kc-lede">{t("ssh.kc.lede")}</p>
            <p className="cf-warn ssh-kc-warn"><Icon name="triangle-alert" /><span>{t("ssh.kc.warn")}</span></p>
            <p className="ssh-kc-scope">{t("ssh.kc.scope")}</p>
          </>
        ) : <p id="ssh-ask-prompt" className="ssh-ask-prompt">{s.q.prompt || t("ssh.ask.noPrompt")}</p>}
        <div className="ssh-ask-field">
          <div className="ui-input" key={s.q.id}>
            <input ref={field} className="ui-input-field" type={!mask && secret && !shownValue ? "password" : "text"} data-ui-key="ssh-ask"
              data-mask={mask ? (shownValue ? "shown" : "disc") : undefined}
              autoComplete={kc ? "off" : secret ? "new-password" : "off"} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={kc ? t("ssh.kc.password") : s.q.prompt || t("ssh.ask.answer")}
              placeholder={kc ? t("ssh.kc.password") : undefined}
              onInput={() => { if (S.ask && S.ask.err) { S.ask.err = ""; bump(); } }} />
            {secret ? (
              <button type="button" className="icon-btn ui-eye" aria-label={eye} title={eye} aria-pressed={String(shownValue) as "true" | "false"} onClick={() => setShownValue(!shownValue)}>
                <Icon name={shownValue ? "eye-off" : "eye"} />
              </button>
            ) : null}
          </div>
        </div>
        <Left expires={s} kc={kc} />
        <p className="pv-meta error ssh-ask-err" role="alert" hidden={!s.err}>{s.err}{s.err && kc && s.left ? ` ${t("ssh.kc.left", { count: s.left })}` : ""}</p>
        {kc ? <p className="field-hint ssh-kc-hint">{t("ssh.kc.hint", { min: h && typeof h.idleMin === "number" ? h.idleMin : 10 })}</p> : null}
        {needTrust ? (
          <div className="ssh-kc-trust">
            <UiCheck uiKey="ssh-kc-trust" label={t("ssh.kc.trustCheck")} checked={trustOk} disabled={s.sending}
              onChange={(on) => { setTrustOk(on); if (S.ask && S.ask.err) { S.ask.err = ""; bump(); } }} />
          </div>
        ) : null}
        <div className="cf-actions">
          <button type="button" className="btn btn-outline" disabled={s.sending} onClick={() => void askCancel(field.current)}>{t(kc ? "ssh.kc.later" : "ssh.cancel")}</button>
          <button type="button" className="btn btn-primary" disabled={s.sending || (needTrust && !trustOk)} onClick={send}>{t(kc ? "ssh.kc.unlockOk" : "ssh.ask.send")}</button>
        </div>
      </div>
    </>
  );
}
