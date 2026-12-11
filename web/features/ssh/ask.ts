// The login question's requests (Stage 9.1g, D442: out of ./model.ts; the dialog's chunk with AskDialog.tsx): Send and
// Cancel. The question's state and the dialog's opening and closing stay in model.ts (an `ssh-auth` event may come at any time).
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { sshAnswerFits } from "../../lib/ssh-first.ts";
import { bump, closeAsk, failed, hostById, S, setMsg } from "./model.ts";

/**
 * (Stage 10.6s, D527) The keychain question's refusals that end it (too many wrong passwords, its connection gone,
 * not locked any more, not connected, the switch off): closed with the reason. The others (a wrong password, one with a
 * line break, the unlock failed, an answer already on its way) keep it open with the error line.
 */
const KC_ENDS = ["keychain_rate", "keychain_stale", "keychain_not_locked", "keychain_not_connected", "keychain_unsupported", "ssh_off"];

/**
 * Send: the typed answer is taken out of the field at once (never kept, never in the URL); one POST, once.
 * (Stage 10.6v, D529) `trust`: a keychain question for an account not trusted yet — its box (false: nothing is sent,
 * the field kept, the line says to check it first; true: the answer carries trust: true); undefined: not asked.
 */
export async function askSend(field: HTMLInputElement | null, trust?: boolean): Promise<void> {
  const s = S.ask;
  if (!s || s.sending || !field) return;
  if (trust === false) { s.err = t("ssh.kc.trustFirst"); s.left = undefined; bump(); return; }
  const answer = field.value;
  field.value = "";
  if (!sshAnswerFits(answer)) { s.err = t("ssh.ask.tooLong"); bump(); return; }
  const kc = s.q.kind === "keychain";
  s.sending = true;
  bump();
  try {
    await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}`, { method: "POST", body: JSON.stringify(trust ? { answer, trust: true } : { answer }) });
    S.prompts.delete(s.q.id);
    if (S.ask === s) closeAsk(true, true);
    // (the keychain's: the server answered once it was unlocked and checked; the card's line follows the `ssh` event)
    if (kc) { const h = hostById(s.q.hostId); setMsg(() => t("ssh.kc.done", { name: h ? h.name : s.q.hostId }), "ok"); }
  } catch (err) {
    if (S.ask !== s) return;
    if (loggedOut(err)) return;
    const e = err as ApiError;
    if (e.code === "no_such_prompt" || (kc && KC_ENDS.includes(e.code || ""))) { S.prompts.delete(s.q.id); closeAsk(true, true); setMsg(failed(e), "warn"); return; }
    s.sending = false;
    const left = e.params && typeof e.params === "object" ? (e.params as { left?: unknown }).left : undefined;
    s.left = typeof left === "number" && left > 0 ? left : undefined;
    s.err = kc && e.code === "keychain_wrong_password" ? t("ssh.kc.wrong") : failed(e)();
    bump();
    field.focus();
  }
}
export async function askCancel(field: HTMLInputElement | null): Promise<void> {
  const s = S.ask;
  if (!s || s.sending) return;
  s.sending = true;
  if (field) field.value = "";
  S.prompts.delete(s.q.id);
  closeAsk(true, true);
  // (Stage 11.6g, RV4 #5) the dialog is closed: a cancel the server did not hear goes to the notice line (it waits
  // until the question expires); one already gone is not news
  try { await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}/cancel`, { method: "POST", body: "{}" }); } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e) && e.code !== "no_such_prompt") page.notice(() => t("ssh.ask.cancelFailed", { error: failed(e)() }), "info");
  }
}
