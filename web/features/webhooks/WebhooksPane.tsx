// Settings > Webhooks (Stage 3.2g; adapted from pi-pocket (MIT) web/sheets/hooks.js, src/features/webhooks.ts; React
// since Stage 8.2d, a lazy chunk). Addresses other services post to; each post becomes a message to one session. The
// list (name, kind, session, posts, the address without a generic hook's secret; Edit, Rotate secret, Delete), the
// card made after a create or a rotate (#swh-made: the address and a GitHub hook's secret once, with Copy, until Done)
// and the create form (name, session grouped by project, kind, a GitHub hook's events, instructions). Edit turns a card
// into its form (Stage 3.4x); a GitHub hook's events filter (Stage 3.4y). The same ids, classes, data-wh-act and texts
// as app.d/webhooks.js had. Every string a server sends is text, never markup.
import { Fragment, useEffect, useLayoutEffect, type FormEvent, type KeyboardEvent } from "react";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { MsgLine } from "../../ui/controls.tsx";
import { PartSelect } from "../../ui/select.tsx";
import {
  cancelEdit, copy, currentSession, doneMade, editDraft, load, pickSession, remove, rotate, saveEdit, startEdit, submitAdd, wh,
  type Hook, type Session, type WhState,
} from "./model.ts";
import { want } from "./want.ts";
import { fullTime, projectLabel } from "../../lib/core-sessions.ts";
import { webhookAddress, webhookMeta, webhookRefused, webhookSessionName } from "../../lib/webhooks.ts";

type Btn = [act: string, key: string, cls: string, run: () => unknown];

function Buttons({ list, busy }: { list: Btn[]; busy: boolean }) {
  const t = useT();
  return (
    <div className="swh-actions">
      {list.map(([act, key, cls, run]) => (
        <button key={act} type="button" className={`btn btn-sm ${cls}`} data-wh-act={act} disabled={busy} onClick={() => { if (!busy) void run(); }}>{t(key)}</button>
      ))}
    </div>
  );
}

/** One <option> per session (named as the cards name it), grouped by project; `extra` first; none: "no sessions". */
function SessionOptions({ s, extra }: { s: WhState; extra: { id: string; label: string } | null }) {
  const t = useT();
  const opt = (x: Session) => <option key={x.id} value={x.id}>{webhookSessionName(x.title, x.id)}</option>;
  const known = new Set(s.projects.map((p) => p.id));
  const groups = s.projects.map((p) => [p, s.sessions.filter((x) => x.projectId === p.id)] as const).filter(([, mine]) => mine.length);
  const loose = s.sessions.filter((x) => !known.has(x.projectId));
  return (
    <>
      {extra ? <option value={extra.id}>{extra.label}</option> : null}
      {loose.map(opt)}
      {groups.map(([p, mine]) => <optgroup key={p.id} label={projectLabel(p)}>{mine.map(opt)}</optgroup>)}
      {!extra && !loose.length && !groups.length ? <option value="">{t("hook.noSessions")}</option> : null}
    </>
  );
}

const enterSubmits = (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
};
const ctrlEnterSubmits = (e: KeyboardEvent<HTMLTextAreaElement>) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
};

/** The card of the hook being edited: its form, from the draft (typing survives a render). */
function EditForm({ h, s }: { h: Hook; s: WhState }) {
  const t = useT();
  const d = s.draft!, data = s.data!;
  const listed = s.sessions.some((x) => x.id === h.session);
  const extra = h.sessionGone ? { id: "", label: t("hook.chooseSession") } : listed ? null : { id: h.session, label: webhookSessionName(h.sessionTitle, h.session) };
  // a chosen session no longer listed (deleted meanwhile): the hook's own one again, and the draft follows what the
  // select shows, so Save never sends a session other than the one on screen
  const session = pickSession(s.sessions, d.session, h.sessionGone ? "" : h.session, extra);
  d.session = session;
  const submit = (e: FormEvent) => { e.preventDefault(); if (!s.busy) void saveEdit(h); };
  return (
    <li className="card st-card swh-hook swh-editing" data-hook={h.id}>
      <form id="swh-edit" className="swh-edit" noValidate onSubmit={submit}>
        <h3 className="card-title">{t("hook.editTitle", { name: h.name })}</h3>
        <label className="field"><span className="field-label">{t("hook.name")}</span>
          <input id="swh-e-name" className="input" type="text" autoComplete="off" maxLength={data.limits.name} value={d.name} disabled={s.busy}
            onChange={(e) => editDraft({ name: e.currentTarget.value })} onKeyDown={enterSubmits} /></label>
        <label className="field"><span className="field-label">{t("hook.target")}</span>
          <PartSelect name={t("hook.target")}><select id="swh-e-session" className="input" value={session} disabled={s.busy} onChange={(e) => editDraft({ session: e.currentTarget.value })}>
            <SessionOptions s={s} extra={extra} />
          </select></PartSelect></label>
        {h.kind === "github" ? (
          <>
            <label className="field"><span className="field-label">{t("hook.events")}</span>
              <input id="swh-e-events" className="input" type="text" autoComplete="off" spellCheck={false} placeholder={t("hook.eventsPlaceholder")}
                aria-describedby="swh-e-events-hint" value={d.events} disabled={s.busy} onChange={(e) => editDraft({ events: e.currentTarget.value })} onKeyDown={enterSubmits} /></label>
            <p id="swh-e-events-hint" className="field-hint">{t("hook.eventsHint")}</p>
          </>
        ) : null}
        <label className="field"><span className="field-label">{t("hook.instructions")}</span>
          <textarea id="swh-e-instr" className="input swh-instr" rows={3} maxLength={data.limits.instructions} placeholder={t("hook.instructionsPlaceholder")}
            value={d.instructions} disabled={s.busy} onChange={(e) => editDraft({ instructions: e.currentTarget.value })} onKeyDown={ctrlEnterSubmits} /></label>
        <p className="field-hint">{t("hook.editHint")}</p>
        <Buttons busy={s.busy} list={[["save", "hook.save", "btn-primary", () => (document.getElementById("swh-edit") as HTMLFormElement | null)?.requestSubmit()], ["cancel", "hook.cancel", "btn-outline", cancelEdit]]} />
      </form>
    </li>
  );
}

/** One hook's card: its name, what it is, its address, its instructions, its buttons (the one being edited: its form). */
function Card({ h, s }: { h: Hook; s: WhState }) {
  if (s.draft && s.draft.id === h.id) return <EditForm h={h} s={s} />;
  return (
    <li className="card st-card swh-hook" data-hook={h.id}>
      <h3 className="card-title swh-name">{h.name}</h3>
      <p className="field-hint swh-meta">{webhookMeta(h, fullTime(h.lastAt))}</p>
      {h.refused ? <p className="field-hint swh-refused">{webhookRefused(h.refused, fullTime(h.refused.at))}</p> : null}
      <code className="swh-addr">{webhookAddress(location.origin, h)}</code>
      {h.instructions ? <p className="swh-instr-text">{h.instructions}</p> : null}
      <Buttons busy={s.busy} list={[
        ["edit", "hook.edit", "btn-outline", () => startEdit(h)],
        ["rotate", "hook.rotate", "btn-outline", () => rotate(h)],
        ["delete", "hook.delete", "btn-outline danger", () => remove(h)],
      ]} />
    </li>
  );
}

/** One copyable value: its label, the value in a read-only box, a Copy button. */
function CopyRow({ labelKey, value, act }: { labelKey: string; value: string; act: string }) {
  const t = useT();
  const id = `swh-copy-${act}`;
  return (
    <div className="field swh-copy">
      <label className="field-label" htmlFor={id}>{t(labelKey)}</label>
      <div className="swh-copy-row">
        <input id={id} className="input swh-value" readOnly value={value} spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn-sm btn-outline" data-wh-act={act} onClick={() => void copy(value)}>{t("hook.copy")}</button>
      </div>
    </div>
  );
}

function Made({ s }: { s: WhState }) {
  const t = useT();
  const m = s.made;
  return (
    <div id="swh-made" className="card st-card swh-made" hidden={!m}>
      {m ? (
        <>
          <h3 className="card-title">{t("hook.madeTitle")}</h3>
          <p className="field-hint">{t("hook.madeHint")}</p>
          <CopyRow labelKey="hook.url" value={m.url} act="copy-url" />
          {m.secret ? (<><CopyRow labelKey="hook.secret" value={m.secret} act="copy-secret" /><p className="field-hint">{t("hook.githubHint")}</p></>) : null}
          <Buttons busy={s.busy} list={[["done", "hook.done", "btn-primary", doneMade]]} />
        </>
      ) : null}
    </div>
  );
}

function AddForm({ s, session }: { s: WhState; session: string }) {
  const t = useT();
  const a = s.add, data = s.data;
  const full = !!data && data.hooks.length >= data.limits.hooks;
  const generic = a.kind !== "github";
  const setAdd = (p: Partial<WhState["add"]>) => wh.setState({ add: { ...wh.getState().add, ...p } });
  const submit = (e: FormEvent) => { e.preventDefault(); void submitAdd(session); };
  return (
    <form id="swh-add" className="card st-card swh-add" onSubmit={submit}>
      <h3 className="card-title">{t("hook.addTitle")}</h3>
      <label className="field"><span className="field-label">{t("hook.name")}</span>
        <input id="swh-name" className="input" type="text" maxLength={data ? data.limits.name : 60} autoComplete="off" placeholder={t("hook.namePlaceholder")}
          value={a.name} onChange={(e) => setAdd({ name: e.currentTarget.value })} /></label>
      <label className="field"><span className="field-label">{t("hook.target")}</span>
        <PartSelect name={t("hook.target")}><select id="swh-session" className="input" value={session} onChange={(e) => setAdd({ session: e.currentTarget.value })}>
          <SessionOptions s={s} extra={null} />
        </select></PartSelect></label>
      <label className="field"><span className="field-label">{t("hook.kind")}</span>
        <PartSelect name={t("hook.kind")}><select id="swh-kind" className="input" value={a.kind} onChange={(e) => setAdd({ kind: e.currentTarget.value === "generic" ? "generic" : "github" })}>
          <option value="github">{t("hook.kindGithub")}</option><option value="generic">{t("hook.kindGeneric")}</option>
        </select></PartSelect></label>
      <label id="swh-events-field" className="field" hidden={generic}><span className="field-label">{t("hook.events")}</span>
        <input id="swh-events" className="input" type="text" aria-describedby="swh-events-hint" autoComplete="off" autoCapitalize="off" spellCheck={false}
          placeholder={t("hook.eventsPlaceholder")} value={a.events} onChange={(e) => setAdd({ events: e.currentTarget.value })} /></label>
      <p id="swh-events-hint" className="field-hint" hidden={generic}>{t("hook.eventsHint")}</p>
      <label className="field"><span className="field-label">{t("hook.instructions")}</span>
        <textarea id="swh-instr" className="input swh-instr" rows={3} maxLength={data ? data.limits.instructions : 2000} placeholder={t("hook.instructionsPlaceholder")}
          value={a.instructions} onChange={(e) => setAdd({ instructions: e.currentTarget.value })} onKeyDown={ctrlEnterSubmits} /></label>
      <p className="field-hint">{t("hook.addHint")}</p>
      <p id="swh-full" className="field-hint" hidden={!full}>{full ? t("err.too_many_webhooks", { max: data!.limits.hooks }) : ""}</p>
      <div className="swh-actions"><button id="swh-add-ok" type="submit" className="btn btn-sm btn-primary" disabled={s.busy || !s.sessions.length || full}>{t("hook.add")}</button></div>
    </form>
  );
}

export default function WebhooksPane() {
  const t = useT();
  const s = useStore(wh, (x) => x);
  const w = useStore(want, (x) => x.want);
  const showing = usePaneShown("webhooks");
  useEffect(() => { if (showing) void load(); }, [showing]);
  const session = pickSession(s.sessions, s.add.session, currentSession(), null);
  // the focus a change asked for, once drawn
  useLayoutEffect(() => {
    if (!s.focus) return;
    const n = s.focus.map((q) => document.querySelector<HTMLElement>(q)).find((x) => x && !(x as HTMLButtonElement).disabled);
    wh.setState({ focus: null });
    n?.focus();
  });
  // what a link asked for, once the list is drawn: the card, or the form set to a session
  useLayoutEffect(() => {
    if (!w || !s.data) return;
    want.setState({ want: null });
    if ("hook" in w) {
      const card = document.querySelector<HTMLElement>(`#swh-list [data-hook=${JSON.stringify(w.hook)}]`);
      if (card) { card.scrollIntoView({ block: "nearest" }); card.querySelector<HTMLElement>("button:not([disabled])")?.focus({ preventScroll: true }); }
      return;
    }
    if (s.sessions.some((x) => x.id === w.session)) wh.setState({ add: { ...s.add, session: w.session } });
    const name = document.getElementById("swh-name");
    name?.scrollIntoView({ block: "nearest" });
    name?.focus({ preventScroll: true });
  }, [w, s.data]);
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.webhooks.lede")}</p>
      <p id="swh-off" className="pv-banner" hidden={!(s.data && !s.data.enabled)}>{t("hook.off")}</p>
      <Made s={s} />
      <ul id="swh-list" className="swh-list" aria-label={t("settings.webhooks")}>
        {!s.data ? <li className="field-hint">{t(s.loadFailed ? "hook.loadFailed" : "hook.loading")}</li>
          : !s.data.hooks.length ? <li className="field-hint swh-empty">{t("hook.none")}</li>
          : s.data.hooks.map((h) => <Fragment key={h.id}><Card h={h} s={s} /></Fragment>)}
      </ul>
      <AddForm s={s} session={session} />
      <MsgLine id="swh-msg" msg={s.msg ? { text: s.msg.fn(), kind: s.msg.kind } : null} />
    </div>
  );
}
