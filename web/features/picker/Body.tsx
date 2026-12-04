// The folder picker's panel (Stage 3.0j; React since Stage 8.5j; the lazy chunk): places (home, the whole computer,
// the projects, a feature's own group - slot "pickerPlaces": SSH's hosts, Stage 3.9f - and the recent folders), a
// breadcrumb path bar or a typed path, the shown folder's subfolders (a click selects, a double click, a tap or Enter
// opens, Space selects), a new folder, and the footer (the folder Open would use, why it cannot, Open).
// Keys (after pi-pocket (MIT) web/sheets/folder.js's list keys): Esc closes an open path / new-folder field first, then
// the dialog (consumed: it never reaches the drawer, settings or the Esc-Esc stop); Tab cycles inside; outside a text
// field "/" "~" or Ctrl+L type a path, Backspace or Alt+Up goes up, Ctrl+Enter opens, letters jump to the first
// subfolder whose name starts with what was typed within TYPE_AHEAD_MS (lib typeAhead: moves the focus, not the selection).
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { Slot } from "../../core/slots.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { hiddenShown, newFolderPath, pickerAt, pickerGo, pickerMkdir, pickerOpenTarget, pickerSelect, pickerTarget, pkRecent, setHiddenShown } from "./actions.ts";
import { closePicker, pk } from "./store.ts";
import { stepIndex } from "../../lib/core-models.ts";
import { displayPath, pathCrumbs } from "../../lib/core-pane-files.ts";
import { typeAhead } from "../../lib/core-pane-providers.ts";
import { projectColor, projectLabel } from "../../lib/core-sessions.ts";

type Proj = { id: string; path?: string; name?: string; color?: string; host?: { id: string; name: string } | null; available?: boolean; [k: string]: unknown };

export function ProjSq({ p, cls }: { p: Proj; cls?: string }) {
  return <span className={cls ? `proj-sq ${cls}` : "proj-sq"} data-color={projectColor(p)} aria-hidden="true" />;
}

/** A place: a folder on this machine, or (`host`: {id, name}) on an SSH host (Stage 3.9f). */
export function Place({ label, path, icon, project, host, title, children }: { label: string; path: string; icon?: string; project?: Proj; host?: { id: string; name: string } | null; title?: string; children?: ReactNode }) {
  const here = useStore(pk, (s) => !!s.listing && s.listing.path === path && (s.host || null) === (host ? host.id : null));
  return (
    <button type="button" className="pk-place" data-path={path} title={title ?? (host ? `${host.name}:${path}` : path)} aria-current={here ? "location" : undefined} onClick={() => pickerAt(host || null, path)}>
      {project ? <ProjSq p={project} /> : <Icon name={icon || "folder"} />}
      <span className="pk-place-name">{label}</span>
      {children}
    </button>
  );
}

/** A group of places under its title (none shown without places). */
export function Group({ title, children }: { title: string; children: ReactNode[] }) {
  if (!children.length) return null;
  return <div className="pk-places-g"><div className="pk-places-h">{title}</div>{children}</div>;
}

/** What a "pickerPlaces" part gets (props { args: [PickerPlaces] }): the place button and the group, as the picker draws them. */
export type PickerPlaces = { Place: typeof Place; Group: typeof Group };
const PLACES: PickerPlaces = { Place, Group };

function Places() {
  const t = useT();
  const home = useStore(pk, (s) => (!s.host && s.listing && s.listing.home) || s.home || "~");
  const projects = useStore(stores().list, (s) => s.projects) as Proj[];
  useStore(pk, (s) => s.listing); // (the recent list grows with each listing)
  const base = (x: string) => x.slice(x.lastIndexOf("/") + 1) || x;
  return (
    <nav id="pk-places" className="pk-places" aria-label={t("picker.places")}>
      <Group title={t("picker.places")}>{[<Place key="h" label={t("picker.home")} path={home} icon="home" />, <Place key="c" label={t("picker.computer")} path="/" icon="hard-drive" />]}</Group>
      <Group title={t("picker.projects")}>{projects.filter((p) => p.available !== false && p.path).map((p) => <Place key={p.id} label={projectLabel(p)} path={p.path!} project={p} host={p.host || null} />)}</Group>
      <Slot name="pickerPlaces" props={{ args: [PLACES] }} />
      {/* recent folders by name (the full path in the tooltip); home and / are places of their own */}
      <Group title={t("picker.recent")}>{pkRecent().filter((x) => x !== "/" && x !== home).map((x) => <Place key={x} label={base(x)} path={x} icon="clock" />)}</Group>
    </nav>
  );
}

const items = (list: HTMLElement | null) => [...(list?.querySelectorAll<HTMLElement>(".pk-item") ?? [])];

export default function Body() {
  const t = useT();
  const s = useStore(pk, (x) => x);
  const projects = useStore(stores().list, (x) => x.projects) as Proj[];
  const byId = (id?: string) => (id ? projects.find((p) => p.id === id) : undefined);
  const closeBtn = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), crumbs = useRef<HTMLElement>(null);
  const pathIn = useRef<HTMLInputElement>(null), newIn = useRef<HTMLInputElement>(null);
  const typeBtn = useRef<HTMLButtonElement>(null), mkdirBtn = useRef<HTMLButtonElement>(null), upBtn = useRef<HTMLButtonElement>(null), openBtn = useRef<HTMLButtonElement>(null);
  const [roving, setRoving] = useState<string | null>(null);
  const typed = useRef<unknown>(null), pointer = useRef("");
  const Lst = s.listing;
  const dirs = Lst && Array.isArray(Lst.dirs) ? Lst.dirs : [];

  // opened: the close button first, then home's listing (into the list)
  useLayoutEffect(() => { closeBtn.current?.focus(); void pickerGo(null, { focus: true }); }, [s.gen]);
  // a new listing: type-ahead and the roving stop start over; the last crumb in view
  useLayoutEffect(() => {
    typed.current = null;
    setRoving(null);
    crumbs.current?.lastElementChild?.scrollIntoView?.({ block: "nearest", inline: "end" });
  }, [Lst]);
  useLayoutEffect(() => {
    if (!s.focusList) return;
    const all = items(list.current);
    (all.find((b) => b.tabIndex === 0) || all[0] || upBtn.current)?.focus();
  }, [s.focusList]);
  useLayoutEffect(() => { if (s.focusPath) pathIn.current?.focus(); }, [s.focusPath]);
  // the typed path's field opened: the shown folder (or the typed "/" "~/") in it, the caret at its end
  useLayoutEffect(() => {
    const input = pathIn.current;
    if (!s.pathOpen || !input) return;
    const st = pk.getState();
    input.value = st.pathPrefill !== undefined ? st.pathPrefill : (st.listing?.path ?? "");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [s.pathOpen]);
  useLayoutEffect(() => { const n = newIn.current; if (s.newOpen && n) { n.value = ""; n.focus(); } }, [s.newOpen]);

  const stop = roving && dirs.some((d) => d.path === roving) ? roving : (s.sel && dirs.some((d) => d.path === s.sel!.path) ? s.sel.path : dirs[0]?.path ?? null);
  const moveTo = (n: HTMLElement | undefined) => { if (!n) return; setRoving(n.dataset.path!); n.focus(); n.scrollIntoView?.({ block: "nearest" }); };

  const togglePath = (open: boolean, prefill?: string) => pk.setState({ pathOpen: open, pathPrefill: prefill });
  const toggleNew = () => pk.setState({ newOpen: !pk.getState().newOpen });
  const up = () => { const x = pk.getState().listing; if (x && x.parent) void pickerGo(x.parent, { focus: true }); };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const a = document.activeElement as HTMLInputElement | null, inField = !!a && a.tagName === "INPUT" && a.type !== "checkbox";
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (a === pathIn.current) { pk.setState({ pathOpen: false }); typeBtn.current?.focus(); return; }
      if (a === newIn.current) { pk.setState({ newOpen: false }); mkdirBtn.current?.focus(); return; }
      void closePicker();
      return;
    }
    if (e.key === "Tab") {
      const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("button, input, [tabindex='0']")].filter((n) => !(n as HTMLButtonElement).disabled && n.tabIndex >= 0 && n.getClientRects().length);
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1]!.focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0]!.focus(); }
      return;
    }
    if (inField) return;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    if ((e.key === "l" || e.key === "L") && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); togglePath(true); }
    else if (e.key === "Backspace" && plain) { e.preventDefault(); upBtn.current?.click(); } // the parent folder
    else if ((e.key === "/" || e.key === "~") && plain) { e.preventDefault(); togglePath(true, e.key === "~" ? "~/" : "/"); }
    else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); openBtn.current?.click(); } // disabled: no-op
    else if (e.key === "ArrowUp" && e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); upBtn.current?.click(); }
    else if (e.key.length === 1 && e.key !== " " && plain) {
      const all = items(list.current);
      if (!all.length) return;
      e.preventDefault();
      const st = typeAhead(typed.current, e.key, Date.now(), all.map((b) => b.querySelector(".pk-item-name")!.textContent));
      typed.current = st;
      moveTo(all[st.index]);
    }
  };
  const listKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".pk-item");
    if (!b || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
    const all = items(list.current), i = all.indexOf(b);
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) { e.preventDefault(); moveTo(all[stepIndex(all.length, i, e.key)]); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); void pickerGo(b.dataset.path!, { focus: true }); }
    else if (e.key === " ") { e.preventDefault(); e.stopPropagation(); setRoving(b.dataset.path!); pickerSelect(b.dataset.path!); }
  };
  const listClick = (e: MouseEvent<HTMLDivElement>) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".pk-item");
    if (!b) return;
    const touch = ((e.nativeEvent as globalThis.PointerEvent).pointerType || pointer.current) === "touch" && e.detail > 0; // keyboard clicks (detail 0) never count
    pointer.current = "";
    if (touch) { void pickerGo(b.dataset.path!, { focus: true }); return; }
    setRoving(b.dataset.path!);
    pickerSelect(b.dataset.path!);
  };
  const pathSubmit = (e: FormEvent) => { e.preventDefault(); const v = pathIn.current?.value.trim(); if (v) void pickerGo(v, { typed: true }); };
  const newSubmit = (e: FormEvent) => { e.preventDefault(); const p = newFolderPath(newIn.current?.value.trim() ?? ""); if (p) void pickerMkdir(p); };

  // the footer: shown right-to-left so a long path is cut at its start, never at the folder's own name; LRMs keep the slashes in place
  const tg = pickerTarget(), proj = byId(tg?.projectId), on = s.host ? `${s.hostName}:` : ""; // (Stage 3.9f) "devbox:~/proj"
  const why = !tg ? "" : proj ? t("picker.isProject", { name: projectLabel(proj) }) : tg.writable === false ? t("picker.readOnly") : "";
  const cr: { label: string; path: string }[] = Lst ? pathCrumbs(Lst.path, Lst.home) : [];
  const parts: ReactNode[] = [];
  if (Lst && s.host) parts.push(<span key="h" className="pk-crumb-host">{`${s.hostName}:`}</span>); // (Stage 3.9f) the host's folders
  if (Lst && s.host && !cr.length) parts.push(<span key="p" className="pk-crumb">{Lst.path}</span>); // (a Windows host's path: no crumbs)
  cr.forEach((c, i) => {
    if (i > 0) parts.push(<span key={`s${i}`} className="pk-crumb-sep">/</span>);
    parts.push(<button key={`c${i}`} type="button" className="pk-crumb" title={c.path} aria-current={i === cr.length - 1 ? "location" : undefined} onClick={() => void pickerGo(c.path)}>{c.label}</button>);
  });

  return (
    <div className="pk-panel" role="dialog" aria-modal="true" aria-labelledby="pk-title" aria-describedby={s.first ? "pk-lead" : undefined} onKeyDown={onKey}>
      <header className="pk-head">
        <h2 id="pk-title" className="st-title">{t("picker.title")}</h2>
        <button ref={closeBtn} id="pk-close" className="icon-btn" type="button" aria-label={t("picker.cancel")} title={t("picker.cancel")} onClick={() => void closePicker()}><Icon name="x" /></button>
      </header>
      {/* shown when a new session needs a project and none can take one (askForProject) */}
      <p id="pk-lead" className="pk-lead" hidden={!s.first}>{s.first ? t(s.first === "noneUsable" ? "project.noneUsable" : "project.addFirst") : ""}</p>
      <div className="pk-body">
        <Places />
        <div className="pk-main">
          <div className="pk-bar">
            <button ref={upBtn} id="pk-up" className="icon-btn" type="button" aria-label={t("picker.up")} title={t("picker.up")} disabled={!Lst || !Lst.parent} onClick={up}><Icon name="corner-left-up" /></button>
            <nav ref={crumbs} id="pk-crumbs" className="pk-crumbs" aria-label={t("picker.path")}>{parts}</nav>
            <button ref={typeBtn} id="pk-type" className="icon-btn" type="button" aria-expanded={s.pathOpen} aria-controls="pk-path-form" aria-label={t("picker.typePath")} title={t("picker.typePath")} onClick={() => togglePath(!s.pathOpen)}><Icon name="pencil" /></button>
          </div>
          <form id="pk-path-form" className="pk-form" hidden={!s.pathOpen} onSubmit={pathSubmit}>
            <input ref={pathIn} id="pk-path" className="input" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" aria-label={t("picker.typePath")} placeholder={t("picker.typePath")} />
            <button type="submit" className="btn btn-outline">{t("picker.go")}</button>
          </form>
          <div className="pk-tools">
            <label className="pk-check"><input id="pk-hidden" type="checkbox" defaultChecked={hiddenShown()} onChange={(e) => setHiddenShown(e.currentTarget.checked)} /><span>{t("picker.hidden")}</span></label>
            <button ref={mkdirBtn} id="pk-mkdir" type="button" className="btn btn-sm btn-ghost" aria-expanded={s.newOpen} aria-controls="pk-new-form" onClick={toggleNew}><Icon name="folder-plus" /><span>{t("picker.newFolder")}</span></button>
          </div>
          <form id="pk-new-form" className="pk-form" hidden={!s.newOpen} onSubmit={newSubmit}>
            <input ref={newIn} id="pk-new" className="input" maxLength={255} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label={t("picker.folderName")} placeholder={t("picker.folderName")} />
            <button type="submit" className="btn btn-outline">{t("picker.create")}</button>
          </form>
          <div id="pk-msg" className={`pk-msg ${s.msg?.kind || ""}`.trim()} role="status" hidden={!s.msg}>
            {s.msg ? <span>{s.msg.fn()}</span> : null}
            {s.msg?.create ? ( // a typed path that does not exist: offer to create it
              <button type="button" className="btn btn-sm btn-outline pk-create" onClick={() => void pickerMkdir(s.msg!.create!)}><Icon name="folder-plus" /><span>{t("picker.createIt", { path: s.msg.create })}</span></button>
            ) : null}
          </div>
          <div ref={list} id="pk-list" className="pk-list" role="listbox" aria-label={t("picker.folders")} title={t("picker.hint")} aria-busy={s.loading ? "true" : undefined}
            onPointerDown={(e: PointerEvent<HTMLDivElement>) => { pointer.current = e.pointerType || ""; }} onClick={listClick}
            onDoubleClick={(e) => { const b = (e.target as HTMLElement).closest<HTMLElement>(".pk-item"); if (b) void pickerGo(b.dataset.path!, { focus: true }); }} onKeyDown={listKey}>
            {!Lst ? (s.loading ? <p className="pk-empty">{t("picker.loading")}</p> : null) : dirs.length ? dirs.map((d) => {
              const p = byId(d.projectId);
              // every listed folder can be opened (no deny list); a read-only one only says so in its tooltip
              return (
                <button key={d.path} type="button" className="pk-item" role="option" data-path={d.path} aria-selected={!!s.sel && s.sel.path === d.path} tabIndex={d.path === stop ? 0 : -1}
                  title={d.writable === false && !p ? `${d.path} · ${t("picker.readOnly")}` : d.path}>
                  {p ? <ProjSq p={p} cls="pk-item-sq" /> : <Icon name={d.link ? "link" : "folder"} />}
                  <span className="pk-item-name">{d.name}</span>
                  {p ? <span className="pk-item-tag">{projectLabel(p)}</span> : null}
                </button>
              );
            }) : <p className="pk-empty">{t("picker.empty")}</p>}
            {Lst && Lst.truncated ? <p className="pk-empty">{t("picker.truncated", { n: dirs.length })}</p> : null}
          </div>
        </div>
      </div>
      <footer className="pk-foot">
        <div className="pk-sel">
          <span className="proj-sq" id="pk-sel-sq" aria-hidden="true" hidden={!proj} data-color={proj ? projectColor(proj) : undefined} />
          <span id="pk-sel-path" className="pk-sel-path" title={tg ? `${on}${tg.path}` : ""}>{tg ? `\u200e${on}${displayPath(tg.path, Lst ? Lst.home : "")}\u200e` : ""}</span>
          <span id="pk-sel-why" className="pk-sel-why">{why}</span>
        </div>
        <div className="pk-actions">
          <button id="pk-cancel" type="button" className="btn btn-outline" onClick={() => void closePicker()}>{t("picker.cancel")}</button>
          <button ref={openBtn} id="pk-open" type="button" className="btn btn-primary" disabled={!tg || s.busy} onClick={() => void pickerOpenTarget()}>{t(s.mode === "add" ? "picker.add" : "picker.open")}</button>
        </div>
      </footer>
    </div>
  );
}
