// "!cmd" (Stage 3.1c; adapted from pi-pocket (MIT) web/composer.js runShell; React since Stage 8.7c, was
// public/app.d/shell.js). A composer text starting with "!" runs as a shell command in the open session's folder (on
// this computer or its SSH host, its worktree if any) instead of going to the model: "!cmd" and the agent sees the
// command and its output from its next request on, "!!cmd" and only the people here see it (lib parseShell). POST
// /api/sessions/<id>/shell starts it (src/features/shell.ts); while it runs the state has shell.running (ShellBar, with
// Stop); its outcome comes back as a log item "shell" (ShellRow). Refused while the agent works (409 session_busy);
// while a command runs, a message waits too (submitShell, the composer's "submit" hook 60, after the quote strip's 49
// and before the slash commands' 100). The box's hint while its text is a command: web/features/composer's ComposerBox.
import { flushSync } from "react-dom";
import { hook, mountNow, registerIsland } from "../../core/bridge.ts";
import { api } from "../../core/api.ts";
import { loggedOut } from "../../core/globals.ts";
import { uuid } from "../../core/page-head.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { registerTranscriptView } from "../transcript/views.ts";
import { clearText, close as closeCommands } from "../composer/commands.ts";
import { close as closeMention } from "../composer/mentions.ts";
import { ShellBar, ShellRow } from "./Shell.tsx";
import { parseCommand } from "../../lib/core-composer.ts";
import { rememberSent } from "../../lib/core-drafts.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { rawTitle } from "../../lib/core-sessions.ts";
import { sendFingerprint, sendIdDrop, sendIdFor } from "../../lib/send-id.ts";
import { parseShell } from "../../lib/shell.ts";

type ComposerLike = { sync(): void; notice(m: string | (() => string), kind?: string): void; clearNotice(): void };
const composer = () => (globalThis as { __piaynPageComposer?: ComposerLike }).__piaynPageComposer;
const notice = (m: string | (() => string), kind?: string) => composer()?.notice(m, kind);
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };
/** The open session's running command (its state's shell.running). */
const running = () => { const s = stores().session.getState(), r = s.state && (s.state as any).shell && (s.state as any).shell.running; return r && typeof r.command === "string" ? r : null; };

/** The composer's "submit" handler for "!" text; a message (not a command) while this session's command runs waits. */
export function submitShell({ value, full }: { value: string; full: string }): Promise<void> | boolean {
  const sh = parseShell(full);
  if (sh) return runShell(sh, value, full);
  if (running() && stores().session.getState().sid && !parseCommand(full) && full.trim()) { notice(() => t("shell.waitRunning"), "info"); return true; }
  return false;
}

/** Starts `sh` in the open session (made first when none is open, as a message would); `typed` leaves the box once it started. */
export async function runShell(sh: { command: string; context: boolean }, typed: string, full: string): Promise<void> {
  closeCommands();
  closeMention();
  if (!sh.command) { notice(() => t("shell.empty"), "info"); return; }
  const C = stores().composer, cp = composer();
  if (C.getState().sending) { notice(() => t("shell.busy"), "info"); return; }
  C.setState({ sending: true });
  cp?.sync();
  cp?.clearNotice();
  let sid: string;
  try {
    sid = stores().session.getState().sid || await page.ensureSession(rawTitle(full.slice(0, 80))) || "";
    // (the bar comes with the state: a fast command may be done before this answer arrives)
    // (Stage 5.0v, D248 in addition) one request id per command until it is known taken (its own slot "<sid>:shell"
    // beside the messages'): the same command pressed again after a lost answer runs once
    const slot = `${sid}:shell`, requestId = sendIdFor(storage(), slot, sendFingerprint(["shell", sh.command, sh.context]), () => uuid());
    await api(`/api/sessions/${sid}/shell`, { method: "POST", body: JSON.stringify({ command: sh.command, context: sh.context, requestId }) });
    sendIdDrop(storage(), slot, requestId);
  } catch (err) {
    // (a 401 shows the login form; a missing project opens the picker and the text stays for after it)
    const e = err as { code?: string; message?: string; params?: unknown };
    if (!page.askedForProject(err) && !loggedOut(err)) notice(() => t("shell.runFailed", { error: requestErrorText(e.code, e.message, e.params) }));
    return;
  } finally { C.setState({ sending: false }); cp?.sync(); }
  clearText(sid, typed);
  rememberSent(storage(), full); // (↑ brings it back: cards are not .msg-user bubbles)
  stores().session.setState({ stick: true });
}

registerTranscriptView("shell", ShellRow);
registerIsland("shell:bar", ShellBar);
if (page.has("on")) {
  hook("submit", 60, submitShell);
  const host = typeof document !== "undefined" ? document.getElementById("shell-bar-host") : null;
  if (host) mountNow(host, "shell:bar");
  // ↑ / ↓ bring back a sent text without an input event: the box's hint (ComposerBox) shows at once, as the keys' next
  // read sees it (the composer's store changed in the key's handler)
  document.getElementById("form")?.addEventListener("keyup", (e) => { if ((e.target as Element | null)?.id === "text" && (e.key === "ArrowUp" || e.key === "ArrowDown")) flushSync(() => {}); });
}
