// The login question (`event: ssh-auth`, design §9 "the login question window", Q12; React since Stage 8.2f): a dialog
// over everything (#app inert, above #confirm: web/features/ssh/ssh.css z-index), drawn into its own <div id="ssh-ask" class="confirm
// ssh-ask"> at the end of the body. The host's question as text, a password field unless the host echoes, Send /
// Cancel, the seconds left. The typed answer is never in React's state: the field is the DOM's own, emptied the moment
// it is sent, and it leaves the DOM with the dialog. Closing it without an answer (Esc, Back, the backdrop, another
// dialog) only puts it aside: the host's card offers [Answer] until it expires.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { askExpired, bump, closeAsk, hostById, S, sshUi, takeClosing } from "./model.ts";
import { askCancel, askSend } from "./ask.ts";
import { sshDestText, sshTimeLeft, sshVisible } from "../../lib/ssh.ts";

function Left({ expires }: { expires: { q: unknown } }) {
  const t = useT();
  const now = useNow();
  const sec = sshTimeLeft(expires.q, now);
  useEffect(() => { if (sec <= 0) askExpired(); }, [sec]);
  return <p className="field-hint ssh-ask-left">{t("ssh.ask.left", { sec })}</p>;
}

export function AskDialog({ box }: { box: HTMLElement }) {
  const t = useT();
  useStore(sshUi, (s) => s.rev);
  const s = S.ask;
  const field = useRef<HTMLInputElement>(null);
  const [shownValue, setShownValue] = useState(false);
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
  useLayoutEffect(() => { if (s) { setShownValue(false); field.current?.focus(); } }, [s?.q.id]);
  // the keys on the whole box (its backdrop and panel are its own children, as the other sheets')
  const keysRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});
  useEffect(() => {
    const f = (e: globalThis.KeyboardEvent) => keysRef.current(e);
    box.addEventListener("keydown", f);
    return () => box.removeEventListener("keydown", f);
  }, [box]);
  if (!s) return null;
  const h = hostById(s.q.hostId);
  keysRef.current = (e: globalThis.KeyboardEvent) => {
    if (!S.ask || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeAsk(true); return; }
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); void askSend(field.current); return; }
    if (e.key === "Tab") {
      // the focus stays in the panel
      const stops = [...box.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])")];
      const i = stops.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1]?.focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0]?.focus(); }
    }
  };
  const secret = !s.q.echo;
  const eye = t(shownValue ? "ui.hideValue" : "ui.showValue");
  return (
    <>
      <div className="cf-backdrop" onClick={() => closeAsk(true)} />
      <div className="cf-panel ssh-ask-panel" role="dialog" aria-modal="true" aria-labelledby="ssh-ask-title" aria-describedby="ssh-ask-prompt">
        <h2 id="ssh-ask-title" className="cf-title ssh-ask-title">{t("ssh.ask.title")}</h2>
        <p className="ssh-ask-host">{t("ssh.ask.host", { name: h ? h.name : s.q.hostId, dest: h ? sshVisible(sshDestText(h)) : "" })}</p>
        <p id="ssh-ask-prompt" className="ssh-ask-prompt">{s.q.prompt || t("ssh.ask.noPrompt")}</p>
        <div className="ssh-ask-field">
          <div className="ui-input" key={s.q.id}>
            <input ref={field} className="ui-input-field" type={secret && !shownValue ? "password" : "text"} data-ui-key="ssh-ask"
              autoComplete={secret ? "new-password" : "off"} spellCheck={false} autoCapitalize="off" aria-label={s.q.prompt || t("ssh.ask.answer")}
              onInput={() => { if (S.ask && S.ask.err) { S.ask.err = ""; bump(); } }} />
            {secret ? (
              <button type="button" className="icon-btn ui-eye" aria-label={eye} title={eye} aria-pressed={String(shownValue) as "true" | "false"} onClick={() => setShownValue(!shownValue)}>
                <Icon name={shownValue ? "eye-off" : "eye"} />
              </button>
            ) : null}
          </div>
        </div>
        <Left expires={s} />
        <p className="pv-meta error ssh-ask-err" role="alert" hidden={!s.err}>{s.err}</p>
        <div className="cf-actions">
          <button type="button" className="btn btn-outline" disabled={s.sending} onClick={() => void askCancel(field.current)}>{t("ssh.cancel")}</button>
          <button type="button" className="btn btn-primary" disabled={s.sending} onClick={() => void askSend(field.current)}>{t("ssh.ask.send")}</button>
        </div>
      </div>
    </>
  );
}
