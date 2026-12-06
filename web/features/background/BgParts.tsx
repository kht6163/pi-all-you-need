// Background tasks' parts in the first chunk (Stage 3.9v, D180; React since Stage 8.2l): the panel's frame (#bg-panel,
// D418; its inside the lazy BgBody), the pill under the composer (#bg-pill, its host made by index.ts), and the
// transcript card (item "background": a log row view since Stage 8.6l, was a vanilla fold card with this inside as an
// island) with the group's title line (Stage 4.3a, 4.6f, D217).
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { eidOf, useFold, useFolds, useRow } from "../transcript/items.tsx";
import { cardChoice } from "../transcript/folds.ts";
import type { RowView } from "../transcript/rows.tsx";
import { bg, closeBg, openBg, panel, pillCount } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { bgBadge, bgDuration, bgGroupHead } from "../../lib/background.ts";
import { fullTime, msgTime } from "../../lib/core-sessions.ts";
import { openAgyRun } from "../antigravity/open.ts";

const Body = lazy(() => chunk(withCss("background", import("./BgBody.tsx"))));

export function BgSheet() {
  const s = useStore(panel, (x) => x);
  return (
    <Sheet id="bg-panel" box="bg-board" panel="bg-pnl" title="bg-title" layer="background" state={s}
      onBack={() => closeBg(true)} onBackdrop={() => closeBg(true)} onEscape={() => closeBg(true)}>
      <Suspense fallback={null}><Body /></Suspense>
    </Sheet>
  );
}

/** "N in background" under the composer while the open session has running tasks; a tap opens the panel. */
export function BgPill({ host }: { host: HTMLElement }) {
  const t = useT();
  const n = useStore(bg, (d) => pillCount(d, page.currentSession() || ""));
  const text = n ? t("bg.pill", { count: n }) : "";
  useLayoutEffect(() => {
    host.hidden = !n;
    if (!n) return;
    host.title = t("bg.pillTitle");
    host.setAttribute("aria-label", `${text} · ${t("bg.pillTitle")}`);
  }, [host, n, text, t]);
  return <><Icon name="terminal" /><span className="bg-pill-dot" /><span className="bg-pill-text">{text}</span></>;
}

type CardItem = { command?: string; ms?: number; output?: string; clipped?: boolean; at?: number; task?: string; group?: number; gi?: number; status?: string; [k: string]: unknown };

/** A message time as the log's other rows show it (app.js timeNode). */
function When({ at }: { at?: number }) {
  const d = new Date(at || NaN);
  if (!Number.isFinite(d.getTime())) return null;
  return <time className="msg-time" dateTime={d.toISOString()} title={fullTime(at)}>{msgTime(at)}</time>;
}

/** The card's summary and body (a fold card like "!cmd"'s): how it ended, how long it ran, the end of its output, Output, Copy. */
export function BgCard({ item }: { item: CardItem }) {
  const t = useT();
  const badge = bgBadge(item);
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const ok = await (page.copyText(item.output || "") ?? Promise.resolve(false));
    setCopied(ok ? "code.copied" : "code.copyFailed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 1500);
  };
  const tone = badge.tone === "done" ? "muted" : badge.tone === "error" ? "danger" : "warning";
  return (
    <>
      <summary title={item.command || ""}>
        <Icon name="terminal" cls="ti" /><span className="bg-card-label">{t("bg.cardLabel")}</span><code className="target">{item.command || ""}</code>
        <span className={`badge ${tone === "danger" ? "st-fail" : "st-q"}`}>{t(badge.key, badge.params)}</span><span className="bg-card-ms">{bgDuration(item.ms)}</span><Icon name="chevron" cls="chev" />
      </summary>
      <div className="tool-body">
        <div className="bg-card-actions">
          {item.clipped ? <span className="bg-card-cut">{t("bg.cardEnd")}</span> : null}
          {item.kind === "antigravity" && item.task ? <button className="bg-card-open bg-agy-open" type="button" onClick={() => openAgyRun(page.currentSession() || "", item.task!)}><Icon name="terminal" /><span>{t("agy.run.open")}</span></button> : null}
          <button className="bg-card-open" type="button" onClick={() => openBg("session", page.currentSession() || undefined, item.task)}><Icon name="terminal" /><span>{t("bg.showOutput")}</span></button>
          <button className="bg-card-copy" type="button" title={t("bg.copyOutput")} aria-label={t("bg.copyOutput")} onClick={() => void copy()}><Icon name="copy" /><span>{t(copied ?? "code.copy")}</span></button>
          <When at={item.at} />
        </div>
        <pre className="term">{item.output || t("bg.noOutput")}</pre>
      </div>
    </>
  );
}

/** The group's title line: "3 background tasks ended" and, when some did not exit with code 0, a badge with how many. */
function BgGroupHead({ h }: { h: { count: number; failed: number } }) {
  const t = useT();
  return (
    <div className="bg-group-head">
      <Icon name="terminal" cls="ti" /><span className="bg-group-title">{t("bg.groupHead", { count: h.count })}</span>
      {h.failed ? <span className="badge st-fail">{t("bg.groupFailed", { count: h.failed })}</span> : null}
    </div>
  );
}

/** The card: a fold card like "!cmd"'s, open unless the reader folded it (kept by its row's key). */
function BgFold({ item, rowKey, row }: { item: CardItem; rowKey: string; row?: (n: HTMLElement | null) => void }) {
  useFolds();
  const choice = cardChoice(rowKey);
  const open = choice ?? true;
  const toggle = useFold(rowKey, open);
  const badge = bgBadge(item);
  const g = item.group ?? 0, gi = item.gi ?? 0;
  const cls = g > 1 ? `tool bg-card bg-grouped${gi ? "" : " bg-group-first"}${gi === g - 1 ? " bg-group-last" : ""}` : "tool bg-card";
  const ref = useRef<HTMLDetailsElement & { __item?: unknown }>(null);
  const cb = useRef<((n: HTMLDetailsElement | null) => void) | null>(null);
  cb.current ??= (n) => { ref.current = n; row?.(n); };
  useLayoutEffect(() => { if (ref.current) ref.current.__item = item; });
  return (
    <details ref={cb.current} className={cls} data-status={badge.tone} open={open} onToggle={toggle}
      data-user={choice === undefined ? undefined : "1"} data-key={row ? rowKey : undefined} {...eidOf(item)}>
      <BgCard item={item} />
    </details>
  );
}

/**
 * The log row of item "background" (Stage 8.6l): its card; the first card of tasks that ended together comes in a box
 * with the group's line (the box is the row, the card in it names the entry).
 */
export const BgRow: RowView = ({ item, rowKey, rowRef }) => {
  const h = bgGroupHead(item);
  const [, cb] = useRow<HTMLElement>(rowRef, {});
  if (!h) return <BgFold item={item} rowKey={rowKey} row={cb} />;
  return (
    <div ref={cb} className="bg-group" data-key={rowKey}>
      <BgGroupHead h={h} />
      <BgFold item={item} rowKey={rowKey} />
    </div>
  );
};

/** A session row's running tasks (the list row's sessionRow slot, 23: its hook number until Stage 8.5d). */
export function BgRowMark({ args }: { args: unknown[] }) {
  const t = useT();
  const k = useStore(bg, (x) => x.counts[(args[0] as { id: string }).id] ?? 0);
  if (!(k > 0)) return null;
  const title = t("bg.rowMark", { count: k });
  return <span className="s-bg" title={title} role="img" aria-label={title}><Icon name="terminal" /><span className="s-bg-n">{String(k)}</span></span>;
}
