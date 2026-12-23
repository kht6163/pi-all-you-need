// "!cmd"'s parts (Stage 8.7c; were public/app.d/shell.js's, Stage 3.1c):
//   ShellRow: the log row of item "shell" — a folding card (details.tool.shell, open unless the reader folded it): the
//     command, how it ended, how long it took, local or not; its actions first (the body scrolls: Copy stays in reach of
//     a long output's start), the whole output (GET /shell/<entryId>, display-masked) when the state clipped it, the output
//   ShellBar: #shell-bar above the notice line while the open session's command runs (state.shell.running): what runs,
//     its clock from the server's start, Stop (POST /shell/stop with its id: a late Stop never stops a later command)
import { useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { api } from "../../core/api.ts";
import { loggedOut } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t, useT } from "../../core/i18n.ts";
import { askMasked, masking, maskRev } from "../../core/masking.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { cardChoice } from "../transcript/folds.ts";
import { eidOf, MsgTime, useFold, useFolds, useRow, useSid } from "../transcript/items.tsx";
import type { RowView } from "../transcript/rows.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { fmtDuration, fmtElapsed } from "../../lib/core-tools.ts";
import { shellBadge } from "../../lib/shell.ts";

const errText = (err: any) => requestErrorText(err.code, err.message, err.params);

function Copy({ text }: { text: () => string }): ReactNode {
  const tt = useT();
  const [said, setSaid] = useState<"" | "ok" | "no">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const click = async () => {
    const ok = !!(await page.copyText(text()));
    setSaid(ok ? "ok" : "no");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(""), 1500);
  };
  // (a class of its own: the log's other click handlers act on the answer's and tool's Copy)
  return (
    <button type="button" className="shell-copy" title={tt("shell.copy")} aria-label={tt("shell.copy")} onClick={() => void click()}>
      <Icon name={said === "ok" ? "check" : said === "no" ? "alert" : "copy"} /><span className="">{tt(said === "ok" ? "code.copied" : said === "no" ? "code.copyFailed" : "code.copy")}</span>
    </button>
  );
}

export const ShellRow: RowView = ({ item, rowKey, rowRef }) => {
  const tt = useT();
  useFolds(rowKey);
  const [ref, cb] = useRow<HTMLDetailsElement>(rowRef, { __item: item });
  const choice = cardChoice(rowKey), open = choice ?? true;
  const toggle = useFold(rowKey, open);
  const rev = useStore(masking, (s) => s.rev); // (Stage 13.0k: the whole output goes once the masking switch changes)
  const [full, setFull] = useState<{ id: number; text: string; rev: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const shown = full && full.id === item.entryId && full.rev === rev ? full : null;
  const badge = shellBadge(item);
  // (Stage 10.3e; the server's 10.3f) a command the server's stop cut short (a new worktree's setup command): it says so
  const out = shown ? shown.text : item.status === "failed" ? item.error || "" : item.output || (item.status === "killed" && item.error ? tt("shell.cut") : "");
  const setup = item.origin === "setup";
  const ms = fmtDuration(item.ms);
  const sid = useSid(); // (Stage 11.3j: a preview's session in a preview)
  const loadFull = async () => {
    if (!sid || loading) return;
    setLoading(true);
    try {
      const r: any = await askMasked(() => api(`/api/sessions/${sid}/shell/${item.entryId}`));
      if (!ref.current?.isConnected) return; // (another session opened meanwhile, or the preview closed)
      flushSync(() => setFull({ id: item.entryId, text: String(r.text ?? ""), rev: maskRev() }));
    } catch (err) {
      if (!loggedOut(err)) page.notice(() => t("tool.showFullFailed", { error: errText(err) }));
    } finally { setLoading(false); }
  };
  return (
    <details ref={cb} className="tool shell" data-status={badge.tone} open={open} onToggle={toggle} data-user={choice === undefined ? undefined : "1"} data-key={rowKey} {...eidOf(item)}>
      <summary title={item.command || ""}>
        <Icon name="terminal" cls="ti" />{setup ? <span className="chip shell-local">{tt("shell.setup")}</span> : <span className="shell-bang">{item.context ? "!" : "!!"}</span>}<code className="target">{item.command || ""}</code>
        <span className={`badge ${badge.tone === "error" ? "st-fail" : "st-q"}`}>{tt(badge.key, badge.params)}</span>
        {ms ? <span className="shell-ms">{ms}</span> : null}
        {!item.context ? <span className="chip shell-local" title={tt("shell.localTitle")}>{tt("shell.local")}</span> : null}
        <Icon name="chevron" cls="chev" />
      </summary>
      <div className="tool-body">
        <div className="shell-actions">
          {(item.truncated || item.clipped) && !shown ? <span className="shell-cut">{tt("shell.truncated")}</span> : null}
          <Copy text={() => (shown ? shown.text : item.output || item.error || "")} />
          <MsgTime at={item.at} />
        </div>
        {item.clipped && typeof item.entryId === "number" && !shown ? <button type="button" className="shell-full" disabled={loading} onClick={() => void loadFull()}>{tt("tool.showFull")}</button> : null}
        <pre className="term">{out || tt("shell.noOutput")}</pre>
      </div>
    </details>
  );
};

/** The open session's running command (none: hidden). */
export function ShellBar(): ReactNode {
  const tt = useT();
  const run = useStore(stores().session, (s) => { const r = s.state && (s.state as any).shell && (s.state as any).shell.running; return r && typeof r.command === "string" ? r : null; });
  const sid = useStore(stores().session, (s) => s.sid);
  const [stopping, setStopping] = useState<string | null>(null);
  const now = useNow();
  const stop = async () => {
    if (!sid || !run) return;
    setStopping(String(run.id ?? run.at));
    try { await api(`/api/sessions/${sid}/shell/stop`, { method: "POST", body: JSON.stringify(run.id ? { id: String(run.id) } : {}) }); }
    catch (err) { setStopping(null); if (sid === stores().session.getState().sid && !loggedOut(err)) page.notice(() => t("shell.stopFailed", { error: errText(err) })); }
  };
  const busy = !!run && stopping === String(run.id ?? run.at);
  return (
    <div id="shell-bar" className="shell-bar" role="status" hidden={!run}>
      <Icon name="loader" cls="shell-spin" />
      <span className="shell-bar-label">{run ? tt(run.origin === "setup" ? "shell.setup" : run.context ? "shell.running" : "shell.runningLocal") : ""}</span>
      <code className="shell-bar-cmd" title={run ? run.command : undefined}>{run ? run.command : ""}</code>
      <span className="shell-bar-time">{run ? fmtElapsed(now - (Number(run.at) || now)) : ""}</span>
      <button type="button" id="shell-stop" className="btn btn-outline btn-sm shell-stop" disabled={busy} title={tt("shell.stopTitle")} aria-label={tt("shell.stopTitle")} onClick={() => void stop()}>
        <Icon name="square" /><span>{tt("shell.stop")}</span>
      </button>
    </div>
  );
}
