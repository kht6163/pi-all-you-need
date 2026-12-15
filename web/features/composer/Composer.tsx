// The composer's parts (Stage 8.7a, D427): drawn from the `composer` and `session` stores; what a key, a paste, an
// input or a click does is the page's composer (web/core/composer.ts, read through `actions()` - not imported: its code
// is lib.js's, made by app.js before this bundle).
//   ComposerBox: textarea#text (uncontrolled - no value prop: the actions assign it only when a session switches or
//     words are put in, so an IME's composition is never rewritten under it) and #paste-hint
//   SendStop: #stop (while the agent works or a compaction runs) and #send
//   NoticeLine: #notice (its text a function: drawn again in another language; an action's link button after it)
//   EscHint: #esc-hint (Esc twice's first press)
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Composer } from "../../core/composer.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { parseShell } from "../../lib/shell.ts";
import { useFootHasPrimary } from "../changes/slots.ts";
import { TokenMirror } from "../att-tokens/index.ts";

/** The page's composer actions (app.js made them; a test sets its own: web/core/composer.ts setPageComposer). */
const actions = (): Composer | undefined => (globalThis as unknown as { __piaynPageComposer?: Composer }).__piaynPageComposer;

/** Whether the open session's message is on its way (its box holds still, Stage 4.6b). */
function useHeld(): boolean {
  const sid = useStore(stores().session, (s) => s.sid);
  return useStore(stores().composer, (s) => !!s.hold && s.hold.sid === sid);
}

export function ComposerBox(): ReactNode {
  const t = useT();
  const held = useHeld();
  const ready = useStore(stores().composer, (s) => s.gate.ready), blocked = useStore(stores().composer, (s) => s.gate.blocked);
  const busy = useStore(stores().session, (s) => s.busy), home = useStore(stores().session, (s) => !s.sid);
  const mode = useStore(stores().composer, (s) => (s.sendInterrupt ? "interrupt" : s.busyMode));
  const pasteHint = useStore(stores().composer, (s) => s.pasteHint);
  const hasAtts = useStore(stores().composer, (s) => s.atts.length > 0);
  const value = useStore(stores().composer, (s) => s.value);
  const shell = parseShell?.(value) ?? null;
  const placeholder = !ready ? blocked : busy ? t(mode === "interrupt" ? "composer.busyInterrupt" : mode === "steer" ? "composer.busySteer" : "composer.busyFollowUp") : t(home ? "home.placeholder" : "composer.placeholder"); // (Stage 10.1c, mock d2 / p2: the home's box)
  // the box's own listeners, on the element (not React's root delegation): an input event a script dispatches without
  // bubbling (a vanilla part setting the value, the e2e) still reaches them, and they run before the page's own
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const input = () => actions()?.input(), key = (e: KeyboardEvent) => actions()?.keydown(e), paste = (e: ClipboardEvent) => actions()?.paste(e);
    const before = (e: InputEvent) => actions()?.tokenInput(e); // (Stage 12.4x) a touch keyboard's Backspace at a token
    el.addEventListener("input", input);
    el.addEventListener("keydown", key);
    el.addEventListener("paste", paste);
    el.addEventListener("beforeinput", before);
    return () => { el.removeEventListener("input", input); el.removeEventListener("keydown", key); el.removeEventListener("paste", paste); el.removeEventListener("beforeinput", before); };
  }, []);
  return (
    <>
      {/* (Stage 12.4p, D639) the attachments' tokens drawn behind the box's words, their cards on hover / tap */}
      {hasAtts ? <TokenMirror box={ref} /> : null}
      <textarea ref={ref} id="text" rows={1} enterKeyHint="enter" role="combobox" aria-label={t("composer.label")} aria-autocomplete="list" aria-controls="mention"
        aria-expanded="false" placeholder={placeholder} readOnly={held} />
      {/* shown while the box holds a long paste's "[Pasted #n: …]" token (Stage 2.5n) */}
      <p id="paste-hint" className="paste-hint" hidden={!pasteHint}>{t("composer.pasteHint")}</p>
      {/* (Stage 8.7c; was app.d/shell.js) the text is a "!cmd": where it runs and who sees the output (web/features/shell) */}
      <p id="shell-hint" className="shell-hint" hidden={!shell}>{shell ? t(shell.context ? "shell.hintContext" : "shell.hintLocal") : ""}</p>
    </>
  );
}

export function SendStop(): ReactNode {
  const t = useT();
  const busy = useStore(stores().session, (s) => s.busy), compacting = useStore(stores().session, (s) => s.compacting);
  const queued = useStore(stores().session, (s) => s.queuedCount);
  const sending = useStore(stores().composer, (s) => s.sending);
  const value = useStore(stores().composer, (s) => s.value);
  const gate = useStore(stores().composer, (s) => s.gate);
  // (Stage 9.9c, D466; review R98) while an action card with its own main button waits in the log (an Ask card: the
  // session asks), Send is not filled (.quiet: outlined, sends as ever): one filled button on the screen
  // (Stage 10.1r, review R100 fix 3) so too while the Changes tab's band shows its primary button (Commit, Send n comments)
  const asks = useStore(stores().session, (s) => { const a = (s.state as { asks?: unknown } | null)?.asks; return Array.isArray(a) && a.length > 0; });
  const asking = useFootHasPrimary() || asks;
  const has = value.trim() !== "" || gate.done;
  // Stop holds every queued message for the person to send (Stage 5.0d): say so while there are some
  const stopLabel = t(queued ? "stop.withQueue" : "stop");
  const sendLabel = !gate.ready ? gate.blocked : gate.pending ? t("send.waitUpload") : gate.failed ? t("send.fixFailed") : t("send");
  return (
    <>
      {/* Stop also cancels a compaction (web/core/composer.ts stop); (Stage 9.9c, D466) an outlined circle, never filled:
          Send (↑) is the screen's one filled button */}
      <button type="button" id="stop" className="stop" hidden={!(busy || compacting)} title={stopLabel} aria-label={stopLabel} onClick={() => actions()?.stop()}>
        <Icon name="square" />
      </button>
      {/* while the agent works an empty composer shows Stop instead of Send */}
      <button type="submit" id="send" className={asking ? "send quiet" : "send"} disabled={sending || !has || gate.pending || gate.failed || !gate.ready}
        hidden={busy && !has && !gate.pending && !gate.failed} title={sendLabel} aria-label={t("send")}>
        <Icon name="arrow-up" />
      </button>
    </>
  );
}

export function NoticeLine(): ReactNode {
  useT(); // (a language switch draws the text function again)
  const n = useStore(stores().composer, (s) => s.notice);
  const shown = typeof n.msg === "function" ? n.msg() : n.msg || "";
  const act = shown && n.action ? n.action : null;
  return (
    <p id="notice" className={n.kind === "info" ? "notice info" : "notice"} role="status" hidden={!shown}>
      {shown}
      {act ? " " : null}
      {act ? <button type="button" className="link-btn notice-act" onClick={() => { const run = act.run; actions()?.notice(""); run(); }}>{act.label()}</button> : null}
    </p>
  );
}

export function EscHint(): ReactNode {
  const hint = useStore(stores().composer, (s) => s.escHint);
  return <p id="esc-hint" className="esc-hint" role="status" hidden={!hint}>{hint}</p>;
}
