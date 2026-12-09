// Settings > SSH (Stage 3.9f, D166; the wiki's SSH remote projects design §9; React since Stage 8.2f, a lazy chunk drawn
// into index.html's #st-ssh). One card per host: its name, destination, OS, its state (sshStateLine), the red "no
// sandbox" line and its buttons; the add card (#ssh-add: a destination with ~/.ssh/config's aliases as suggestions, a
// name, the advanced fields) and a card's edit form. The same ids, classes, data-ui-key / data-ssh-id / data-tone and
// texts as app.d/ssh.js had. A control a change disabled gets the focus back once it is enabled (app.js keepFocus's job).
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { openExtension } from "../extensions/shared.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput, UiSeg } from "../../ui/controls.tsx";
import { addClose, addOpen, addSubmit, approve, cancelEdit, checkKeychain, hostKey, installKey, lockKeychain, remove, saveEdit, startEdit, test, unlockKeychain, verb } from "./edits.ts";
import { keychainHost, keychainLine, osChangedText, osName } from "./keychain.ts";
import { fullTime } from "../../lib/core-sessions.ts";
import { answerHost, bump, dis, errText, loadSsh, S, sshUi, waiting, type AddDraft, type EditDraft, type FieldErr, type Host } from "./model.ts";
import { sshDestText, sshPlatformText, sshStateLine, sshVisible } from "../../lib/ssh.ts";

function Btn({ k, text, cls, run, disabled, icon }: { k: string; text: string; cls: string; run: () => unknown; disabled?: boolean; icon?: string }) {
  return (
    <button type="button" className={`btn btn-sm ${cls}`} data-ui-key={k} disabled={!!disabled} onClick={(e) => { if (!e.currentTarget.disabled) void run(); }}>
      {icon ? <Icon name={icon} /> : null}<span>{text}</span>
    </button>
  );
}
/** A labelled field: the label, the control, a hint or the field's error (role=alert). */
function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="field ssh-field">
      <span className="field-label">{label}</span>{children}
      {error ? <p className="field-hint ssh-hint-error" role="alert">{error}</p> : hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}
const errFor = (err: FieldErr | null) => (f: string) => (err && err.field === f ? errText(err.error, err.params) : "");

/** The runtime, channels and idle minutes fields, and (`windows`) the shell choice: the add card's and the edit form's. */
function Advanced({ d, k, disabled, windows }: { d: AddDraft | EditDraft; k: string; disabled: boolean; windows: boolean }) {
  const t = useT();
  const e = errFor(d.err);
  const set = (f: "runtime" | "channels" | "idle") => (v: string) => { d[f] = v; bump(); };
  return (
    <div className="ssh-grid">
      <Field label={t("ssh.f.runtime")} hint={t("ssh.f.runtimeHint")} error={e("runtime")}>
        <UiInput uiKey={`${k}-runtime`} value={d.runtime} onInput={set("runtime")} placeholder={t("ssh.f.runtimePh")} mono label={t("ssh.f.runtime")} invalid={!!e("runtime")} disabled={disabled} />
      </Field>
      <Field label={t("ssh.f.channels")} hint={t("ssh.f.channelsHint")} error={e("channels")}>
        <UiInput uiKey={`${k}-channels`} value={d.channels} onInput={set("channels")} placeholder="8" type="number" min={1} max={64} label={t("ssh.f.channels")} invalid={!!e("channels")} disabled={disabled} />
      </Field>
      <Field label={t("ssh.f.idle")} hint={t("ssh.f.idleHint")} error={e("idle")}>
        <UiInput uiKey={`${k}-idle`} value={d.idle} onInput={set("idle")} placeholder="10" type="number" min={1} max={480} label={t("ssh.f.idle")} invalid={!!e("idle")} disabled={disabled} />
      </Field>
      {windows ? (
        <Field label={t("ssh.f.shell")} hint={t("ssh.f.shellHint")} error={e("shell")}>
          <UiSeg uiKey={`${k}-shell`} label={t("ssh.f.shell")} choices={[["auto", t("ssh.shell.auto")], ["bash", "bash"], ["pwsh", "pwsh"], ["powershell", "powershell"]]}
            value={d.shell || "auto"} onPick={(v) => { d.shell = v; bump(); }} disabled={disabled} />
        </Field>
      ) : null}
    </div>
  );
}

/** The aliases that start with what is typed (at most 8), as buttons that fill the box. */
function Aliases({ d }: { d: AddDraft }) {
  const t = useT();
  const typed = d.dest.trim().toLowerCase();
  const list = (S.aliases || []).filter((a) => a.toLowerCase().startsWith(typed) && a.toLowerCase() !== typed).slice(0, 8);
  return (
    <div id="ssh-aliases" className="ssh-aliases" hidden={!list.length} aria-label={list.length ? t("ssh.aliases") : undefined}>
      {list.map((a) => (
        <button key={a} type="button" className="chip ssh-alias" disabled={S.busy} onClick={() => { d.dest = a; d.err = null; S.focus = ['#st-ssh [data-ui-key="add-dest"]']; bump(); }}>{a}</button>
      ))}
    </div>
  );
}

function AddCard() {
  const t = useT();
  const d = S.add;
  if (!d) return <section id="ssh-add" className="card st-card ssh-add" hidden />;
  const e = errFor(d.err);
  return (
    <section id="ssh-add" className="card st-card ssh-add">
      <h4 className="card-title">{t("ssh.addTitle")}</h4>
      <Field label={t("ssh.f.dest")} hint={t("ssh.f.destHint")} error={e("dest")}>
        <UiInput uiKey="add-dest" value={d.dest} onInput={(v) => { d.dest = v; d.err = null; bump(); }} placeholder={t("ssh.f.destPh")} mono lead="remote" label={t("ssh.f.dest")} invalid={!!e("dest")} disabled={S.busy} />
      </Field>
      <Aliases d={d} />
      <Field label={t("ssh.f.name")} hint={t("ssh.f.nameHint")} error={e("name")}>
        <UiInput uiKey="add-name" value={d.name} onInput={(v) => { d.name = v; bump(); }} placeholder={t("ssh.f.namePh")} label={t("ssh.f.name")} invalid={!!e("name")} disabled={S.busy} />
      </Field>
      <button type="button" className="btn btn-sm btn-ghost ssh-adv" data-ui-key="add-adv" disabled={S.busy} aria-expanded={String(!!d.adv) as "true" | "false"} onClick={() => { d.adv = !d.adv; bump(); }}>
        <Icon name={d.adv ? "chevron-down" : "chevron"} /><span>{t("ssh.advanced")}</span>
      </button>
      {d.adv ? <Advanced d={d} k="add" disabled={S.busy} windows /> : null}
      <div className="ssh-actions">
        <Btn k="add-cancel" text={t("ssh.cancel")} cls="btn-outline" run={addClose} disabled={S.busy} />
        <Btn k="add-check" text={t("ssh.check")} cls="btn-primary" run={addSubmit} disabled={S.busy} icon="shield-check" />
      </div>
    </section>
  );
}

function EditForm({ h }: { h: Host }) {
  const t = useT();
  const d = S.edit!, e = errFor(d.err), off = dis(h);
  return (
    <section className="card st-card ssh-card ssh-editing" data-ssh-id={h.id} aria-labelledby={`ssh-h-${h.id}`}>
      <h4 id={`ssh-h-${h.id}`} className="card-title ssh-name">{t("ssh.editTitle", { name: h.name })}</h4>
      <code className="pill ssh-dest">{sshVisible(sshDestText(h))}</code>
      <Field label={t("ssh.f.name")} hint={t("ssh.f.destFixed")} error={e("name")}>
        <UiInput uiKey={`edit-name:${h.id}`} value={d.name} onInput={(v) => { d.name = v; bump(); }} label={t("ssh.f.name")} invalid={!!e("name")} disabled={off} />
      </Field>
      <Advanced d={d} k={`edit:${h.id}`} disabled={off} windows={!!(h.platform && h.platform.os === "windows")} />
      {keychainHost(h) ? (
        <div className="field ssh-field ssh-kc-ask">
          <UiCheck uiKey={`edit-kc:${h.id}`} label={t("ssh.kc.ask")} hint={t("ssh.kc.askHint")} checked={d.kcAsk !== false} onChange={(on) => { d.kcAsk = on; bump(); }} disabled={off} />
          {/* (Stage 10.6v, D529) the owner's trust in the account: given in the keychain dialog, turned off here only */}
          <UiCheck uiKey={`edit-trust:${h.id}`} label={t("ssh.kc.trust")} hint={h.keychainTrustedAt ? t("ssh.kc.trustOnHint", { date: fullTime(h.keychainTrustedAt) }) : t("ssh.kc.trustOffHint")}
            checked={!!d.kcTrust} onChange={(on) => { d.kcTrust = on; bump(); }} disabled={off || !h.keychainTrustedAt} />
        </div>
      ) : null}
      {osChangedText(h) ? (
        <div className="field ssh-field ssh-kc-ask">
          <UiCheck uiKey={`edit-os:${h.id}`} label={t("ssh.kc.osAccept", { now: osName(h.platform!.os) })} hint={t("ssh.kc.osAcceptHint")} checked={!!d.acceptOs} onChange={(on) => { d.acceptOs = on; bump(); }} disabled={off} />
        </div>
      ) : null}
      <div className="ssh-actions">
        <Btn k={`edit-cancel:${h.id}`} text={t("ssh.cancel")} cls="btn-outline" run={cancelEdit} disabled={off} />
        <Btn k={`edit-save:${h.id}`} text={t("ssh.save")} cls="btn-primary" run={() => saveEdit(h)} disabled={off} />
      </div>
    </section>
  );
}

function Card({ h }: { h: Host }) {
  const t = useT();
  if (S.edit && S.edit.id === h.id) return <EditForm h={h} />;
  const st = sshStateLine(h, !!S.data!.enabled, waiting(h.id).length > 0);
  const os = sshPlatformText(h);
  const off = dis(h);
  const primary = (a: string) => (a === st.actions[0] && st.state !== "ready" ? "btn-primary" : "btn-outline");
  // (Stage 10.6s, D527) a connected macOS host's login keychain: its line under the state, and its one button;
  // (Stage 10.6v, F1) a host first seen as another OS that says it is another now: a note (confirmed in [Edit])
  const kc = S.data!.enabled ? keychainLine(h) : null;
  const osNote = osChangedText(h);
  const acts: ReactNode[] = (st.actions as string[]).map((a) => {
    const k = `${a}:${h.id}`;
    if (a === "connect") return <Btn key={a} k={k} text={t("ssh.connect")} cls={primary(a)} run={() => test(h)} disabled={off} icon="log-in" />;
    if (a === "retry") return <Btn key={a} k={k} text={t("ssh.retry")} cls={primary(a)} run={() => test(h)} disabled={off} icon="rotate-ccw" />;
    if (a === "answer") return <Btn key={a} k={k} text={t("ssh.answer")} cls="btn-primary" run={() => answerHost(h)} icon="key" />;
    if (a === "hostKey") return <Btn key={a} k={k} text={t("ssh.hostKey")} cls={primary(a)} run={() => hostKey(h)} disabled={off} icon="shield-check" />;
    if (a === "approve") return <Btn key={a} k={k} text={t("ssh.approve")} cls={primary(a)} run={() => approve(h)} disabled={off} icon="shield-check" />;
    if (a === "disconnect") return <Btn key={a} k={k} text={t("ssh.disconnect")} cls="btn-outline" run={() => verb(h, "disconnect", () => t("ssh.disconnected", { name: h.name }))} disabled={off} icon="log-out" />;
    if (a === "installKey") return <Btn key={a} k={k} text={t("ssh.installKey")} cls="btn-outline" run={() => installKey(h)} disabled={off} icon="key" />;
    return null;
  });
  return (
    <section className="card st-card ssh-card" data-ssh-id={h.id} data-tone={st.tone} aria-labelledby={`ssh-h-${h.id}`}>
      <div className="ssh-card-head">
        <h4 id={`ssh-h-${h.id}`} className="card-title ssh-name">{h.name}</h4>
        <code className="pill ssh-dest">{sshVisible(sshDestText(h))}</code>
        {os ? <span className="pill ssh-os" data-os={h.platform!.os}><Icon name="monitor" /><span>{os}</span></span> : null}
        <span className="ssh-spacer" />
        <span className="ssh-status" data-tone={st.tone}><span className="ssh-dot" /><span className="ssh-status-text">{st.text}</span></span>
      </div>
      <p className="ssh-nosandbox"><Icon name="triangle-alert" /><span>{t("ssh.noSandbox")}</span></p>
      <p className="field-hint ssh-meta">
        <span>{t("ssh.projects", { count: h.projects })}</span>
        {h.runtime ? <><span className="ssh-meta-k">{t("ssh.f.runtime")}</span><code className="ssh-mono">{sshVisible(h.runtime)}</code></> : null}
      </p>
      {st.fix ? <p className="field-hint ssh-fix">{st.fix}</p> : null}
      {osNote ? <p className="field-hint ssh-os-changed" data-tone="warn">{osNote}</p> : null}
      {kc ? (
        <div className="ssh-kc" data-kc={kc.state}>
          <span className="ssh-status ssh-kc-text" data-tone={kc.tone}><Icon name={kc.state === "unlocked" ? "shield-check" : "lock"} /><span>{kc.text}</span></span>
          {kc.action === "unlockKeychain" ? <Btn k={`unlockKeychain:${h.id}`} text={t("ssh.kc.unlock")} cls="btn-primary" run={() => unlockKeychain(h)} disabled={off} icon="key" />
            : kc.action === "checkKeychain" ? <Btn k={`checkKeychain:${h.id}`} text={t("ssh.kc.check")} cls="btn-outline" run={() => checkKeychain(h)} disabled={off} icon="rotate-ccw" />
            : kc.action === "lockKeychain" ? <Btn k={`lockKeychain:${h.id}`} text={t("ssh.kc.lock")} cls="btn-outline" run={() => lockKeychain(h)} disabled={off} icon="lock" /> : null}
          {kc.detail ? <p className="field-hint ssh-kc-detail">{kc.detail}</p> : null}
          {kc.notes.map((n, i) => <p key={i} className="field-hint ssh-kc-note">{n}</p>)}
        </div>
      ) : null}
      {st.actions.includes("installKey") ? <p className="field-hint ssh-ik-hint">{t("ssh.ik.hint")}</p> : null}
      <div className="ssh-actions">
        {acts}
        <span className="ssh-spacer" />
        <Btn k={`edit:${h.id}`} text={t("ssh.edit")} cls="btn-ghost" run={() => startEdit(h)} disabled={off} icon="pencil" />
        <Btn k={`remove:${h.id}`} text={t("ssh.remove")} cls="btn-ghost ssh-remove" run={() => remove(h)} disabled={off} icon="trash" />
      </div>
    </section>
  );
}

export default function SshPane() {
  const t = useT();
  useStore(sshUi, (s) => s.rev);
  const shown = usePaneShown("ssh");
  useEffect(() => { if (shown) void loadSsh(); }, [shown]);
  // the focused control's key: a change disables it (the focus falls out); enabled again, it takes the focus back
  const last = useRef("");
  useLayoutEffect(() => {
    const pane = document.getElementById("st-ssh");
    const a = document.activeElement as HTMLElement | null;
    if (S.focus) {
      const n = S.focus.map((q) => document.querySelector<HTMLElement>(q)).find(Boolean);
      S.focus = null;
      n?.focus();
    } else if (pane && last.current && (!a || a === document.body || (a as HTMLButtonElement).disabled)) {
      const n = pane.querySelector<HTMLButtonElement>(`[data-ui-key=${JSON.stringify(last.current)}]`);
      if (n && !n.disabled) n.focus();
    }
    const now = document.activeElement as HTMLElement | null;
    if (pane && now && pane.contains(now) && now.dataset.uiKey) last.current = now.dataset.uiKey;
    if (S.want && S.data) {
      const card = document.querySelector<HTMLElement>(`#ssh-list [data-ssh-id=${JSON.stringify(S.want)}]`);
      S.want = null;
      if (card) { card.scrollIntoView({ block: "nearest" }); card.querySelector<HTMLElement>("button:not([disabled])")?.focus({ preventScroll: true }); }
    }
  });
  const d = S.data;
  const open = () => openExtension("ssh");
  return (
    <div className="pv-col ssh-col" onFocus={(e) => { const k = (e.target as HTMLElement).dataset?.uiKey; if (k) last.current = k; }}>
      <div className="ssh-head">
        <div className="ssh-head-text">
          <h3 id="ssh-title" className="card-title ssh-title">{t("ssh.title")}</h3>
          <p id="ssh-lede" className="field-hint ssh-lede">{t("ssh.lede")}</p>
        </div>
        <button id="ssh-add-btn" type="button" className="btn btn-primary ssh-add-btn" aria-controls="ssh-add" aria-expanded={String(!!S.add) as "true" | "false"}
          disabled={S.busy || !(d && d.enabled)} onClick={addOpen}><Icon name="plus" /><span id="ssh-add-label">{t("ssh.add")}</span></button>
      </div>
      <p id="ssh-off" className="pv-banner" hidden={!(d && !d.enabled)}>
        {d && !d.enabled ? <><span>{t("ssh.off")}</span><button type="button" className="link-btn" onClick={open}>{t("ssh.offGo")}</button></> : null}
      </p>
      <p id="ssh-msg" className={`pv-meta ${S.msg ? S.msg.kind : ""}`.trim()} role="status" hidden={!S.msg}>{S.msg ? S.msg.fn() : ""}</p>
      <AddCard />
      <div id="ssh-list" className="ssh-list">
        {!d ? <p className="field-hint">{t(S.loadFailed ? "ssh.loadFailed" : "ssh.loading")}</p>
          : d.hosts.length ? d.hosts.map((h) => <Card key={h.id} h={h} />) : <p className="field-hint ssh-empty">{t("ssh.none")}</p>}
      </div>
    </div>
  );
}
