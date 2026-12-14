// The worktree group's and sheet's base picker and the copy's preview (Stage 10.4a; design
// .wt/notes/10.3/design/01-choice-ui.md §3–4, D490). Part of the lazy worktree-setup chunk.
// - BasePick: up to SEARCH_AT branches to pick (local + remote-tracking, masked ones left out) the settings' select
//   part (PartSelect over a native select, groups as optgroups); past that a search list: the trigger button (#<id>,
//   aria-haspopup=listbox) opens, under it, a search box (role=combobox, #<id>-q) over the list (role=listbox,
//   #<id>-lb, groups by name): typing narrows it (the names that hold the text; a list the server cut asks it again,
//   GET …/branches?q=), ↑ ↓ move, Enter picks, Esc closes the list only (never the sheet), Tab or a press outside
//   closes it. Not web/ui's Listbox: it closes every overlay ("open:overlay") when it opens, the sheet with them.
//   (Stage 12.4k) Wider than a phone the box and list float: in the sheet's or the settings' modal frame (.confirm,
//   .settings: position fixed, no filter) rather than in the row, fixed under the trigger like the menus (web/ui/menu-keys.ts
//   placeUnder: above it when there is no room below, inside the window) — in the row the glass panel (overflow auto,
//   backdrop-filter: a fixed child's box too) cut it at its left and bottom edges once the base's row wrapped. A scroll
//   or a resize puts it under the trigger again. On a phone it stays in the flow (the sheet scrolls).
//   (Stage 10.8d; design 01 §3) a branch's row has a gray line under its name: the session that uses it ("In use in
//   session #12"), its last commit's time (relative, "3 days ago") and subject — what the server's list already says
//   (src/branches.ts projectBranches); the native select cannot draw it.
// - CopyPreview: the files a new worktree's copy would take now (GET …/worktree's copyPreview): how many and their
//   size, the names (a click opens them), the line that the base may still leave some out (the last filter is made
//   in the new worktree, src/worktrees.ts ignoredIn).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t, useT } from "../../core/i18n.ts";
import { PartSelect } from "../../ui/select.tsx";
import { Icon } from "../../ui/controls.tsx";
import { placeUnder } from "../../ui/menu-keys.ts";
import { formatBytes } from "../../lib/core-errors.ts";
import { fetchBranches, loadBranches, shortRef, type WtBranch, type WtBranches, type WtCopyPreview, type WtLook } from "./api.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import type { ApiError } from "../../core/globals.ts";

/** More branches to pick than this: the search list. */
export const SEARCH_AT = 9;
/** (Stage 12.4k) The phone's width (./worktree-setup.css's media query): the search list in the flow, not floating. */
const PHONE = "(max-width: 599px)";
const phone = () => typeof matchMedia === "function" && matchMedia(PHONE).matches;
/** (Stage 12.4k) The floating list `m` under its trigger `btn`: at least as wide as it (280 px or more, inside the window),
 *  its right edge on the trigger's unless that would pass the panel's left edge (then its left edge on the trigger's). */
function placePop(m: HTMLElement, btn: HTMLElement): void {
  const r = btn.getBoundingClientRect(), w = Math.min(Math.max(r.width, 280), innerWidth - 16);
  m.style.width = `${w}px`;
  const panel = btn.closest(".cf-panel, .st-panel")?.getBoundingClientRect();
  placeUnder(m, r, r.right - w >= (panel ? panel.left : 8) ? "right" : "left", w, m.offsetHeight);
}
type Opt = { value: string; label: string; b?: WtBranch };
const pickable = (l: WtBranch[] | undefined) => (l ?? []).filter((b) => !b.masked);
const refOpt = (b: WtBranch): Opt => ({ value: `ref:${b.ref}`, label: b.name, b });

const I18N = (): { relative?: (n: number, u: Intl.RelativeTimeFormatUnit) => string } | undefined => (globalThis as any).PiaynI18n;
/** (Stage 10.8d) How long ago `at` (ms) was, in the largest whole unit: "just now", "5 minutes ago", "3 days ago", "1 month ago"… */
export function agoText(at: number, now = Date.now()): string {
  const d = Math.max(0, now - at), m = 60_000, h = 60 * m, day = 24 * h;
  const rel = (n: number, u: Intl.RelativeTimeFormatUnit) => I18N()?.relative?.(-n, u) ?? `-${n} ${u}`;
  if (d < m) return t("time.justNow");
  if (d < h) return rel(Math.floor(d / m), "minute");
  if (d < day) return rel(Math.floor(d / h), "hour");
  if (d < 30 * day) return rel(Math.floor(d / day), "day");
  if (d < 365 * day) return rel(Math.floor(d / (30 * day)), "month");
  return rel(Math.floor(d / (365 * day)), "year");
}
/** (Stage 10.8d) A branch row's gray line: the session using it (a session's worktree; the project folder's own branch
 *  says nothing), when its last commit was, its subject; "" with none. */
export function branchHint(b: WtBranch | undefined, now = Date.now()): string {
  if (!b) return "";
  const e = b.elsewhere;
  const use = e?.where === "session" ? (e.sessionId ? t("worktree.base.inSession", { id: e.sessionId }) : t("worktree.base.inSessionAny")) : "";
  return [use, b.at ? agoText(b.at, now) : "", b.subject ?? ""].filter(Boolean).join(" · ");
}

/**
 * (Stage 11.1n, D572) The base's Fetch (#<id>-fetch): the server fetches the project's remotes, then `reload` reads the
 * branches again; disabled while it runs; a refusal in words under it (#<id>-fetch-err, role=alert).
 */
function FetchButton({ id, pid, disabled, reload }: { id: string; pid: string; disabled: boolean; reload: () => Promise<unknown> }): ReactNode {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setErr(""); }, [pid]);
  const go = async () => {
    setBusy(true); setErr("");
    try { await fetchBranches(pid); } catch (e) {
      const x = e as ApiError;
      if (live.current) setErr(tr("branch.fetchFailed", { error: requestErrorText(x.code, x.message, x.params) }));
    }
    try { await reload(); } catch {}
    if (live.current) setBusy(false);
  };
  return (
    <>
      <button id={`${id}-fetch`} type="button" className="btn btn-sm btn-outline wts-fetch-btn" disabled={disabled || busy} aria-busy={busy ? "true" : undefined} title={tr("branch.fetchHint")} onClick={() => void go()}>
        <Icon name={busy ? "loader" : "download"} cls={busy ? "spin" : undefined} /><span>{tr(busy ? "branch.fetching" : "branch.fetch")}</span>
      </button>
      {err ? <p id={`${id}-fetch-err`} className="wts-fetch-err" role="alert">{err}</p> : null}
    </>
  );
}

export function BasePick(p: {
  id: string; name: string; value: string; onPick: (v: string) => void; disabled: boolean; look: WtLook | null; br: WtBranches | null; pid: string; wt?: string;
  /** (Stage 11.1n) reads the branches again (after Fetch) */
  reload: () => Promise<unknown>;
}): ReactNode {
  return <span className="wts-base-box"><BaseSelect {...p} /><FetchButton id={p.id} pid={p.pid} disabled={p.disabled} reload={p.reload} /></span>;
}

function BaseSelect({ id, name, value, onPick, disabled, look, br, pid, wt }: {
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
  // (Stage 12.4k) where the floating list goes (its trigger's modal frame, else the body); null: in the flow
  const [host, setHost] = useState<Element | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; local: Opt[]; remote: Opt[] } | null>(null);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLInputElement>(null), pop = useRef<HTMLDivElement>(null);
  const want = q.trim().toLowerCase(), hit = (o: Opt) => !want || o.label.toLowerCase().includes(want);
  const from = found && found.q === want ? found : { local, remote };
  const groups: [string, Opt[]][] = [["", top.filter(hit)], [tr("settings.projects.wt.local"), from.local.filter(hit)], [tr("settings.projects.wt.remote"), from.remote.filter(hit)]];
  const shown = groups.flatMap(([, l]) => l);
  const close = (refocus: boolean) => { setOpen(false); setQ(""); if (refocus) btn.current?.focus(); };
  if (open && disabled) setOpen(false);
  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const outside = (e: PointerEvent) => { const n = e.target as Node; if (wrap.current && !wrap.current.contains(n) && !pop.current?.contains(n)) close(false); };
    addEventListener("pointerdown", outside, true);
    return () => removeEventListener("pointerdown", outside, true);
  }, [open]);
  // (Stage 12.4k) the floating list under its trigger: now, after each scroll outside it (the panel's), each resize (one
  // that makes the window a phone's closes it)
  useLayoutEffect(() => {
    if (!open || !host) return;
    const place = () => { if (pop.current && btn.current) placePop(pop.current, btn.current); };
    place();
    const scrolled = (e: Event) => { if (!pop.current?.contains(e.target as Node)) place(); };
    const resized = () => { if (phone()) close(false); else place(); };
    addEventListener("scroll", scrolled, true);
    addEventListener("resize", resized);
    return () => { removeEventListener("scroll", scrolled, true); removeEventListener("resize", resized); };
  }, [open, host]);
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
    setHost(phone() ? null : btn.current?.closest(".confirm, .settings") ?? document.body);
    setOpen(true);
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" || e.key === "Enter") {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Enter" && shown[active]) pick(shown[active]!.value); else close(true);
      return;
    }
    // (a floating list is not after the trigger in the page: the Tab goes on from the trigger)
    if (e.key === "Tab") { if (host) btn.current?.focus(); close(false); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (shown.length) setActive((a) => (e.key === "ArrowDown" ? Math.min(shown.length - 1, a + 1) : Math.max(0, a - 1)));
  };
  let n = 0;
  const now = Date.now();
  const row = (o: Opt) => {
    const i = n++;
    const hint = branchHint(o.b, now);
    return (
      <div key={o.value} id={`${id}-o${i}`} role="option" className={i === active ? "wts-opt is-active" : "wts-opt"} aria-selected={o.value === value}
        aria-label={hint ? `${o.label}, ${hint}` : undefined} onPointerDown={(e) => e.preventDefault()} onPointerEnter={() => setActive(i)} onClick={() => pick(o.value)}>
        <span className="wts-opt-name">{o.label}</span>{hint ? <span className="wts-opt-hint" aria-hidden="true">{hint}</span> : null}
      </div>
    );
  };
  const float = (n: ReactNode) => (host ? createPortal(n, host) : n);
  return (
    <div ref={wrap} className="wts-pick">
      <button ref={btn} id={id} type="button" className="input wts-pick-btn" data-wt={wt} aria-haspopup="listbox" aria-expanded={open} aria-label={`${name}: ${current}`}
        disabled={disabled} onClick={toggle} onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); toggle(); } }}>
        <span className="wts-pick-val">{current}</span><Icon name="chevron-down" cls="wts-pick-chev" />
      </button>
      {open ? float(
        <div ref={pop} className={host ? "wts-pop is-float" : "wts-pop"}>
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
      <ul className="wts-prev-list">{p.files.map((f) => <li key={f.path}><span className="wts-prev-path">{f.path}</span><span className="wts-prev-size">{formatBytes(f.size)}</span></li>)}</ul>
      {p.count > p.files.length ? <p className="wts-prev-rest">{tr("worktree.copy.rest", { count: p.count - p.files.length })}</p> : null}
      {p.more || p.over ? <p className="wts-prev-cut">{tr("worktree.copy.cut")}</p> : null}
      <p className="wts-prev-note">{tr("worktree.copy.note")}</p>
    </details>
  );
}
