// Settings > Memory (Stage 3.1b, 3.2f; adapted from pi-pocket (MIT) web/sheets/memory.js; React since Stage 8.2e, a
// lazy chunk drawn into index.html's #st-memory). The project chooser (every project, with how many proposals wait),
// the switch-off banner, the proposals and the approved notes (a change the agent proposed to a note in force: the note
// as it is, then the new text or "forget"), and the form for the owner's own note. Editing a note: Ctrl+Enter saves,
// Esc cancels (not settings). The same ids, classes, data-note / data-mem-act and texts as app.d/memory.js had.
import { useEffect, useLayoutEffect, type FormEvent, type KeyboardEvent } from "react";
import { i18nApi } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { MsgLine } from "../../ui/controls.tsx";
import { PartSelect } from "../../ui/select.tsx";
import { memUi } from "./calls.ts";
import { act, add, cancelEdit, load, mem, pickProject, projects, saveEdit, startEdit, type MemTab, type Note } from "./tab.ts";
import { projectLabel } from "../../lib/core-sessions.ts";
import { memoryNoteMeta, memoryProjectText } from "../../lib/memory.ts";

type Btn = [act: string, key: string, cls: string, run: () => unknown];
function Buttons({ list, busy }: { list: Btn[]; busy: boolean }) {
  const t = useT();
  return (
    <div className="sme-actions">
      {list.map(([a, key, cls, run]) => (
        <button key={a} type="button" className={`btn btn-sm ${cls}`} data-mem-act={a} disabled={busy} onClick={() => { if (!busy) void run(); }}>{t(key)}</button>
      ))}
    </div>
  );
}

const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

/** One note's card: its text (or the editor), who wrote it and when, its buttons. */
function Card({ n, s }: { n: Note; s: MemTab }) {
  const t = useT();
  if (s.editId === n.id) {
    const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (composing(e)) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelEdit(n); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void saveEdit(n); }
    };
    return (
      <li className={`card st-card sme-note sme-${n.status}`} data-note={String(n.id)}>
        <textarea id={`sme-edit-${n.id}`} className="input sme-text-input" rows={3} maxLength={s.data!.limits.text} value={s.editText}
          aria-label={t("mem.editLabel")} onChange={(e) => mem.setState({ editText: e.currentTarget.value })} onKeyDown={keys} />
        <Buttons busy={s.busy} list={[["save", "mem.save", "btn-primary", () => saveEdit(n)], ["cancel", "mem.cancel", "btn-outline", () => cancelEdit(n)]]} />
      </li>
    );
  }
  if (n.change) {
    // a change the agent proposed to a note in force (Stage 3.2f): it waits, so not one of the approved cards
    return (
      <li className="card st-card sme-note sme-pending sme-change" data-note={`${n.id}-change`}>
        <p className="sme-change-head">{t(n.change.forget ? "mem.change.remove" : "mem.change.update", { id: n.id })}</p>
        {n.change.forget ? <p className="sme-text sme-old">{n.text}</p> : <del className="sme-text sme-old">{n.text}</del>}
        {!n.change.forget ? <p className="sme-text">{n.change.text}</p> : null}
        <Buttons busy={s.busy} list={[["approve", "mem.approve", "btn-primary", () => act(n, "approve")], ["reject", "mem.reject", "btn-outline", () => act(n, "discard")]]} />
      </li>
    );
  }
  const when = i18nApi()?.dateTime?.(new Date(n.updatedAt || n.createdAt || 0), { dateStyle: "medium" }) ?? "";
  return (
    <li className={`card st-card sme-note sme-${n.status}`} data-note={String(n.id)}>
      <p className="sme-text">{n.text}</p>
      <p className="field-hint sme-meta">{memoryNoteMeta(n, when)}</p>
      <Buttons busy={s.busy} list={n.status === "pending"
        ? [["approve", "mem.approve", "btn-primary", () => act(n, "approve")], ["edit", "mem.edit", "btn-outline", () => startEdit(n)], ["reject", "mem.reject", "btn-outline", () => act(n, "reject")]]
        : [["edit", "mem.edit", "btn-outline", () => startEdit(n)], ["delete", "mem.delete", "btn-outline danger", () => act(n, "delete")]]} />
    </li>
  );
}

function Section({ titleKey, notes, emptyKey, params, s }: { titleKey: string; notes: Note[]; emptyKey: string; params: Record<string, unknown>; s: MemTab }) {
  const t = useT();
  const id = `sme-h-${titleKey.replace(/\W/g, "-")}`;
  return (
    <section className="sme-group">
      <h3 id={id} className="card-title">{t(titleKey, params)}</h3>
      <ul className="sme-notes" aria-labelledby={id}>
        {notes.length ? notes.map((n) => <Card key={`${n.id}${n.change ? "-change" : ""}`} n={n} s={s} />) : <li className="field-hint sme-empty">{t(emptyKey)}</li>}
      </ul>
    </section>
  );
}

export default function MemoryPane() {
  const t = useT();
  const s = useStore(mem, (x) => x);
  const changes = useStore(memUi, (x) => x.changes);
  const shown = usePaneShown("memory");
  useEffect(() => { if (shown) void load(); }, [shown]);
  // the tab shows this project and a change came (the state's memory signature): it loads again (not while editing)
  useEffect(() => {
    const m = mem.getState(), ui = memUi.getState();
    if (shown && changes && !m.busy && !m.editId && m.pid && ui.sigPid === m.pid) void load();
  }, [changes]);
  useLayoutEffect(() => {
    if (!s.focus) return;
    const n = s.focus.map((q) => document.querySelector<HTMLElement>(q)).find((x) => x && !(x as HTMLButtonElement).disabled);
    const caret = s.caretEnd;
    mem.setState({ focus: null, caretEnd: false });
    n?.focus();
    if (caret && n instanceof HTMLTextAreaElement) n.setSelectionRange(n.value.length, n.value.length);
  });
  const ps = projects();
  const name = (p: { id: string }) => projectLabel(p);
  const here = !!s.data && s.data.projectId === s.pid;
  const submit = (e: FormEvent) => { e.preventDefault(); void add(); };
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.memory.lede")}</p>
      <label className="field"><span className="field-label">{t("mem.project")}</span>
        <PartSelect name={t("mem.project")}><select id="sme-project" className="input" value={s.pid} disabled={s.busy || !ps.length} onChange={(e) => pickProject(e.currentTarget.value)}>
          {ps.map((p) => <option key={p.id} value={p.id}>{memoryProjectText(name(p), s.counts[p.id]?.pending || 0)}</option>)}
        </select></PartSelect></label>
      <p id="sme-off" className="pv-banner" hidden={!(s.data && !s.data.enabled)}>{t("mem.off")}</p>
      <div id="sme-list" className="sme-list">
        {!ps.length ? <p className="field-hint">{t("mem.noProjects")}</p>
          : !here ? <p className="field-hint">{t(s.loadFailed ? "mem.loadFailed" : "mem.loading")}</p>
          : (
            <>
              <Section titleKey="mem.pending" notes={s.data!.pending} emptyKey="mem.pendingNone" params={{ count: s.data!.pending.length }} s={s} />
              <Section titleKey="mem.approved" notes={s.data!.approved} emptyKey="mem.approvedNone" params={{ count: s.data!.approved.length, max: s.data!.limits.approved }} s={s} />
            </>
          )}
      </div>
      <form id="sme-add" className="card st-card sme-add" hidden={!here} onSubmit={submit}>
        <label className="field"><span className="field-label">{t("mem.addLabel")}</span>
          <textarea id="sme-add-text" className="input sme-text-input" rows={2} maxLength={s.data ? s.data.limits.text : 300} placeholder={t("mem.addPlaceholder")}
            value={s.addText} onChange={(e) => mem.setState({ addText: e.currentTarget.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} /></label>
        <p className="field-hint">{t("mem.addHint")}</p>
        <div className="sme-actions"><button id="sme-add-ok" type="submit" className="btn btn-sm btn-primary" disabled={s.busy}>{t("mem.add")}</button></div>
      </form>
      <MsgLine id="sme-msg" msg={s.msg ? { text: s.msg.fn(), kind: s.msg.kind } : null} />
    </div>
  );
}
