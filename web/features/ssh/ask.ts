// The login question's requests (Stage 9.1g, D442: out of ./model.ts; the dialog's chunk with AskDialog.tsx): Send and
// Cancel. The question's state and the dialog's opening and closing stay in model.ts (an `ssh-auth` event may come at any time).
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { sshAnswerFits } from "../../lib/ssh-first.ts";
import { bump, closeAsk, failed, S, setMsg } from "./model.ts";

/** Send: the typed answer is taken out of the field at once (never kept, never in the URL); one POST, once. */
export async function askSend(field: HTMLInputElement | null): Promise<void> {
  const s = S.ask;
  if (!s || s.sending || !field) return;
  const answer = field.value;
  field.value = "";
  if (!sshAnswerFits(answer)) { s.err = t("ssh.ask.tooLong"); bump(); return; }
  s.sending = true;
  bump();
  try {
    await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}`, { method: "POST", body: JSON.stringify({ answer }) });
    S.prompts.delete(s.q.id);
    if (S.ask === s) closeAsk(true, true);
  } catch (err) {
    if (S.ask !== s) return;
    if (loggedOut(err)) return;
    const e = err as ApiError;
    if (e.code === "no_such_prompt") { S.prompts.delete(s.q.id); closeAsk(true, true); setMsg(failed(e), "warn"); return; }
    s.sending = false;
    s.err = failed(e)();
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
  try { await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}/cancel`, { method: "POST", body: "{}" }); } catch {}
}
