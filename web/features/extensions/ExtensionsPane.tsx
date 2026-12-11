// Settings > Extensions (Stage 3.1a; pi-pocket's Extensions sheet; React since Stage 8.2b, D417). One card per switch
// from GET /api/extensions (store.ts): its title and description (lib extensionRows), Off / On (a radiogroup: arrows
// move and choose) and a line with its default. A choice is saved at once; the buttons are disabled while a save is in
// flight; a failed save puts the switch back and says so. Switches a feature groups (lib registerExtensionGroup:
// GitHub's pr-watch, push, pr-comment; Stage 5.6k, D294) share one card, a block each. Each switch's block is the card
// a vanilla feature adds its own setting to (App.emit("extCard"): app.d/background.js's limit), and the "No
// progress" card stands before the list (NoProgressCard.tsx, Stage 8.7g). Every string is text.
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { page } from "../../core/page-ref.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { NoProgressCard } from "./NoProgressCard.tsx";
import { extStore, load, onRedraw, save, type ExtMsg, type ExtRow } from "./store.ts";
import { registerErrors, requestErrorText } from "../../lib/core-errors.ts";
import { stepIndex } from "../../lib/core-models.ts";
import { extensionGroups, extensionNote, extensionRows } from "../../lib/extensions.ts";

// (Stage 11.7y) a switch turned on where it does not run (src/features/extensions.ts platformUnsupported)
registerErrors({ platform_unsupported: "ext.err.platform" });

/** The tab's line as text (a save's in the language shown, with the switch's title as shown now). */
export function msgText(msg: ExtMsg, rows: ExtRow[] | null, t: (k: string, p?: Record<string, unknown>) => string): string {
  if (!msg) return "";
  if (msg.kind === "ok") return t(msg.on ? "ext.savedOn" : "ext.savedOff", { name: (rows ?? []).find((r) => r.id === msg.id)?.title ?? msg.title });
  return msg.code ? requestErrorText(msg.code, msg.message, msg.params) : t("ext.saveFailed");
}

/** While mounted, a vanilla feature's own setting on this card (App.emit("extCard")), drawn again on renderExtensions. */
function useExtCard(ref: RefObject<HTMLElement | null>, row: ExtRow, locale: string): void {
  const rowRef = useRef(row);
  rowRef.current = row;
  useLayoutEffect(() => {
    const card = ref.current;
    const emit = (page.has("extCard") ? page.extCard : undefined);
    if (!card || !emit) return;
    let added: ChildNode[] = [];
    const draw = () => {
      for (const n of added) n.remove();
      const before = new Set(card.childNodes);
      emit(rowRef.current, card);
      added = [...card.childNodes].filter((n) => !before.has(n));
    };
    draw();
    const off = onRedraw(draw);
    return () => { off(); for (const n of added) n.remove(); };
  }, [ref, row.id, row.on, locale]);
}

/** Arrows / Home / End move the focus among the enabled options and choose (Space / Enter / a click choose). */
function radioKeys(e: KeyboardEvent<HTMLElement>, pick: (b: HTMLElement) => void): void {
  const bs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => !b.disabled);
  const i = bs.indexOf(document.activeElement as HTMLButtonElement);
  const k = ({ ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" } as Record<string, string>)[e.key];
  if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const b = bs[stepIndex(bs.length, i, k)]!;
  b.focus();
  pick(b);
}

function SwitchBlock({ row, inGroup, busy, choose }: { row: ExtRow; inGroup: boolean; busy: boolean; choose: (id: string, on: boolean) => void }) {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLElement>(null);
  useExtCard(ref, row, locale);
  const h = `se-h-${row.id}`;
  // (Stage 11.8a) a switch that does not run on this OS (the server's `unsupported`): On disabled, why under it (the
  // No progress card's way: a disabled control, its hint saying why; .st-seg's disabled look keeps its size)
  const why = row.unsupported ? `se-why-${row.id}` : undefined;
  const body = (
    <>
      {inGroup ? <h4 id={h} className="se-sub-title">{row.title}</h4> : <h3 id={h} className="card-title">{row.title}</h3>}
      {row.desc ? <p className="field-hint">{row.desc}</p> : null}
      <div className="seg st-seg" role="radiogroup" aria-labelledby={h} onKeyDown={(e) => radioKeys(e, (b) => choose(row.id, b.dataset.extOpt === "on"))}>
        {(["off", "on"] as const).map((opt) => {
          const on = (opt === "on") === row.on;
          return (
            <button key={opt} className="seg-btn" type="button" role="radio" data-ext-opt={opt} aria-checked={String(on) as "true" | "false"}
              tabIndex={on ? 0 : -1} disabled={busy || (opt === "on" && !!why)} aria-describedby={opt === "on" ? why : undefined}
              onClick={() => choose(row.id, opt === "on")}><span>{t(opt === "on" ? "ext.on" : "ext.off")}</span></button>
          );
        })}
      </div>
      {why ? <p id={why} className="field-hint se-why">{t("ext.err.platform")}</p> : null}
      <p className="field-hint se-note">{extensionNote(row)}</p>
    </>
  );
  return inGroup
    ? <div ref={ref as RefObject<HTMLDivElement>} className="se-sub" data-ext={row.id} role="group" aria-labelledby={h}>{body}</div>
    : <section ref={ref as RefObject<HTMLElement>} className="card st-card se-card" data-ext={row.id} aria-labelledby={h}>{body}</section>;
}

export default function ExtensionsPane() {
  const t = useT();
  const shown = usePaneShown("extensions");
  const s = useStore(extStore, (x) => x);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (shown) void load(); }, [shown]);
  const card = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-ext="${CSS.escape(id)}"]`) ?? null;
  // (a link asked for a card: scrolled into view, its switch focused, once the list shows)
  useEffect(() => {
    if (!s.want || !s.list) return;
    const c = card(s.want);
    extStore.setState({ want: null });
    if (c) { c.scrollIntoView({ block: "nearest" }); c.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }); }
  }, [s.want, s.list]);
  // (the buttons were disabled during a save: the focus goes back to the card's chosen one)
  useEffect(() => {
    if (!s.refocus || s.busy) return;
    const c = card(s.refocus);
    extStore.setState({ refocus: null });
    c?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [s.refocus, s.busy]);
  const choose = (id: string, on: boolean) => { void save(id, on, !!listRef.current?.contains(document.activeElement)); };
  // (texts again on a language switch: the rows keep the server's values, extensionRows only adds the texts)
  const rows: ExtRow[] | null = s.list ? extensionRows({ extensions: s.list }) : null;
  const msg = msgText(s.msg, rows, t);
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.extensions.lede")}</p>
      <NoProgressCard />
      <div id="se-list" className="se-list" ref={listRef}>
        {!rows ? <p className="field-hint">{t(s.loadFailed ? "ext.loadFailed" : "ext.loading")}</p>
          : !rows.length ? <p className="field-hint">{t("ext.none")}</p>
          : (extensionGroups(rows) as ({ row: ExtRow; group?: undefined } | { group: string; rows: ExtRow[]; row?: undefined })[]).map((g) => (g.group !== undefined
            ? (
              <section key={`g:${g.group}`} className="card st-card se-card se-group" data-ext-group={g.group} aria-labelledby={`se-g-${g.group}`}>
                <h3 id={`se-g-${g.group}`} className="card-title">{t(`ext.group.${g.group}.title`)}</h3>
                <p className="field-hint">{t(`ext.group.${g.group}.desc`)}</p>
                {g.rows.map((r) => <SwitchBlock key={r.id} row={r} inGroup busy={s.busy} choose={choose} />)}
              </section>
            )
            : <SwitchBlock key={g.row!.id} row={g.row!} inGroup={false} busy={s.busy} choose={choose} />))}
      </div>
      <p id="se-msg" className={`pv-meta${s.msg ? ` ${s.msg.kind}` : ""}`} role="status" hidden={!msg}>{msg}</p>
    </div>
  );
}
