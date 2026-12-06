// The launcher's and the shortcuts list's insides (Stage 8.8g3, D432: a lazy part; were in Launcher.tsx). The frames
// (#launcher, #keys: hidden, the layer, the keys, the focus) stay in the first chunk with the host (Launcher.tsx), which
// is always in the page, so this chunk comes at boot and is there before either opens (the field takes the focus then).
//   LnBody: the field (#ln-q), the rows (#ln-list: lib rankLauncher's, the matched letters marked; the pointer picks a
//     row as it moves over it and a click runs it) and the foot
//   KeysBody: lib SHORTCUTS with the keys of this platform (#keys-body's groups)
import { Fragment, useLayoutEffect, type ReactNode, type RefObject } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { isMac, keys, ln, pick, runRow, setQuery } from "./store.ts";
import { markHits, shortcutKeys } from "../../lib/core-pane.ts";
import { SHORTCUTS } from "../../lib/core-ui.ts";

const mac = () => isMac;
const KIND: Record<string, string> = { session: "launcher.kindSession", project: "launcher.kindProject", action: "launcher.kindAction" };

/** The launcher's field, rows and foot (`q`, `list`: the frame's refs to the field and the list). */
export function LnBody({ q, list }: { q: RefObject<HTMLInputElement | null>; list: RefObject<HTMLUListElement | null> }): ReactNode {
  const t = useT();
  const s = useStore(ln, (x) => x);
  const rowOf = (target: EventTarget) => (target as Element).closest?.<HTMLElement>(".ln-opt");
  const active = s.open && s.rows.length ? `ln-opt-${s.i}` : undefined;
  // (its chunk came after the launcher opened: the field takes the focus the frame could not give it)
  useLayoutEffect(() => { if (ln.getState().open && document.activeElement !== q.current) q.current?.focus(); }, [q]);
  return (
    <>
      <div className="ln-search">
        <Icon name="search" />
        <input id="ln-q" ref={q} className="ln-q" type="search" role="combobox" aria-expanded="true" aria-controls="ln-list" aria-autocomplete="list" autoComplete="off" spellCheck={false} enterKeyHint="go"
          placeholder={t("launcher.placeholder")} aria-label={t("launcher.title")} aria-activedescendant={active} value={s.q}
          onChange={(e) => { setQuery(e.currentTarget.value); if (list.current) list.current.scrollTop = 0; }} />
      </div>
      <ul id="ln-list" ref={list} className="ln-list" role="listbox" aria-label={t("launcher.results")}
        onMouseMove={(e) => { const li = rowOf(e.target); if (li && Number(li.dataset.i) !== s.i) pick(Number(li.dataset.i)); }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => { const li = rowOf(e.target); if (li) runRow(Number(li.dataset.i)); }}>
        {!s.open ? null : s.rows.length ? s.rows.map((r, i) => (<Fragment key={i}>
          {/* (Stage 10.2c) a group's head where the kind changes (store.ts rank groups them) */}
          {i && s.rows[i - 1]!.item.kind === r.item.kind ? null : <li className="ln-h" role="presentation">{t(KIND[r.item.kind] ?? "launcher.kindAction")}</li>}
          <li className="ln-opt" id={`ln-opt-${i}`} role="option" aria-selected={i === s.i} data-i={String(i)}>
            <Icon name={r.item.icon || "chevron"} />
            <span className="ln-text">
              <span className="ln-label">{markHits(r.item.label, r.hits).map(([text, hit], k) => (hit ? <mark key={k}>{text}</mark> : text))}</span>
              {r.item.detail ? <span className="ln-detail">{r.item.detail}</span> : null}
            </span>
            {r.item.keys ? <kbd>{shortcutKeys(r.item.keys, mac()).map(([k]) => k).join(" ")}</kbd> : null}
            <span className="ln-kind ln-kind-sr">{t(KIND[r.item.kind] ?? "launcher.kindAction")}</span>
          </li>
        </Fragment>)) : <li className="ln-empty" role="option" aria-disabled="true">{t("launcher.empty")}</li>}
      </ul>
      <div className="ln-foot" aria-hidden="true">
        <span className="ln-key"><kbd>↑</kbd><kbd>↓</kbd><span>{t("launcher.move")}</span></span>
        <span className="ln-key"><kbd>Enter</kbd><span>{t("launcher.open")}</span></span>
        <span className="ln-key"><kbd>Esc</kbd><span>{t("launcher.close")}</span></span>
        <span>{t("launcher.prefixes")}</span>
      </div>
    </>
  );
}

/** The shortcuts list's groups (while it shows). */
export function KeysBody(): ReactNode {
  const t = useT();
  const s = useStore(keys, (x) => x);
  return (
    <>
      {s.open ? SHORTCUTS.map(([title, rows]) => (
        <section key={title} className="keys-group">
          <h3>{t(title)}</h3>
          <dl className="keys-list">
            {rows.map(([ks, what]: [string, string]) => [
              <dt key={`${ks}t`}>{shortcutKeys(ks, mac()).map(([k, isKey], i) => (isKey ? <kbd key={i}>{k}</kbd> : <span key={i} className="keys-sep">{k}</span>))}</dt>,
              <dd key={`${ks}d`}>{t(what)}</dd>,
            ])}
          </dl>
        </section>
      )) : null}
    </>
  );
}
