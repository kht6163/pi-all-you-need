// The composer's slash commands (Stage 8.7c; was public/app.d/commands.js, Stage 2.5d, 2.5e, 3.2b, 3.6h): typing "/" at
// the start of the box offers the app's commands (lib COMMANDS, filtered as the name is typed: suggestCommands), then
// the session's prompt templates and skills (GET /commands, lib serverCommands; with no session open, those of the
// project a first message would go to). ↑/↓ move, Tab completes, Enter picks (or runs the name typed out), Esc closes
// (until the text changes); a tap or click picks. A command that takes an argument goes into the box as "/name " for
// it; one without runs at once. On send (hook "submit" 100) a known "/name [arg]" (parseCommand) runs its runner (the
// page's registry, web/core/commands.ts) instead of going to the model, and its text leaves the box once it worked
// (attachments stay; not kept in the ↑ history). Not while ↑/↓ shows a recalled text. "/thinking <level>": the rows
// app.d/commands.js's thinkingArgs makes from the page's model state. The rows: CommandPopup (Popups.tsx) from the
// store's `cmd`. (Stage 12.7b, D659) A "/name" typed elsewhere in the text (after a space or a line start, the caret at
// its end: lib skillTokenAt) offers the skills alone (those the start's list has); a pick puts "/skill:name " in its
// place, the rest of the text kept, and nothing opens when no skill matches (a path). Adapted from pi-pocket (MIT)
// composer.js / commands.js.
import { command, pageCommands } from "../../core/commands.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import type { CmdPop } from "../../core/stores.ts";
import { close as closeMention, syncAria } from "./mentions.ts";
import { page } from "../../core/page-ref.ts";
import { commandQuery, COMMANDS, commandText, commandTyped, parseCommand, serverCommands, skillTokenAt, suggestCommands, thinkingArgQuery } from "../../lib/core-composer.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

const CMD_LIST_MS = 30000; // a list is fetched again after this (someone may be writing a template)
const lists = new Map<string, { at: number; list: any[]; loading: boolean }>(); // "s:<sid>" / "p:<pid>" -> templates and skills
let closedFor: string | null = null; // the text Esc closed the popup on: it stays closed while the text is the same
let all = false; // /help with no session open: every command listed
const now = () => Date.now();
/** (Stage 11.1e, D563) The templates and skills fetched so far are dropped (a skill's load mode changed: the next "/" asks again). */
export function dropCommandLists(): void { lists.clear(); }

const box = () => document.getElementById("text") as HTMLTextAreaElement | null;
const sid = () => stores().session.getState().sid;
const get = () => stores().composer.getState().cmd;
const set = (cmd: CmdPop | null) => { stores().composer.setState({ cmd }); syncAria(); };
type ComposerLike = { autosize(): void; sync(): void; scheduleDraft(): void; dropDraft(id: string): void; setPastes(id: string | null, o: Record<string, string>): void; texts: Map<string, string>; notice(m: string | (() => string), kind?: string): void; clearNotice(): void; reattach?(): void };
const composer = () => (globalThis as { __piaynPageComposer?: ComposerLike }).__piaynPageComposer;
const notice = (m: string | (() => string), kind?: string) => composer()?.notice(m, kind);

/** Where the popup's templates and skills come from now: the open session's, else the new-session project's (or none). */
function source(): { key: string; url: string } | null {
  const id = sid();
  if (id) return { key: `s:${id}`, url: `/api/sessions/${id}/commands` };
  const pid = page.newTarget();
  return pid ? { key: `p:${pid}`, url: `/api/projects/${encodeURIComponent(pid)}/commands` } : null;
}
/** Fetches the templates and skills of `src` unless a fresh list is here; the popup follows when they arrive. */
function load(src: { key: string; url: string } | null) {
  const ask = (page.has("api") ? page.api : undefined) as ((path: string) => Promise<any>) | undefined;
  if (!src || !ask) return;
  const had = lists.get(src.key);
  if (had && (had.loading || now() - had.at < CMD_LIST_MS)) return;
  lists.set(src.key, { at: now(), list: had ? had.list : [], loading: true });
  ask(src.url).then((r) => {
    lists.set(src.key, { at: now(), list: serverCommands(r && r.commands), loading: false });
    // (also when "/rev" matched no built-in and the popup is closed: the list may have it)
    const at = source(), el = box();
    if (at && at.key === src.key && el && (commandQuery(el.value) !== null || skillTokenAt(el.value, el.selectionStart) !== null)) update();
  }, () => { lists.set(src.key, { at: now(), list: had ? had.list : [], loading: false }); });
}
/** The commands the popup offers now: the built-in ones (those needing a session only with one), then the templates and skills. */
function available(): any[] {
  const C = COMMANDS as any[];
  if (all) return C;
  const src = source(), extra = (src && (lists.get(src.key) || { list: [] }).list) || [];
  return [...(sid() ? C : C.filter((c) => !c.session)), ...extra];
}

/** (Stage 12.7b) The skills of `list` matching a token's name `q` ("fi", "skill:fi"), as suggestCommands ranks them. */
function skillRows(q: string, list: any[]): any[] {
  const skills = list.filter((c) => c.server && c.kind === "skill").map((c) => ({ ...c, name: c.name.slice(6), full: c.name }));
  const name = q.replace(/^skill:/, "");
  let found = suggestCommands(name, skills);
  if (!found.length && q && "skill:".startsWith(q)) found = suggestCommands("", skills); // ("/sk" on its way to "/skill:")
  return found.map(({ full, ...c }: any) => ({ ...c, name: full, hits: c.hits.map((h: number) => h + 6) }));
}

/** Closes the popup. */
export function close(): void {
  if (!get()) return;
  set(null);
}
/** Shows (or hides) the popup for a "/name" being typed: true while it shows (the @ popup then stays closed). */
export function update(): boolean {
  const el = box();
  if (!el) return false;
  const browsing = !!stores().composer.getState().browsing, caret = el.selectionStart === el.selectionEnd;
  const q: string | null = browsing || !caret ? null : commandQuery(el.value);
  // (Stage 3.6h) "/thinking <level>" being typed in a session: the open model's levels (or models that have them)
  const ta: string | null = q === null && sid() && !browsing && caret ? thinkingArgQuery(el.value) : null;
  if (ta !== null) {
    if (el.value === closedFor) { close(); return false; }
    closedFor = null;
    const r = page.thinkingArgs(ta, () => { const b = box(); if (b && thinkingArgQuery(b.value) !== null) update(); });
    if (!r) { close(); return false; }
    const was = get(), again = was && was.arg && was.key === el.value;
    const pick = again ? Math.min(was!.pick, Math.max(0, r.items.length - 1)) : Math.max(0, r.items.findIndex((x: any) => x.now));
    closeMention();
    set({ q: null, arg: { head: r.head, note: r.note }, items: r.items, pick, key: el.value, all: false, sid: sid() });
    return true;
  }
  // (Stage 12.7b, D659) a "/name" elsewhere in the text: the skills only
  const tok = q === null && !browsing && caret ? skillTokenAt(el.value, el.selectionStart) : null;
  if ((q === null && !tok) || el.value !== closedFor) closedFor = null;
  if (q === null || sid()) all = false;
  if (q !== null || tok) load(source());
  const items: any[] = closedFor !== null ? [] : q !== null ? suggestCommands(q, available()) : tok ? skillRows(tok.q, available()) : [];
  if (!items.length) { close(); return false; }
  const was = get(), at = tok ? tok.q : q;
  closeMention();
  set({ q: at, items, pick: was && !was.arg && was.q === at && !was.span === !tok ? Math.min(was.pick, items.length - 1) : 0, all, sid: sid(), ...(tok ? { span: { from: tok.from, to: tok.to } } : {}) });
  return true;
}

/** Puts `words` into the box, the caret at their end (the draft follows). */
function put(words: string) {
  const el = box();
  if (!el) return;
  el.value = words;
  el.focus();
  el.setSelectionRange(words.length, words.length);
  const c = composer();
  c?.autosize(); c?.sync(); c?.scheduleDraft();
}
/**
 * "/name" (and a space for its argument) into the box; (Stage 12.7b) a skill picked for a "/name" elsewhere in the
 * text: "/skill:name " in that token's place, the rest kept (no second space before a space there), the caret after it.
 */
function fill(c: any) {
  const span = get()?.span, el = box();
  if (!span || !el || c.kind !== "skill") { put(commandText(c)); update(); return; }
  const v = el.value, rest = v.slice(span.to), words = `/${c.name}${rest.startsWith(" ") ? "" : " "}`;
  el.value = v.slice(0, span.from) + words + rest;
  el.focus();
  const end = span.from + c.name.length + 2;
  el.setSelectionRange(end, end);
  const cp = composer();
  cp?.autosize(); cp?.sync(); cp?.scheduleDraft();
  update();
}
/** A picked "/thinking" row: its text into the box; `run` sends it (the command runs). */
function chooseArg(it: any, run: boolean) {
  if (!it) return;
  put(it.fill);
  if (run) { close(); (document.getElementById("form") as HTMLFormElement | null)?.requestSubmit(); } else update();
}
/** A picked command: one that takes an argument waits for it, the others run at once (through the form's submit). */
function choose(c: any) {
  if (!c) return;
  if (c.session && !sid()) { notice(() => t("cmd.needSession", { name: c.name }), "info"); return; }
  fill(c);
  if (!c.args) { close(); (document.getElementById("form") as HTMLFormElement | null)?.requestSubmit(); }
}
/** Row `i` clicked. */
export function pickRow(i: number): void {
  const pop = get();
  if (!pop) return;
  const it = pop.items[i];
  if (pop.arg) chooseArg(it, true); else choose(it);
}
/** The composer's keys while the popup shows: true when the key was the popup's (before the @ popup's and the history). */
export function key(e: KeyboardEvent): boolean {
  const pop = get(), el = box();
  if (!pop || !el || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return false;
  const n = pop.items.length, c = pop.items[pop.pick];
  if (e.key === "Escape") { e.preventDefault(); closedFor = el.value; close(); return true; }
  if (!n) return false; // (a "/thinking" note with nothing to pick: Enter sends as typed)
  if (pop.arg && (e.key === "Tab" || e.key === "Enter") && !e.shiftKey) {
    if (e.key === "Enter" && el.value.trim() === c.fill) return false; // typed out: sent as typed
    e.preventDefault(); chooseArg(c, e.key === "Enter"); return true;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    set({ ...pop, pick: (pop.pick + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
    return true;
  }
  if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); fill(c); return true; }
  // Enter picks, unless the picked name is typed out already: then it is sent as typed (and runs)
  // (a skill for a "/name" elsewhere: that token typed out)
  const typedOut = pop.span ? el.value.slice(pop.span.from, pop.span.to) === `/${c.name}` : commandTyped(el.value, c);
  if (e.key === "Enter" && !e.shiftKey && !typedOut) { e.preventDefault(); choose(c); return true; }
  return false;
}

/** A command typed as `typed` in session `id` worked: its text leaves that session's box and stored draft. */
export function clearText(id: string | null, typed: string): void {
  const c = composer(), el = box();
  if (!c) return;
  if (sid() !== id) {
    // switched away meanwhile: the box is another session's now; only id's parked copy goes, if it is the command
    if (id && c.texts.get(id) === typed) { c.dropDraft(id); c.setPastes(id, {}); }
    return;
  }
  if (!el || el.value !== typed) return; // replaced meanwhile (/help, typing)
  el.value = "";
  close(); // (the session's template list may have arrived while it ran and opened the popup on "/name" again)
  stores().composer.setState({ browsing: null });
  c.reattach?.(); // (Stage 12.4w, D641) the draft's files the command's text had pushed out: their tokens back
  c.autosize(); c.sync();
  if (id) c.dropDraft(id);
  if (el.value) c.scheduleDraft();
  c.setPastes(id, {});
}
/** Runs a parsed command typed as `typed`; the box is emptied when it worked and still holds that text. */
export async function run(cmd: { name: string; arg: string; command: { session?: boolean } }, typed: string): Promise<void> {
  close();
  closeMention();
  const id = sid(), C = stores().composer, cp = composer();
  if (cmd.command.session && !id) { notice(() => t("cmd.needSession", { name: cmd.name }), "info"); return; }
  const runner = (name: string) => pageCommands().commandRun(name)!;
  // a message (or another command) is still being sent: /stop stops at once, the others say to wait
  if (C.getState().sending) {
    if (cmd.name !== "stop") { notice(() => t("cmd.busy", { name: cmd.name }), "info"); return; }
    const not = runner("stop")(cmd.arg, id!) as (() => string) | undefined;
    if (not) notice(not, "info"); else clearText(id, typed);
    return;
  }
  C.setState({ sending: true });
  cp?.sync();
  cp?.clearNotice();
  let not: unknown = null;
  // (Stage 12.3h) a runner whose work goes on after it was taken (/compact: the server's answer waits for the outcome)
  // says so (`accepted`): the text leaves the box then, not only at its end
  try { not = await runner(cmd.name)(cmd.arg, id!, () => clearText(id, typed)); }
  catch (err) {
    // (a 401 shows the login form instead)
    const e = err as { why?: () => string; code?: string; message?: string; params?: unknown };
    if (!page.loggedOut(err)) { const why = e.why || (() => requestErrorText(e.code, e.message, e.params)); notice(() => t("cmd.failed", { name: cmd.name, error: why() })); }
    return;
  } finally { C.setState({ sending: false }); cp?.sync(); }
  if (not) { notice(not as () => string, "info"); return; }
  clearText(id, typed);
}
/**
 * A known "/name" runs in the app instead of being sent; anything else, "/usr/bin/x" too, is a message. The composer's
 * "submit" handler 100, so before the sending check: /stop works while a message is on its way. (`full`: the pasted text
 * put back; `value`, the box's own text, is what clears it.)
 */
export function submitCommand({ value, full }: { value: string; full: string }): Promise<void> | false {
  const cmd = parseCommand(full);
  return cmd ? run(cmd, value) : false;
}
/** /help: the popup lists them all, with what they do (without a session too: those needing one are marked off). */
export function registerHelp(): void {
  command("help", () => { closedFor = null; all = !sid(); fill({ name: "" }); });
}

/** Test only: no lists, nothing closed. */
export function resetCommandsPopup(): void { lists.clear(); closedFor = null; all = false; }
