// SSH hosts' state and requests (Stage 3.9f, D166; the wiki's SSH remote projects design §9, §4.4, src/features/ssh.ts;
// React since Stage 8.2f — was app.d/ssh.js). In the first chunk: the host list also shows outside the tab (the
// session's host chip, the picker's remote group, Settings > Projects' line) and the login question (`event:
// ssh-auth`) may come at any time. The tab (SshPane.tsx) and the dialog (AskDialog.tsx) draw what this module keeps;
// a change of it bump()s. Every string a server or a host sends stays text. (Stage 8.8d, D432) The tab's changes (add,
// connect, key, approve, edit, remove) are ./edits.ts, the tab's chunk. (Stage 9.1g, D442) No request here: the list's
// GET and the `ssh` event's merge are ./list.ts (a lazy chunk; it plugs its event handler into `live` as it loads — only
// it sets S.data and S.loading, so before it an event has nothing to change), the login question's POSTs ./ask.ts
// (the dialog's chunk), the tab's own requests (call) ./edits.ts.
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { type ApiError } from "../../core/globals.ts";
import { pageList } from "../../core/list.ts";
import { page } from "../../core/page-ref.ts";
import { extEventBody, extSwitches } from "../extensions/shared.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { sshAuthOf, sshJumpFix, sshProjectHost, sshTimeLeft } from "../../lib/ssh-first.ts";

export type Host = {
  id: string; name: string; dest: string; user?: string | null; port?: number | null; state: string; reason?: string;
  params?: Record<string, unknown>; platform?: { os: string; [k: string]: unknown }; runtime?: string; projects: number;
  summary?: unknown; login?: string;
  /** (Stage 10.6s, D527) a macOS host's login keychain on its connection (./keychain.ts); asked for at the first use or not */
  keychain?: "locked" | "unlocked" | "unknown" | null; keychainTimeout?: number | null; keychainSleep?: boolean; keychainAsk?: boolean;
  /** (Stage 10.6v, D529) unlocked since / last looked at; the OS first seen; when the owner trusted the account (null: not yet) */
  keychainSince?: number | null; keychainChecked?: number | null; osPin?: string | null; keychainTrustedAt?: number | null;
  /** (Stage 10.7h) an earlier connection was last seen unlocked then (./keychain.ts: the card's note) */
  keychainEarlier?: number | null;
  [k: string]: unknown;
};
export type View = { enabled: boolean; auth: string; hosts: Host[]; publicKey?: { type: string; sha256: string } | null; [k: string]: unknown };
export type Prompt = { id: string; hostId: string; prompt: string; echo: boolean; expires: number; done?: boolean; kind?: "keychain" };
export type AddDraft = { dest: string; name: string; runtime: string; channels: string; idle: string; shell: string; adv: boolean; err: FieldErr | null };
export type EditDraft = { id: string; name: string; runtime: string; channels: string; idle: string; shell: string; err: FieldErr | null; kcAsk?: boolean; kcTrust?: boolean; acceptOs?: boolean; [k: string]: unknown };
export type FieldErr = { error: string; params?: unknown; field: string };

/** What the tab and the outside parts draw (module state: a change bump()s the store). */
export const S = {
  data: null as View | null, busy: false, msg: null as null | { fn: () => string; kind: string }, loadFailed: false, loading: false, failedAt: 0,
  /** The "ssh" switch as last seen (null: not yet). */
  switchOn: null as boolean | null, switchAsked: false,
  add: null as AddDraft | null, edit: null as EditDraft | null, aliases: null as string[] | null,
  /** The card a link asked for (openSshHost): in view at the next render with the list. */
  want: null as string | null,
  hostBusy: new Set<string>(), autoKey: new Set<string>(),
  prompts: new Map<string, Prompt>(), parked: new Set<string>(),
  /** The open login question and where the focus was (null: closed). */
  ask: null as null | { q: Prompt; opener: Element | null; prevInert: boolean; sending: boolean; err: string; left?: number },
  /** Selectors the tab tries after its next render. */
  focus: null as string[] | null,
};
export const sshUi = createStore<{ rev: number }>(() => ({ rev: 0 }));
export const bump = () => sshUi.setState((s) => ({ rev: s.rev + 1 }));
export const focus = (...sel: string[]) => { S.focus = sel; bump(); };

/** The page's project list (GET /api/projects) as it is now. */
const projects = (): { id: string; [k: string]: unknown }[] => stores().list.getState().projects ?? [];
export const shown = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === "ssh"; };
export const hostById = (id: string) => (S.data && S.data.hosts.find((h) => h.id === id)) || null;
export const path = (id: string, verb?: string) => `/api/ssh/hosts/${encodeURIComponent(id)}${verb ? `/${verb}` : ""}`;
export function setMsg(fn: (() => string) | null, kind = "") { S.msg = fn ? { fn, kind } : null; bump(); }
// (Stage 6.6u, D359) a ProxyJump piayn cannot rebuild: the error's text, then why (sshJumpFix)
export const errText = (code: string, params?: unknown, message?: string) => [requestErrorText(code, message || "", params || undefined), sshJumpFix(code, params)].filter(Boolean).join(" ");
export const failed = (err: ApiError) => () => (err.code ? errText(err.code, err.params, err.message) : t("ssh.failed"));
/** A host's buttons are off while any change of the tab or one of that host's is in flight. */
export const dis = (h: Host | null) => S.busy || (!!h && S.hostBusy.has(h.id));
/** The login questions of a host that wait (the newest last). */
export const waiting = (id: string) => [...S.prompts.values()].filter((q) => q.hostId === id);

export async function loadSsh(): Promise<void> {
  if (S.busy || S.edit) return; // (nothing under an open edit or a change in flight; the add card's draft survives a load)
  await fetchList();
}
/** ./list.ts's GET and `ssh` event handler, set as it loads (until then no list is loaded, so an event has nothing to change). */
export const live: { fetchList?: () => Promise<void>; onEvent?: (ev: { data: unknown }, chipShown: () => boolean) => void } = {};
/**
 * GET /api/ssh, the answer kept (./list.ts fetchList): now when it is here; else once its chunk came, S.loading set
 * meanwhile (as the GET would: ensure() does not ask twice).
 */
export function fetchList(): Promise<void> {
  if (live.fetchList) return live.fetchList();
  S.loading = true;
  return chunk(import("./list.ts")).then((m) => m.fetchList());
}
/**
 * The host list for what shows outside the tab, loaded when it is missing and wanted: a remote project exists, or the
 * switch is on (asked once with GET /api/extensions). A failed load is not tried again for 30 s.
 */
export async function ensure(): Promise<void> {
  if (S.data || S.loading || (S.failedAt && Date.now() - S.failedAt < 30_000)) return;
  const remote = projects().some((p) => sshProjectHost(p));
  if (!remote && S.switchOn === null && !S.switchAsked) {
    S.switchAsked = true;
    try {
      const r: any = await extSwitches();
      const row = r && Array.isArray(r.extensions) ? r.extensions.find((x: any) => x && x.id === "ssh") : null;
      S.switchOn = !!(row && row.on === true);
    } catch { S.switchAsked = false; return; }
  }
  if (remote || S.switchOn) await fetchList();
}
/** After the list changed: what shows it draws again, and a host this tab added may need its key check. */
export function afterChange(changed: string[]): void {
  bump();
  // (Stage 3.9g) a remote project's availability follows its host's state: the sidebar's rows load again
  const list = projects();
  if (changed.some((id) => list.some((p) => { const host = sshProjectHost(p); return !!host && host.id === id; }))) {
    pageList().projectsWritten(); // (Stage 11.6x) a GET on its way from before the change is not taken: asked anew
    page.reloadProjects();
  }
  keyCheck(changed);
}
/**
 * The key check of each of `ids` this tab is waiting on (S.autoKey): opened once its host is latched host_key_unknown, given
 * up once it is ready. (Stage 10.5j) ./list.ts runs it over S.autoKey after every load: the state may have changed before
 * the GET answered (a slow server), so no event is left to say so.
 */
export function keyCheck(ids: Iterable<string>): void {
  for (const id of [...ids]) {
    const h = hostById(id);
    if (!h || !S.autoKey.has(id)) continue;
    if (h.state === "ready") S.autoKey.delete(id);
    else if (h.state === "latched" && h.reason === "host_key_unknown") { S.autoKey.delete(id); void chunk(import("./edits.ts")).then((m) => m.hostKey(h)); }
  }
}

/** Settings > SSH at one host's card (the session chip, the projects tab's line). */
export function openSshHost(id: string | null): void {
  S.want = id || null;
  page.openSettings("ssh");
}

// ---- the login question (`event: ssh-auth`): its dialog is AskDialog.tsx
/** Opens a login question (another one open: it is put aside first). */
export function openAsk(q: Prompt): void {
  if (S.ask) closeAsk(false);
  S.parked.delete(q.id);
  const a = document.activeElement;
  const app = document.getElementById("app");
  S.ask = { q, opener: a && a !== document.body ? a : null, prevInert: !!(app && (app as HTMLElement & { inert?: boolean }).inert), sending: false, err: "" };
  bump();
}
/**
 * Closes the dialog. `done`: the question is over; otherwise it is only put aside (Esc, Back, the backdrop, another
 * dialog opening): the host's card offers [Answer] while it waits. The field leaves the DOM with it.
 */
export function closeAsk(refocus: boolean, done = false): void {
  const s = S.ask;
  if (!s) return;
  S.ask = null;
  if (!done && S.prompts.has(s.q.id)) S.parked.add(s.q.id);
  closing = { refocus: refocus ? s.opener : null, prevInert: s.prevInert };
  bump();
  // a question that came meanwhile and was not put aside shows next
  if (done) { const next = [...S.prompts.values()].find((q) => !S.parked.has(q.id)); if (next) openAsk(next); }
}
/** What the dialog does as it closes (set by closeAsk, taken by AskDialog). */
export let closing: null | { refocus: Element | null; prevInert: boolean } = null;
export const takeClosing = () => { const c = closing; closing = null; return c; };

/** The seconds left ran out: the question is gone (the server forgets it too). */
export function askExpired(): void {
  const s = S.ask;
  if (!s) return;
  S.prompts.delete(s.q.id);
  closeAsk(false, true);
  setMsg(() => t("ssh.ask.expired"), "warn");
}
/** A host card's [Answer]: its question put aside opens again. */
export function answerHost(h: Host): void {
  const q = waiting(h.id).pop();
  if (q) openAsk(q);
}

// ---- events
/** `event: ssh-auth` (every tab): a question opens the dialog (unless one is open); {id, done} closes it here too. */
export function onAuth(ev: { data: unknown }): void {
  const q = sshAuthOf(ev.data) as Prompt | null;
  if (!q) return;
  if (q.done) {
    S.prompts.delete(q.id);
    S.parked.delete(q.id);
    if (S.ask && S.ask.q.id === q.id) closeAsk(false, true);
    else bump();
    return;
  }
  if (sshTimeLeft(q, Date.now()) === 0) return;
  S.prompts.set(q.id, q);
  if (!S.ask) openAsk(q);
  else bump();
}
/** `event: ssh`: the states merged in place; a host added, edited or removed loads the list again when something shows it. */
export function onEvent(ev: { data: unknown }, chipShown: () => boolean): void { live.onEvent?.(ev, chipShown); }
/** `event: extensions`: the "ssh" switch turned on or off. */
export function onSwitch(ev: unknown): void {
  const body = extEventBody(ev as { data?: unknown });
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((x: any) => x && x.id === "ssh") : null;
  if (row && typeof row.on === "boolean") S.switchOn = row.on;
  if (!S.data || !row || typeof row.on !== "boolean" || row.on === S.data.enabled) return;
  S.data = { ...S.data, enabled: row.on };
  if (shown()) void loadSsh();
  else afterChange([]);
}
/** A stream (re)opened: the tab, when it shows, loads again (only then). */
export function onStreamOpen(): void { if (shown()) void loadSsh(); }

/** The open session's project's host ({id, name}) or null. */
export function currentHost(): { id: string; name: string } | null {
  const sid = stores().session.getState().sid || "";
  if (!sid) return null;
  const p = page.projectById(page.currentProjectId() ?? "");
  return sshProjectHost(p) || null;
}
