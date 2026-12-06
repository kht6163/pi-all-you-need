// A custom single-choice listbox (Stage 3.7h; React since Stage 8.2c; shared web/ui since Stage 8.7g, when the vanilla
// app.d/mcp-listbox.js mcpSelect went) styled like the model chip / .menu (user rule 2026-10-22: no native select):
// the trigger (icon, value, muted hint, chevron; aria-haspopup=listbox) opens a .menu of role=option rows, the chosen
// one accent-soft with a check; arrows, Home / End move, Enter / Space pick, Esc and Tab close, the focus goes back to
// the trigger. It stands on the back stack as "mcp-listbox" while open (Back closes it) and closes on a pointerdown
// outside and on the occasions the "mcp-listbox" overlay names (login, hashchange, another overlay, settings closed or
// opened: web/features/settings/index.ts registers it; its close calls listboxCloser.f).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLayer } from "../core/layers.ts";
import { Icon } from "./controls.tsx";
import { listboxCloser } from "./listbox-closer.ts";
import { page } from "../core/page-ref.ts";
import { stepIndex } from "../lib/core-models.ts";

export type Option = { value?: string; label?: string; hint?: string; icon?: string; caption?: string; sep?: boolean };

// (the open one's close, one at a time: the "mcp-listbox" overlay — closeOn login, hashchange, open:overlay, settings,
// open:settings — calls it)
const holder = listboxCloser;

export function Listbox({ uiKey, label, name, options, value, onPick, disabled, wide }: {
  uiKey: string; label?: string; name?: string; options: Option[]; value: string; onPick: (v: string) => void; disabled?: boolean; wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const opts = options.filter((o) => o.value !== undefined);
  const cur = opts.find((o) => o.value === value) || opts[0] || { label: "", value: "" };
  const aria = label || name ? `${label || name}: ${cur.label}` : cur.label;
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  useLayer(open, "mcp-listbox", () => close(false));
  // (a disabled trigger: a change began; its listbox closes)
  if (open && disabled) setOpen(false);
  useEffect(() => {
    if (!open) return;
    const me = () => close(false);
    holder.f = me;
    const outside = (e: PointerEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) close(false); };
    addEventListener("pointerdown", outside, true);
    return () => { removeEventListener("pointerdown", outside, true); if (holder.f === me) holder.f = null; };
  }, [open]);
  // the chosen option (else the first) takes the focus when it opens
  useLayoutEffect(() => {
    if (!open || !pop.current) return;
    (pop.current.querySelector<HTMLElement>('[aria-selected="true"]') || pop.current.querySelector<HTMLElement>('[role="option"]'))?.focus();
  }, [open]);
  const toggle = () => {
    if (open) { close(true); return; }
    holder.f?.();
    page.closeOverlays("open:overlay");
    setOpen(true);
  };
  const pick = (v: string) => { close(true); if (v !== value) onPick(v); };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = document.activeElement as HTMLElement;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (e.key === "Tab") { close(false); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (rows.includes(at)) pick(at.dataset.value ?? ""); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    rows[stepIndex(rows.length, rows.indexOf(at), e.key)]?.focus();
  };
  const id = `smc-lb-${uiKey}`;
  // (a listbox holds options and groups only: the separator is hidden from assistive tech, a caption names a group)
  const groups: { cap: Option | null; rows: Option[]; sepBefore: boolean }[] = [{ cap: null, rows: [], sepBefore: false }];
  for (const o of options) {
    if (o.sep) { groups.push({ cap: null, rows: [], sepBefore: true }); continue; }
    if (o.caption) { const g = groups.at(-1)!; if (g.rows.length || g.cap) groups.push({ cap: o, rows: [], sepBefore: false }); else g.cap = o; continue; }
    groups.at(-1)!.rows.push(o);
  }
  let n = 0;
  const row = (o: Option) => (
    <button key={o.value} type="button" className="smc-option" tabIndex={-1} role="option" aria-selected={String(o.value === value) as "true" | "false"} data-value={o.value}
      title={o.hint ? `${o.label} · ${o.hint}` : o.label} onClick={() => pick(o.value ?? "")}>
      {o.icon === "" ? null : <Icon name={o.icon || "globe"} />}<span className="smc-option-label">{o.label}</span>
      {o.hint ? <span className="smc-option-hint">{o.hint}</span> : null}
      <Icon name="check" cls="smc-option-check" />
    </button>
  );
  return (
    <div ref={wrap} className={`smc-pick${wide ? " smc-pick-wide" : ""}`}>
      <button ref={btn} className="smc-select" type="button" data-ui-key={uiKey} aria-haspopup="listbox" aria-expanded={String(open) as "true" | "false"}
        aria-controls={open ? id : undefined} aria-label={aria} disabled={!!disabled} onClick={toggle}
        onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!open) toggle(); } }}>
        {label ? <span className="smc-select-label">{label}</span> : null}
        {cur.icon === "" ? null : <Icon name={cur.icon || "globe"} cls="smc-select-icon" />}{/* (icon "": none, Stage 10.2b web/ui/select.tsx) */}
        <span className="smc-select-value">{cur.label}</span>
        <Icon name="chevron-down" cls="smc-select-chev" />
      </button>
      {open ? (
        <div ref={pop} id={id} className="menu smc-listbox" role="listbox" aria-label={aria} onKeyDown={keys}>
          {groups.map((g, i) => (
            <GroupRows key={i} sepBefore={g.sepBefore} cap={g.cap} capId={g.cap ? `${id}-g${n++}` : ""}>{g.rows.map(row)}</GroupRows>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function GroupRows({ sepBefore, cap, capId, children }: { sepBefore: boolean; cap: Option | null; capId: string; children: ReactNode }) {
  return (
    <>
      {sepBefore ? <div className="menu-sep" aria-hidden="true" /> : null}
      {cap ? (
        <div className="smc-lb-group" role="group" aria-labelledby={capId}>
          <span className="smc-lb-caption" id={capId} role="presentation">{cap.caption}</span>
          {children}
        </div>
      ) : children}
    </>
  );
}
