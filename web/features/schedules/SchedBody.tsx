// The scheduled messages sheet's inside (Stage 5.0m, D268, after pi-pocket (MIT) 297bfa2a web/sheets/schedules.js,
// 38e83028, 2cca5517, 7546264c; React since Stage 8.2k — this file is its lazy chunk): quick add in words at the top
// ("in 30m check the build") and New; a card per schedule (when, the message, skipped, a Paused badge, a countdown,
// Pause / Resume). A card opens its editor in its place: the message (6 rows), When (Once / On days / Every, buttons
// with aria-pressed; Every may run only between two times), quick chips, the next times it goes out (lib
// schedPreview), Save, Cancel, Pause / Resume, Delete (asked again in the editor). (Stage 6.0p, D335) A repeat's
// editor has "Compact first", and its card says it. The draft is never rebuilt from a state push: an edit elsewhere
// (another revision) or the schedule gone says so and turns Save off. Its time (and this browser's zone) is sent only
// when it changed. Server strings go in as text only.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { legacy } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon, UiCheck } from "../../ui/controls.tsx";
import { browserZone, closeSchedules, errText, focus, lang, lib, postSchedule, sch, schEditEnd, serverNow, takeSchedules, type Draft, type Edit, type Sched } from "./store.ts";

const SCHED_MAX = 4100; // schedules.ts MAX_SCHEDULE_TEXT, plus the time in front (quick add)
type Lent = { notice?: (msg: () => string, kind?: string) => void; sessionName?: (id: string) => string };
const L = () => legacy() as Lent;
const setEdit = (p: Partial<Edit>) => { const e = sch.getState().edit; if (e) sch.setState({ edit: { ...e, ...p } }); };
const setDraft = (p: Partial<Draft>) => { const e = sch.getState().edit; if (e) sch.setState({ edit: { ...e, draft: { ...e.draft, ...p } } }); };
const say = (fn: (() => string) | null) => sch.setState({ msg: fn });

async function quickAdd(): Promise<void> {
  const s = sch.getState();
  if (!s.open) return;
  const v = s.quick.trim(), sid = s.sid;
  if (!v) { say(() => tr("err.bad_schedule")); return; }
  sch.setState({ adding: true });
  try { await postSchedule(sid, v); if (sch.getState().open && sch.getState().sid === sid) sch.setState({ quick: "", msg: null }); }
  catch (err) { if (sch.getState().open) say(() => errText(err)); }
  finally { sch.setState({ adding: false }); }
}
async function pause(id: string, paused: boolean): Promise<void> {
  const s = sch.getState();
  if (!s.open) return;
  const sid = s.sid;
  try {
    const r = (await api(`/api/sessions/${sid}/schedules/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ paused }) })) as { schedules?: unknown; schedule?: Sched };
    takeSchedules(sid, r.schedules);
    // (D268) a one-time message whose time passed while paused goes out at once
    const past = !paused && r.schedule && !r.schedule.every && r.schedule.next <= serverNow();
    L().notice?.(() => tr(paused ? "sched.pausedNote" : past ? "sched.resumedNow" : "sched.resumedNote"), "info");
  } catch (err) { if (sch.getState().open) say(() => errText(err)); }
}
const tr = (k: string, p?: Record<string, unknown>) => (globalThis as any).PiaynI18n.t(k, p);

/** Open the editor for schedule `id` ("" for a new one, at the top); another open editor ends. */
function edit(id: string): void {
  const s = sch.getState();
  if (!s.open || (s.edit && s.edit.busy)) return;
  const base = id ? s.items.find((x) => String(x.id) === id) : undefined;
  if (id && !base) return;
  const draft = lib().schedDraft(base, serverNow()) as Draft;
  focus.next = "#sch-list .sch-editing .sch-ed-text";
  sch.setState({ edit: { id, base: base ? { ...base } : null, draft, key0: base ? lib().schedTimeKey(draft) : "", busy: false, del: false, msg: null } });
}
/** The editor's schedule now, and whether it changed elsewhere (another revision) or went. */
function editNow(e: Edit, items: Sched[]): { cur: Sched | null; state: "" | "gone" | "changed" } {
  if (!e.id) return { cur: null, state: "" };
  const cur = items.find((s) => String(s.id) === e.id) || null;
  return { cur, state: !cur ? "gone" : (Number(cur.revision) || 0) !== (Number(e.base?.revision) || 0) ? "changed" : "" };
}
async function save(): Promise<void> {
  const s = sch.getState(), e = s.edit;
  if (!s.open || !e || e.busy) return;
  const sid = s.sid, d = e.draft, text = d.text.trim();
  const time = !e.id || lib().schedTimeKey(d) !== e.key0 ? lib().schedDraftTime(d) : null;
  if (time && time.error) { setEdit({ msg: () => tr(time.error) }); return; }
  const zone = browserZone();
  let body: Record<string, unknown>;
  // (Stage 6.0p, D335) compactBefore: a repeat's (the server keeps it for a repeat only)
  const compact = d.kind !== "once" && !!d.compact;
  if (!e.id) body = { text, ...time, ...(zone ? { zone } : {}), ...(compact ? { compactBefore: true } : {}) };
  else {
    body = { revision: Number(e.base!.revision) || 0 };
    // the text as the state shows it (display-masked) is sent only when it was changed
    if (text !== String(e.base!.text || "").trim()) body.text = text;
    if (time) Object.assign(body, time, zone ? { zone } : {});
    if (compact !== (e.base!.compactBefore === true)) body.compactBefore = compact;
    if (body.text === undefined && !time && body.compactBefore === undefined) { schEditEnd(e.id); return; }
  }
  setEdit({ busy: true, msg: null });
  try {
    const r = (e.id
      ? await api(`/api/sessions/${sid}/schedules/${encodeURIComponent(e.id)}`, { method: "PUT", body: JSON.stringify(body) })
      : await api(`/api/sessions/${sid}/schedules`, { method: "POST", body: JSON.stringify(body) })) as { schedules?: unknown; schedule?: Sched };
    if (sch.getState().edit && sch.getState().edit!.id === e.id) sch.setState({ edit: null });
    takeSchedules(sid, r.schedules);
    L().notice?.(() => tr(e.id ? "sched.saved" : "sched.created"), "info");
    if (sch.getState().open && sch.getState().sid === sid) focus.next = r.schedule ? `#sch-list [data-sch-edit="${CSS.escape(String(r.schedule.id))}"]` : "#sch-new";
    sch.setState({});
  } catch (err) {
    const now = sch.getState().edit;
    if (!sch.getState().open || !now || now.id !== e.id) return;
    setEdit({ busy: false, msg: () => errText(err) });
  }
}
/** Delete, asked again in the editor (the first press turns the button into "Delete it?"). */
async function del(): Promise<void> {
  const s = sch.getState(), e = s.edit;
  if (!s.open || !e || e.busy) return;
  if (!e.del) { setEdit({ del: true }); return; }
  const sid = s.sid;
  setEdit({ busy: true });
  try {
    const r = (await api(`/api/sessions/${sid}/schedules/${encodeURIComponent(e.id)}`, { method: "DELETE" })) as { schedules?: unknown };
    if (sch.getState().edit && sch.getState().edit!.id === e.id) sch.setState({ edit: null });
    takeSchedules(sid, r.schedules);
    L().notice?.(() => tr("sched.cancelled"), "info");
    focus.next = "#sch-new";
    sch.setState({});
  } catch (err) {
    const now = sch.getState().edit;
    if (!sch.getState().open || !now || now.id !== e.id) return;
    setEdit({ busy: false, del: false, msg: () => errText(err) });
  }
}

/** A countdown to `next` on the server's clock, each second. */
function Count({ next, cls, id, title }: { next: number; cls: string; id?: string; title?: string }) {
  useNow();
  return <span id={id} className={cls} data-next={String(next)} title={title}>{lib().schedCountdown(next - serverNow())}</span>;
}

/** One card: when (and how it repeats), skipped, Paused, the message; Pause / Resume beside it. */
function Card({ s }: { s: Sched }) {
  const t = useT();
  const w = lib().scheduleWhen(s, lang());
  // (D268, plan #11) a paused one-time message whose time passed goes out as soon as it is resumed: said beside Resume
  const late = !!s.paused && !s.every && Number(s.next) <= serverNow();
  const busy = useRef(false);
  const btn = useRef<HTMLButtonElement>(null);
  const onPause = async () => {
    if (busy.current) return;
    busy.current = true;
    if (btn.current) btn.current.disabled = true;
    try { await pause(String(s.id), !s.paused); } finally { busy.current = false; if (btn.current) btn.current.disabled = false; }
  };
  return (
    <li className="sch-card" data-id={String(s.id)} data-paused={s.paused ? "" : undefined}>
      <button className="sch-card-main" type="button" data-sch-edit={String(s.id)} aria-label={t("sched.editOne", { text: String(s.text || "").slice(0, 80) })} onClick={() => edit(String(s.id))}>
        <span className="sch-when-line">
          <span className="sch-when">{w.repeat ? t("sched.whenRepeat", { repeat: t(w.repeat.key, w.repeat.params), next: w.next }) : t("sched.whenOnce", { next: w.next })}</span>
          {s.paused ? <span className="sch-badge">{t("sched.paused")}</span> : <Count cls="sch-count" next={Number(s.next) || 0} title={t("sched.countTitle")} />}
        </span>
        {/* (Stage 4.9m, D257) a repeat that skipped turns while its last message waited: how many, and the last one */}
        {w.skipped ? <span className="sch-skipped" title={t("sched.skippedWhy")}>{t("sched.skipped", w.skipped)}</span> : null}
        {/* (Stage 6.0p, D335) a repeat that compacts before each sending */}
        {s.every && s.compactBefore ? <span className="sch-compacts" title={t("sched.ed.compactHint")}>{t("sched.compacts")}</span> : null}
        <span className="sch-text">{s.text}</span>
      </button>
      <div className="sch-card-acts">
        {late ? <span className="sch-late" id={`sch-late-${s.id}`}>{t("sched.resumeSendsNow")}</span> : null}
        <button ref={btn} className="btn btn-outline btn-sm sch-pause" type="button" data-sch-pause={String(s.id)} aria-describedby={late ? `sch-late-${s.id}` : undefined} onClick={() => void onPause()}>{t(s.paused ? "sched.resume" : "sched.pause")}</button>
      </div>
    </li>
  );
}

/** A toggle button (aria-pressed). */
function Toggle({ text, pressed, onClick, cls, uiKey }: { text: string; pressed: boolean; onClick: () => void; cls?: string; uiKey: string }) {
  return <button className={`seg-btn${cls ? ` ${cls}` : ""}`} type="button" aria-pressed={pressed ? "true" : "false"} data-ui-key={uiKey} onClick={onClick}>{text}</button>;
}
/** The day toggles (0 Sunday … 6 Saturday, in the UI language, Monday first). */
function Days({ k, picked, onChange }: { k: string; picked: number[]; onChange: (v: number[]) => void }) {
  const t = useT();
  const names = lib().dayNames(lang());
  return (
    <div className="seg sch-days" role="group" aria-label={t("sched.ed.dayList")}>
      {[1, 2, 3, 4, 5, 6, 0].map((d) => (
        <Toggle key={d} cls="sch-day" uiKey={`${k}:${d}`} text={names[d]} pressed={picked.includes(d)}
          onClick={() => { const set = new Set(picked); if (set.has(d)) set.delete(d); else set.add(d); onChange([...set].sort((a, c) => a - c)); }} />
      ))}
    </div>
  );
}
/** A field of the draft (date, time, number) in the app's input look (app.js uiInput). */
function Field({ k, type, label, value, onInput, min, max }: { k: string; type: string; label: string; value: string; onInput: (v: string) => void; min?: number; max?: number }) {
  return (
    <div className={`ui-input sch-field sch-field-${type}`}>
      <input className="ui-input-field" type={type} value={value} data-ui-key={k} autoComplete="off" spellCheck={false} autoCapitalize="off" aria-label={label}
        min={min !== undefined ? String(min) : undefined} max={max !== undefined ? String(max) : undefined} step={max !== undefined ? "1" : undefined}
        onChange={(e) => onInput(e.currentTarget.value)} />
    </div>
  );
}

function Editor({ e, items }: { e: Edit; items: Sched[] }) {
  const t = useT();
  const d = e.draft;
  const { cur, state } = editNow(e, items);
  const time = lib().schedDraftTime(d);
  // its own zone while its time is as it was (a clock time means that zone's clock), else this browser's (Save sends it)
  const zone = e.id && cur && cur.zone && lib().schedTimeKey(d) === e.key0 ? cur.zone : browserZone();
  const times: number[] = lib().schedPreview(time, serverNow(), zone, 3);
  const preview = time.error ? t(time.error) : times.length ? t("sched.ed.preview", { times: times.map((at) => lib().scheduleWhen({ next: at, zone }, lang()).next).join(" · ") }) : t("sched.ed.previewNone");
  const late = !!cur && !!cur.paused && !cur.every && Number(cur.next) <= serverNow();
  const warn = state === "gone" ? t("sched.ed.gone") : state === "changed" ? t("sched.ed.changed") : cur && cur.paused ? `${t("sched.ed.pausedNote")}${late ? ` ${t("sched.resumeSendsNow")}` : ""}` : "";
  const timeBad = !!time.error && (!e.id || lib().schedTimeKey(d) !== e.key0);
  let body: ReactNode;
  if (d.kind === "once") {
    body = (
      <>
        <div className="sch-ed-fields">
          <Field k="sch-date" type="date" label={t("sched.ed.date")} value={d.date} onInput={(v) => setDraft({ date: v })} />
          <Field k="sch-time" type="time" label={t("sched.ed.time")} value={d.time} onInput={(v) => setDraft({ time: v })} />
        </div>
        <div className="sch-chips">
          {["in30m", "in2h", "tomorrow9"].map((q) => (
            <button key={q} className="btn btn-outline btn-sm sch-chip" type="button" data-ui-key={`sch-q:${q}`} onClick={() => setDraft(lib().schedQuickParts(q, serverNow()))}>{t(`sched.ed.${q}`)}</button>
          ))}
        </div>
      </>
    );
  } else if (d.kind === "days") {
    body = (
      <>
        <Days k="sch-days" picked={d.days} onChange={(v) => setDraft({ days: v })} />
        <div className="sch-ed-fields"><Field k="sch-time" type="time" label={t("sched.ed.time")} value={d.time} onInput={(v) => setDraft({ time: v })} /></div>
      </>
    );
  } else {
    body = (
      <>
        <div className="sch-ed-fields">
          <span className="sch-ed-label">{t("sched.ed.every")}</span>
          <Field k="sch-amount" type="number" label={t("sched.ed.amount")} value={String(d.amount)} min={1} max={10000} onInput={(v) => setDraft({ amount: v === "" ? "" : Number(v) })} />
          <div className="seg sch-units" role="group" aria-label={t("sched.ed.unit")}>
            {["minutes", "hours", "days"].map((u) => <Toggle key={u} uiKey={`sch-unit:${u}`} text={t(`sched.ed.unit.${u}`)} pressed={d.unit === u} onClick={() => { if (d.unit !== u) setDraft({ unit: u }); }} />)}
          </div>
        </div>
        <UiCheck uiKey="sch-win" label={t("sched.ed.between")} hint={t("sched.ed.betweenHint")} checked={d.win} onChange={(on) => setDraft({ win: on })} />
        {d.win ? (
          <>
            <div className="sch-ed-fields">
              <Field k="sch-from" type="time" label={t("sched.ed.from")} value={d.from} onInput={(v) => setDraft({ from: v })} />
              <span className="sch-ed-dash">–</span>
              <Field k="sch-to" type="time" label={t("sched.ed.to")} value={d.to} onInput={(v) => setDraft({ to: v })} />
            </div>
            <Days k="sch-wdays" picked={d.wdays} onChange={(v) => setDraft({ wdays: v })} />
          </>
        ) : null}
      </>
    );
  }
  return (
    <li className="sch-card sch-editing">
      <textarea className="input sch-ed-text" rows={6} maxLength={lib().SCHED_TEXT_MAX} value={d.text} data-ui-key="sch-text" aria-label={t("sched.ed.text")} placeholder={t("sched.ed.textPlaceholder")} onChange={(ev) => setDraft({ text: ev.currentTarget.value })} />
      <div className="sch-ed-row">
        <span className="sch-ed-label">{t("sched.ed.when")}</span>
        <div className="seg sch-kind" role="group" aria-label={t("sched.ed.when")}>
          {(["once", "days", "every"] as const).map((k) => <Toggle key={k} uiKey={`sch-kind:${k}`} text={t(`sched.ed.kind.${k}`)} pressed={d.kind === k} onClick={() => { if (d.kind !== k) setDraft({ kind: k }); }} />)}
        </div>
      </div>
      <div className="sch-ed-time">{body}</div>
      {/* (Stage 6.0p, D335) a repeat only: a one-time message has no run before it to compact */}
      {d.kind !== "once" ? <UiCheck uiKey="sch-compact" label={t("sched.ed.compact")} hint={t("sched.ed.compactHint")} checked={d.compact} onChange={(on) => setDraft({ compact: on })} /> : null}
      <p className={`sch-ed-preview${time.error || !times.length ? " bad" : ""}`} aria-live="polite">{preview}</p>
      <p className="sch-ed-warn" role="status" hidden={!warn}>{warn}</p>
      <div className="sch-ed-acts">
        <button className="btn btn-primary btn-sm sch-save" type="button" data-ui-key="sch-save" disabled={e.busy || !!state || !d.text.trim() || timeBad} onClick={() => void save()}>{t("sched.ed.save")}</button>
        <button className="btn btn-outline btn-sm sch-cancel" type="button" data-ui-key="sch-cancel" disabled={e.busy} onClick={() => { if (!e.busy) schEditEnd(e.id); }}>{t("sched.ed.cancel")}</button>
        {e.id ? (
          <>
            <span className="sch-ed-gap" />
            <button className="btn btn-outline btn-sm sch-ed-pause" type="button" data-ui-key="sch-pause" disabled={e.busy || state === "gone"} onClick={() => void pause(e.id, !(cur && cur.paused))}>{t(cur && cur.paused ? "sched.resume" : "sched.pause")}</button>
            <button className={`btn btn-outline btn-sm sch-delete${e.del ? " sch-danger" : ""}`} type="button" data-ui-key="sch-delete" disabled={e.busy || state === "gone"} onClick={() => void del()}>{t(e.del ? "sched.ed.deleteSure" : "sched.ed.delete")}</button>
          </>
        ) : null}
      </div>
      <p className="sch-ed-msg" role="alert">{e.msg ? e.msg() : ""}</p>
    </li>
  );
}

/** The list: a card per schedule (soonest first, as the state has them); the open editor in its card's place. */
function List() {
  const t = useT();
  const items = useStore(sch, (s) => s.items);
  const e = useStore(sch, (s) => s.edit);
  const out: ReactNode[] = [];
  const editing = e ? <Editor key={`edit:${e.id}`} e={e} items={items} /> : null;
  if (e && (e.id === "" || !items.some((s) => String(s.id) === e.id))) out.push(editing);
  for (const s of items) out.push(e && e.id === String(s.id) ? editing : <Card key={String(s.id)} s={s} />);
  if (!out.length) out.push(<li key="empty" className="sch-empty">{t("sched.none")}</li>);
  return <ul id="sch-list" className="sch-list">{out}</ul>;
}

/** The sheet's inside: its head, quick add, New, its message line and the list. */
export default function SchedBody() {
  const t = useT();
  const s = useStore(sch, (x) => x);
  // the focus a step asked for, once it is drawn (the editor's message at its end; none: New)
  useLayoutEffect(() => {
    if (focus.next === null) return;
    const sel = focus.next;
    focus.next = null;
    const n = (document.querySelector(sel) ?? document.getElementById("sch-new")) as HTMLElement | null;
    if (!n) return;
    n.focus();
    if (n instanceof HTMLTextAreaElement) { n.setSelectionRange(n.value.length, n.value.length); n.closest("li")?.scrollIntoView?.({ block: "nearest" }); }
  });
  return (
    <>
      <div className="sch-head">
        <h2 id="sch-title" className="cf-title sch-title"><Icon name="clock" /><span className="sch-title-text">{t("sched.title", { title: L().sessionName?.(s.sid) ?? `#${s.sid}` })}</span></h2>
        <button id="sch-close" className="icon-btn sch-close" type="button" aria-label={t("sched.close")} title={t("sched.close")} onClick={() => closeSchedules(true)}><Icon name="x" /></button>
      </div>
      <p id="sch-lead" className="sch-lead">{t("sched.lead")}</p>
      <form id="sch-quick" className="sch-quick" onSubmit={(ev) => { ev.preventDefault(); void quickAdd(); }}>
        <input id="sch-quick-text" className="input sch-quick-input" autoComplete="off" spellCheck={false} maxLength={SCHED_MAX} placeholder={t("sched.placeholder")} aria-label={t("sched.label")}
          value={s.quick} onChange={(ev) => sch.setState({ quick: ev.currentTarget.value })} />
        <button id="sch-add" className="btn btn-primary btn-sm sch-add" type="submit" disabled={s.adding}>{t("sched.add")}</button>
      </form>
      <p id="sch-help" className="sch-help">{t("sched.help")}</p>
      <div className="sch-tools">
        <button id="sch-new" className="btn btn-outline btn-sm sch-new" type="button" onClick={() => edit("")}><Icon name="plus" /><span>{t("sched.new")}</span></button>
      </div>
      <p id="sch-msg" className="sch-msg" role="status">{s.msg ? s.msg() : ""}</p>
      <List />
    </>
  );
}
