// The worktree group's and sheet's base picker and the copy's preview (Stage 10.4a; design
// .wt/notes/10.3/design/01-choice-ui.md §3–4, D490). Part of the lazy worktree-setup chunk.
// - BasePick: up to SEARCH_AT branches to pick (local + remote-tracking, masked ones left out) the settings' select
//   part (PartSelect over a native select, groups as optgroups); past that a search list: the trigger button (#<id>,
//   aria-haspopup=listbox) opens, under it, a search box (role=combobox, #<id>-q) over the list (role=listbox,
//   #<id>-lb, groups by name): typing narrows it (the names that hold the text; a list the server cut asks it again,
//   GET …/branches?q=), ↑ ↓ move, Enter picks, Esc closes the list only (never the sheet), Tab or a press outside
//   closes it. Not web/ui's Listbox: it closes every overlay ("open:overlay") when it opens, the sheet with them.
// - CopyPreview: the files a new worktree's copy would take now (GET …/worktree's copyPreview): how many and their
//   size, the names (a click opens them), the line that the base may still leave some out (the last filter is made
//   in the new worktree, src/worktrees.ts ignoredIn).
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { PartSelect } from "../../ui/select.tsx";
import { Icon } from "../../ui/controls.tsx";
import { formatBytes } from "../../lib/core-errors.ts";
import { loadBranches, shortRef, type WtBranch, type WtBranches, type WtCopyPreview, type WtLook } from "./api.ts";

/** More branches to pick than this: the search list. */
export const SEARCH_AT = 9;
type Opt = { value: string; label: string };
const pickable = (l: WtBranch[] | undefined) => (l ?? []).filter((b) => !b.masked);
const refOpt = (b: { name: string; ref: string }): Opt => ({ value: `ref:${b.ref}`, label: b.name });

export function BasePick({ id, name, value, onPick, disabled, look, br, pid, wt }: {
  id: string; name: string; value: string; onPick: (v: string) => void; disabled: boolean; look: WtLook | null; br: WtBranches | null; pid: string; wt?: string;
}): ReactNode {
  const tr = useT();
  const head = look?.head?.branch || look?.head?.detached;
  const top: Opt[] = [{ value: "head", label: head ? tr("settings.projects.wt.baseHead", { branch: head }) : "HEAD" }];
  if (look?.defaultBranch || value === "default") top.push({ value: "default", label: tr("settings.projects.wt.baseDefault", { branch: look?.defaultBranch || "origin/HEAD" }) });
  const local = pickable(br?.local).map(refOpt), remote = pickable(br?.remote).map(refOpt);
  const all = [...top, ...local, ...remote];
  const unlisted = value.startsWith("ref:") && !all.some((o) => o.value === value) ? refOpt({ name: shortRef(value.slice(4)), ref: value.slice(4) }) : null;
  if (local.length + remote.length <= SEARCH_AT) {
    const opt = (o: Opt) => <option key={o.value} value={o.value}>{o.label}</option>;
    return (
      <PartSelect name={name}>
        <select id={id} className="input" data-wt={wt} value={value} disabled={disabled} onChange={(e) => onPick(e.currentTarget.value)}>
          {top.map(opt)}
          {local.length ? <optgroup label={tr("settings.projects.wt.local")}>{local.map(opt)}</optgroup> : null}
          {remote.length ? <optgroup label={tr("settings.projects.wt.remote")}>{remote.map(opt)}</optgroup> : null}
          {unlisted ? opt(unlisted) : null}
        </select>
      </PartSelect>
    );
  }
  return <SearchPick id={id} name={name} value={value} onPick={onPick} disabled={disabled} top={top} local={local} remote={remote} cut={!!br?.more} pid={pid} wt={wt}
    current={[...all, ...(unlisted ? [unlisted] : [])].find((o) => o.value === value)?.label ?? value} />;
}

function SearchPick({ id, name, value, onPick, disabled, top, local, remote, cut, pid, wt, current }: {
  id: string; name: string; value: string; onPick: (v: string) => void; disabled: boolean; top: Opt[]; local: Opt[]; remote: Opt[]; cut: boolean; pid: string; wt?: string; current: string;
}): ReactNode {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; local: Opt[]; remote: Opt[] } | null>(null);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLInputElement>(null);
  const want = q.trim().toLowerCase(), hit = (o: Opt) => !want || o.label.toLowerCase().includes(want);
  const from = found && found.q === want ? found : { local, remote };
  const groups: [string, Opt[]][] = [["", top.filter(hit)], [tr("settings.projects.wt.local"), from.local.filter(hit)], [tr("settings.projects.wt.remote"), from.remote.filter(hit)]];
  const shown = groups.flatMap(([, l]) => l);
  const close = (refocus: boolean) => { setOpen(false); setQ(""); if (refocus) btn.current?.focus(); };
  if (open && disabled) setOpen(false);
  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const outside = (e: PointerEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) close(false); };
    addEventListener("pointerdown", outside, true);
    return () => removeEventListener("pointerdown", outside, true);
  }, [open]);
  // (a list the server cut: the text asked of it too, a moment after the last key)
  useEffect(() => {
    if (!open || !cut || !want) return;
    let live = true;
    const t = setTimeout(() => {
      loadBranches(pid, want).then((b) => { if (live) setFound({ q: want, local: pickable(b.local).map(refOpt), remote: pickable(b.remote).map(refOpt) }); }, () => {});
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [open, cut, want, pid]);
  useEffect(() => { document.getElementById(`${id}-o${active}`)?.scrollIntoView?.({ block: "nearest" }); }, [active, open]);
  const pick = (v: string) => { close(true); if (v !== value) onPick(v); };
  const toggle = () => {
    if (open) { close(true); return; }
    setActive(Math.max(0, shown.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" || e.key === "Enter") {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Enter" && shown[active]) pick(shown[active]!.value); else close(true);
      return;
    }
    if (e.key === "Tab") { close(false); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (shown.length) setActive((a) => (e.key === "ArrowDown" ? Math.min(shown.length - 1, a + 1) : Math.max(0, a - 1)));
  };
  let n = 0;
  const row = (o: Opt) => {
    const i = n++;
    return (
      <div key={o.value} id={`${id}-o${i}`} role="option" className={i === active ? "wts-opt is-active" : "wts-opt"} aria-selected={o.value === value}
        onPointerDown={(e) => e.preventDefault()} onPointerEnter={() => setActive(i)} onClick={() => pick(o.value)}>{o.label}</div>
    );
  };
  return (
    <div ref={wrap} className="wts-pick">
      <button ref={btn} id={id} type="button" className="input wts-pick-btn" data-wt={wt} aria-haspopup="listbox" aria-expanded={open} aria-label={`${name}: ${current}`}
        disabled={disabled} onClick={toggle} onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); toggle(); } }}>
        <span className="wts-pick-val">{current}</span><Icon name="chevron-down" cls="wts-pick-chev" />
      </button>
      {open ? (
        <div className="wts-pop">
          <input ref={box} id={`${id}-q`} className="input wts-pick-q" role="combobox" aria-expanded="true" aria-controls={`${id}-lb`} aria-autocomplete="list"
            aria-activedescendant={shown.length ? `${id}-o${Math.min(active, shown.length - 1)}` : undefined} aria-label={tr("worktree.base.search")}
            placeholder={tr("worktree.base.search")} value={q} spellCheck={false} autoComplete="off" onKeyDown={keys}
            onChange={(e) => { setQ(e.currentTarget.value); setActive(0); }} />
          <div id={`${id}-lb`} role="listbox" className="wts-lb" aria-label={name}>
            {groups.map(([cap, l], g) => (!l.length ? null : cap ? (
              <div key={g} role="group" aria-label={cap}><div className="wts-lb-cap" aria-hidden="true">{cap}</div>{l.map(row)}</div>
            ) : <div key={g} role="group">{l.map(row)}</div>))}
            {shown.length ? null : <p className="wts-none" role="presentation">{tr("worktree.base.none")}</p>}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function CopyPreview({ p }: { p: WtCopyPreview | null | undefined }): ReactNode {
  const tr = useT();
  if (!p) return null;
  if (!p.count) return <p className="wts-prev wts-why">{tr("worktree.copy.none")}</p>;
  const size = formatBytes(p.bytes);
  return (
    <details className="wts-prev">
      <summary><Icon name="chevron" cls="wts-prev-chev" />{tr(p.more ? "worktree.copy.previewMore" : "worktree.copy.preview", { count: p.count, size })}</summary>
      <ul className="wts-prev-list">{p.files.map((f) => <li key={f.path}>{`${f.path} · ${formatBytes(f.size)}`}</li>)}</ul>
      {p.count > p.files.length ? <p className="wts-prev-rest">{tr("worktree.copy.rest", { count: p.count - p.files.length })}</p> : null}
      {p.more || p.over ? <p className="wts-prev-cut">{tr("worktree.copy.cut")}</p> : null}
      <p className="wts-prev-note">{tr("worktree.copy.note")}</p>
    </details>
  );
}
