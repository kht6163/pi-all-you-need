// The composer's actions (Stage 8.7a, D427; design 8.5 §2.3, §4.4 C1): what the box holds per session, its drafts and
// history, long pastes, the keys, the send (its hold while the message is on its way), Stop and Esc twice, the send
// mode and the notice line, over the `composer` store, with no React. The box itself (textarea#text) is the React
// part's (web/features/composer, uncontrolled: these actions assign its value only when a session switches or words
// are put in; typing never goes back into it), read here through env.el(). app.js makes the page's one
// (PiaynLib.pageComposer(env), before the React bundle: its old names - notice, syncComposer, putInComposer, ... - are
// one-line adapters the vanilla fragments still call) and hands in what is still its own (the @ and / popups until
// 8.7b-c, the provider's gate, the new session) and the page's attachments (web/core/attachments.ts). A test makes its own with createComposer.
import type { StoreApi } from "zustand/vanilla";
import type { ComposerState, SessionState } from "./stores";
import { browseHistory, expandPastes, hasPastes, historyList, isLongPaste, keptPastes, nextPasteId, pasteLabel, pruneDrafts as libPruneDrafts, readDraft, readPastes, readSent, rememberSent, writeDraft, writePastes } from "../lib/core-composer.ts";
import { sendFingerprint, sendIdDrop, sendIdFor } from "../lib/send-id.ts";
import { otherMode, sendKey } from "../lib/send-other.ts";
import { TOKEN_RE, renameTokens, tokensIn } from "./att-tokens.ts";
import { chunk } from "./chunk.ts";
import { clearHome, dropHome, holds, homeOf, isGone, keepHome, readHome, setGone, storeHome, withTab, type Home } from "./home-draft.ts";

export type Msg = string | (() => string);
export type NoticeAction = { label: () => string; run: () => void };
/** An attachment of a session's draft: what the send reads. */
export type DraftAtt = { key: number; status: string; name?: string; display?: string; token?: string };
export type DraftAtts = {
  list: (sid: string | null | undefined) => DraftAtt[];
  /** The sent ones leave session `sid`'s draft. */
  sent: (sid: string, keys: ReadonlySet<number>) => void;
  /** (Stage 12.4p) Their tokens: renamed ones (the draft had them) and new ones (they had none) for the words. */
  put: (sid: string, attachments: unknown[]) => { renames: Record<string, string>; added: string[] } | void;
  add: (files: File[], pasted: boolean) => void | Promise<void>;
  /** (Stage 12.4p, D639) Tokens deleted from / back in session `sid`'s text: their files leave / return. */
  tokensGone?: (sid: string, tokens: string[]) => void;
  tokensBack?: (sid: string, tokens: string[]) => void;
  /** (Stage 12.4w, D641) Session `sid`'s files holding `clash` take the next numbers free of `avoid`: old -> new. */
  renumber?: (sid: string, clash: string[], avoid: string[]) => Record<string, string>;
};
export type Gate = { ready: boolean; blocked: string; pending: boolean; failed: boolean; done: boolean };

export type ComposerEnv = {
  /** The box (null before the React part drew it) and the form around it (index.html's #form). */
  el: () => HTMLTextAreaElement | null;
  form: () => HTMLFormElement | null;
  storage: () => Storage | null;
  /** (Stage 13.3f) This tab's own (sessionStorage; none: null), for the words typed with no session open. */
  tab?: () => Storage | null;
  t: (key: string, params?: Record<string, unknown>) => string;
  /** The send keys' environment (lib sendKey): a Mac, a touch screen. */
  mac: () => boolean;
  touch: () => boolean;
  /** The @ and / popups (app.d mentions.js / commands.js until 8.7b-c): a key they took, whether one shows, closing both, the caret moved or the words changed. */
  commandKey?: (e: KeyboardEvent) => boolean;
  mentionKey?: (e: KeyboardEvent) => boolean;
  popupShown?: () => boolean;
  closePopups?: () => void;
  closeCommands?: () => void;
  typed?: () => void;
  /** The send's other condition: a provider (and, when there is none, why). The attachments' part is the store's `atts`. */
  gate: () => { ready: boolean; blocked: string };
  /** The open session's sent texts in the log, oldest first (↑ recalls them first). */
  sessionSent: () => string[];
  /** An expired sign-in's notice stays through a send while its provider is still marked (clearNotice). */
  keepNotice?: (action: NoticeAction | null) => boolean;
  // the send
  first: (hook: string, arg: unknown) => unknown;
  emit: (hook: string, arg: unknown) => void;
  refreshMe: () => Promise<unknown>;
  blockText: () => string;
  creating: () => Promise<unknown> | null;
  ensureSession: (title: string) => Promise<string>;
  rawTitle: (s: string) => string;
  /** (Stage 8.7b) The drafts' attachments (web/core/attachments.ts, the page's one): what a send takes, files put back
   *  with words (a queued message taken back to edit), pasted files. */
  attachments?: () => DraftAtts | undefined;
  api: (path: string, init?: RequestInit) => Promise<any>;
  uuid: () => string;
  requestErrorText: (code: unknown, message: unknown, params: unknown) => string;
  askedForProject: (err: unknown) => boolean;
  vision: () => boolean;
  /** After a send was taken: the log follows, the session's model chip and the lists. */
  sent?: (sid: string) => void;
  refreshSessions?: () => void;
  /** Stop: a manual compaction still summarizing ends (true: one was). */
  stopCompaction?: (id: string) => boolean;
  /** Esc twice may stop now: the app shows, no settings, no picker, no drawer. */
  escAllowed?: () => boolean;
  /** The send mode was changed (Settings > General's buttons follow). */
  modeChanged?: () => void;
  now?: () => number;
  later?: (f: () => void, ms: number) => unknown;
  clear?: (id: unknown) => void;
};

/** tokens: (Stage 12.4w) the words are these new files' tokens: only those whose file is still in the draft go in. */
type Put = { text?: string; attachments?: unknown[]; tokens?: string[] };
type CX = { phase: string; sid: string | null; text: string; sent?: ((sid: string) => void)[] };
type Err = Error & { code?: string; params?: Record<string, unknown> };

/** How long after the last keystroke a draft is written (Stage 2.4e). */
export const DRAFT_MS = 400;
/** Esc twice within this stops the agent. */
export const ESC_MS = 1000;
const MODE_KEY = "piayn-busy-mode";

export function createComposer(store: StoreApi<ComposerState>, session: StoreApi<SessionState>, env: ComposerEnv) {
  const later = env.later ?? ((f: () => void, ms: number) => setTimeout(f, ms));
  const clear = env.clear ?? ((id: unknown) => clearTimeout(id as number));
  const now = env.now ?? (() => performance.now());
  const get = () => store.getState();
  const set = (p: Partial<ComposerState>) => store.setState(p);
  const sid = () => session.getState().sid;
  const box = () => env.el();
  const value = () => box()?.value ?? "";
  // what is not in the store: Maps of the sessions' parked texts and pastes, the draft's timer, the puts waiting
  const texts = new Map<string, string>(); // session id -> unsent composer text (switching sessions parks it here)
  const pastes = new Map<string | null, Record<string, string>>(); // session id (null: none open) -> { n: text }
  let draftTimer: unknown = 0, draftFor: string | null | undefined; // the pending write and whose composer it is for
  const putsWaiting: { sid: string; put: Put }[] = []; // (Stage 4.9d, D248) put while that session's message was on its way
  let newDraftShown = false; // the "new" draft goes into the empty no-session composer once per load
  let newKept = ""; // (Stage 13.1h) words typed with no session that wait while a session shows (park); "" once the box has them
  // (Stage 13.3f, web/core/home-draft.ts) the no-session words this tab holds, as last stored: in its box, or waiting
  let home: Home | null = null;
  const tab = () => env.tab?.() ?? null, browser = env.storage;
  env = { ...env, storage: () => withTab(tab(), browser()) }; // (Stage 13.3q)
  /** The no-session words to show: this tab's, else the browser's, which are this tab's own from now on. */
  const newDraft = (): string => {
    if (newKept || home) return newKept || home!.text;
    home = readHome(tab(), env.storage(), env.uuid);
    pastes.set(null, home?.pastes ?? {});
    if (home) keepHome(tab(), home); else clearHome(tab()); // (none: one that went into a session, in a tab restored later)
    return home?.text ?? "";
  };
  const dropNew = () => { dropHome(tab(), env.storage(), home); home = null; };
  /** The no-session words are `v` now, with their pastes: the browser's copy and this tab's. */
  const storeNew = (v: string) => {
    if (!v.trim()) { dropNew(); return; }
    const p = pastesOf(null), said = home?.pastes === p;
    if (home?.text !== v || !said) home = homeOf(env.uuid(), v, p, home?.shared);
    if (!storeHome(tab(), env.storage(), home!) && !said && Object.keys(p).length) c.notice(() => env.t("composer.pasteNotKept"), "info");
  };
  /** The no-session words `v` are in a session (`whole`: its stored copy, or they were sent): no other tab's copy of them stays. */
  const leftNew = (v: string, whole: boolean) => {
    const h = home;
    dropNew(); // (first: a full storage has room for the id then)
    pastes.set(null, {});
    if (whole && h?.text === v) setGone(env.storage(), h.id);
  };
  /**
   * They go into session `id`, as its draft. (Stage 13.3q) The home's copies first, for the room: what does not fit in the
   * browser's storage goes into this tab's (withTab), in the very place its copy of them had.
   */
  const moveNew = (id: string, v: string) => {
    const h = home, p = pastesOf(null);
    leftNew(v, false);
    writeDraft(env.storage(), id, v);
    c.setPastes(id, p);
    if (h?.text === v && holds(browser(), id, h)) setGone(env.storage(), h.id);
  };
  const keptSay = () => env.t("composer.draftKept"); // (Stage 13.1q) the notice that they wait, and where they come back
  /** The waiting words are in a box again (or sent): nothing waits, the notice that said so goes. */
  const keptBack = () => { newKept = ""; if (get().notice.msg === keptSay) c.notice(""); };
  let homeSend = false; // (Stage 13.1q) a message written with no session open is on its way: the waiting words may be its own
  let sendOther = false; // the next submit came from Ctrl/⌘+Shift+Enter (Stage 4.1l, D199)
  let escAt = 0, escTimer: unknown = 0;

  // ---- pastes (Stage 2.5n): "[Pasted #n: 300 lines]" tokens, their texts per session here and in storage
  const pastesOf = (id: string | null | undefined) => {
    const k = id || null;
    if (!pastes.has(k)) pastes.set(k, k ? readPastes(env.storage(), k) : {}); // (no session's: with its words, newDraft)
    return pastes.get(k)!;
  };
  const c = {
    store,
    texts,
    pastesOf,
    setPastes(id: string | null | undefined, obj: Record<string, string>) {
      const k = id || null;
      pastes.set(k, obj);
      // a full quota only loses the stored copy (the box still has the token and this tab the text): say so once per paste
      const kept = !k || writePastes(env.storage(), k, obj);
      if (!k) storeNew(newKept || (sid() ? "" : c.draft())); // (with its words; it says so itself)
      if (!kept && Object.keys(obj).length) c.notice(() => env.t("composer.pasteNotKept"), "info");
      if (k === (sid() || null)) c.sync();
    },
    /** Drop session `id`'s pastes whose token is no longer in `v` (that session's composer text). */
    keepPastes(id: string | null, v: string) {
      const have = pastesOf(id), kept = keptPastes(have, v);
      if (kept !== have) c.setPastes(id, kept);
    },
    /** The open composer's draft: while ↑/↓ shows a recalled text, the typed one kept aside. */
    draft(): string { const b = get().browsing; return b ? b.draft : value(); },

    // ---- what the box shows
    autosize() { const el = box(); if (!el) return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; },
    /** The box's words and the send's conditions into the store (the React part draws from them); the form's marks now. */
    sync() {
      const v = value(), hold = get().hold, held = !!hold && hold.sid === sid();
      const el = box();
      // (Stage 4.6b, D213) a message on its way: the box holds still (read-only); set here at once, not at the next
      // render: the quote strip (MutationObserver on #form) and a put read it right away
      if (el && el.readOnly !== held) el.readOnly = held;
      const f = env.form();
      if (f) {
        f.toggleAttribute("data-sending", held);
        if (held) f.setAttribute("aria-busy", "true"); else f.removeAttribute("aria-busy");
      }
      const p = env.gate(), atts = get().atts;
      const gate = { ready: p.ready, blocked: p.ready ? "" : p.blocked, pending: atts.some((a) => a.status === "reading" || a.status === "uploading"), failed: atts.some((a) => a.status === "error"), done: atts.some((a) => a.status === "done") };
      const g = get().gate;
      const pasteHint = !!hasPastes(v, pastesOf(sid()));
      const same = g.ready === gate.ready && g.blocked === gate.blocked && g.pending === gate.pending && g.failed === gate.failed && g.done === gate.done;
      if (v !== get().value || pasteHint !== get().pasteHint || !same) set({ value: v, pasteHint, gate: same ? g : gate });
    },
    /** The box was typed in (its input event). */
    input() {
      c.autosize();
      set({ browsing: null }); // (before the popups follow: a recalled "/name" being edited offers commands again)
      c.followTokens(get().value, value());
      c.sync();
      env.typed?.();
      c.scheduleDraft();
      const id = sid();
      if (id) sendIdDrop(env.storage(), id); // (Stage 4.9d, D248) words edited: a kept request id ends
    },
    /**
     * (Stage 12.4p, D639) An edit of the box from `was` to `now`: the attachments whose token it deleted leave the draft,
     * those whose token it brought back (an undo) return. Only typing does this: a recall, a switch or a fill is no edit.
     */
    followTokens(was: string, now: string) {
      const id = sid(), A = env.attachments?.();
      if (!id || !A || was === now) return;
      const a = tokensIn(was), b = tokensIn(now);
      const off = a.filter((t) => !b.includes(t)), back = b.filter((t) => !a.includes(t));
      if (off.length) A.tokensGone?.(id, off);
      if (back.length) A.tokensBack?.(id, back);
    },
    /**
     * (Stage 12.4p) New attachments' tokens into session `id`'s text: at the open box's caret (a space where the words
     * touch them; the browser's undo kept where it can), else after that session's parked words; while its message is
     * on its way, when that send ends (put). Remove: its token (and a space after it) out of the text. Their code is a
     * lazy chunk (./att-later.ts): both come after an upload's start or a click.
     */
    insertTokens(id: string, tokens: string[]): Promise<void> { return chunk(import("./att-later.ts")).then((m) => m.insertTokens(c, env, sid(), id, tokens)); },
    removeToken(id: string, token: string): Promise<void> { return chunk(import("./att-later.ts")).then((m) => m.removeToken(c, env, sid(), id, token)); },
    /** Words into the open box (a suggestion chip, a command's text): the caret at their end (the draft's tokens after them). */
    fill(words: string, focus = true) {
      const el = box();
      if (!el || el.readOnly) return;
      el.value = words;
      if (focus) el.focus();
      c.reattach(true);
      el.setSelectionRange(words.length, words.length);
      c.autosize(); c.sync(); c.scheduleDraft();
    },
    /**
     * (Stage 12.4w, D641) The open box's words changed with no typing (a recall, a fill, a put; a command's text cleared)
     * or go now (a send): the draft's files whose token they lack get it back at their end (a space before it) — never
     * taken off unseen. `foreign`: the words are not the draft's own (a recalled text, a fill): a token of the draft's in
     * them is another file's, so the draft's file takes the next free number (the kept draft's words follow: ↓ brings
     * them back holding it, nothing added twice). Typing is followTokens' (a deleted token takes its file off).
     */
    reattach(foreign = false) {
      const id = sid(), A = env.attachments?.(), el = box();
      if (!id || !A || !el || el.readOnly) return;
      const toks = () => A.list(id).map((a) => a.token).filter((t): t is string => !!t);
      if (!toks().length) return;
      const v = el.value;
      if (foreign && A.renumber) {
        const shown = tokensIn(v), clash = toks().filter((t) => shown.includes(t));
        const map = clash.length ? A.renumber(id, clash, shown) : {};
        const b = get().browsing;
        if (b && Object.keys(map).length) {
          const draft = renameTokens(b.draft, map);
          set({ browsing: { ...b, draft } });
          writeDraft(env.storage(), id, draft); // (stored at the first recall: the same words, the new numbers)
        }
      }
      const missing = toks().filter((t) => !v.includes(t));
      if (missing.length) el.value = `${v}${v && !/\s$/.test(v) ? " " : ""}${missing.join(" ")}`;
    },

    // ---- drafts (Stage 2.4e): piayn.draft.<sid> ("new" with none open) 400 ms after the last keystroke, at once on
    // pagehide, a hidden tab, a switch or a send
    scheduleDraft() {
      const id = sid();
      if (draftFor !== undefined && draftFor !== id) c.flushDraft();
      draftFor = id;
      clear(draftTimer);
      draftTimer = later(() => c.flushDraft(), DRAFT_MS);
    },
    flushDraft() {
      clear(draftTimer);
      if (draftFor === undefined) return;
      const id = draftFor;
      draftFor = undefined;
      // the composer still shows that session's text (its typed draft while ↑/↓ shows a recalled one), else its parked copy
      if (id) writeDraft(env.storage(), id, id === sid() ? c.draft() : texts.get(id) || "");
      else if (!sid()) storeNew(c.draft());
    },
    /**
     * (Stage 13.3f) The page hides (a reload, a closed or a hidden tab): the last keystrokes are stored; this tab's
     * no-session words too, when the browser has none since (another tab's went over them, and left): a new tab shows them.
     */
    hide() {
      c.flushDraft();
      c.newGone();
      if (home && !readDraft(env.storage(), null).trim()) storeNew(home.text);
    },
    /** Session `id`'s text goes: parked, pending and stored (a forgotten session, a command that ran in it). */
    dropDraft(id: string) {
      texts.delete(id);
      if (draftFor === id) { clear(draftTimer); draftFor = undefined; }
      writeDraft(env.storage(), id, "");
    },
    /** The no-session view: the "new" draft back into an empty box (once per load, so a cleared one stays; and words park kept). */
    showNewDraft() {
      if ((newDraftShown && !newKept) || sid()) return;
      newDraftShown = true;
      const el = box();
      if (el && !el.value) { el.value = newDraft(); keptBack(); c.autosize(); c.sync(); }
    },
    /**
     * (Stage 13.1q) Session `id`, the one the person's New session made (web/features/new-session make), is open: the
     * no-session words that wait move in, their pastes too. Not over words it has, nor words on their way in a message.
     */
    takeNew(id: string) {
      const el = box();
      if (sid() !== id || !el || el.value || homeSend) return;
      const kept = newDraft();
      if (!kept.trim()) return;
      el.value = kept;
      moveNew(id, kept);
      keptBack();
      c.autosize(); c.sync();
    },
    /**
     * (Stage 13.2m, 13.3f) Another tab put the very no-session words this one holds into a session (the page's "storage"
     * event; "pageshow", a page back from the browser's cache): they leave this tab, so they are not sent twice. Words
     * changed here since, or on their way, stay, as words of this tab's own.
     */
    newGone() {
      if (!home || !isGone(env.storage(), home.id)) return;
      const el = box(), waits = newKept === home.text;
      if (!waits && (sid() || homeSend || get().browsing || el?.value !== home.text)) { home = null; if (!sid()) storeNew(c.draft()); return; }
      leftNew(home.text, false);
      if (waits) { keptBack(); return; }
      if (draftFor === null) { clear(draftTimer); draftFor = undefined; }
      el!.value = "";
      c.autosize(); c.sync();
      c.notice(() => env.t("composer.draftMoved"), "info");
    },
    /**
     * (Stage 13.1h) The open session left for the home (web/core/page/sessions.ts sessionClosed; not a deleted one): the
     * no-session words that waited come back, the session's stay its draft. None waiting: its words stay in the box.
     */
    home() {
      const el = box(), was = get().shownFor, v = c.draft();
      if (!el || !was) return;
      const kept = newDraft();
      if (!kept) return;
      if (v) texts.set(was, v); else texts.delete(was);
      c.flushDraft();
      set({ browsing: null });
      el.value = kept;
      keptBack();
      c.autosize(); c.sync();
    },
    /**
     * (Stage 13.1h) Session `id` goes (deleted, missing) while the box shows its words: they are no-session ones now, its
     * pastes with them; after the no-session words still waiting, when there are some (their paste numbers are taken).
     * (Stage 13.1q) The same words with the same pastes (a missing #id asked for while the box held them): once.
     */
    toNew(id: string) {
      const el = box(), v = c.draft(), mine = pastesOf(id);
      if (!v || !el) return; // (the waiting ones wait on)
      const kept = newDraft();
      if (!kept) { pastes.set(null, mine); storeNew(v); c.sync(); return; }
      if (kept === v && Object.keys(mine).every((n) => mine[n] === pastesOf(null)[n])) { keptBack(); return; }
      const all = { ...pastesOf(null) }, from = nextPasteId(all) - 1;
      for (const n of Object.keys(mine)) all[Number(n) + from] = mine[n]!;
      const words = v.replace(/\[Pasted #(\d+)(?=[:\]])/g, (w, n) => (Object.hasOwn(mine, n) ? `[Pasted #${Number(n) + from}` : w));
      set({ browsing: null });
      el.value = `${kept}\n${words}`;
      keptBack();
      pastes.set(null, all);
      storeNew(el.value);
      c.autosize(); c.sync();
    },
    /** Stored drafts of sessions not in `keep` go (once per load, with complete lists: app.js pruneStaleDrafts). */
    pruneDrafts(keep: (string | null | undefined)[]) {
      libPruneDrafts(env.storage(), keep.concat(sid(), get().shownFor, draftFor, [...texts.keys()]));
    },
    /**
     * The composer moves to session `id` (web/core/session.ts open's park): whether it held another session's text (or
     * none since the load). Its typed text parked under the old one, the new one's back (memory first, storage lags).
     * (Stage 13.1h) Words typed with no session open move into one without a draft; one that has its own keeps it, and
     * they wait as the "new" draft with their pastes (home, showNewDraft; Stage 13.1q: takeNew), and the notice says so.
     */
    park(id: string): boolean {
      const el = box();
      const opened = get().shownFor !== id;
      const b = get().browsing;
      // a recalled history text is not the draft: the typed one comes back before it is parked, stored or moved in
      if (opened && b && el) { el.value = b.draft; set({ browsing: null }); }
      if (opened) c.flushDraft(); // the old composer's last keystrokes are stored under its own key first
      const was = get().shownFor, v = value();
      if (opened && was) {
        if (v) texts.set(was, v); else texts.delete(was);
        if (el) el.value = texts.get(id) ?? readDraft(env.storage(), id);
        c.autosize();
      } else if (opened && !v) { if (el) el.value = texts.get(id) ?? readDraft(env.storage(), id); c.autosize(); } // the first session after a load
      else if (opened) { // typed with no session open
        const own = texts.get(id) ?? readDraft(env.storage(), id);
        const same = own === v && !Object.keys(pastesOf(null)).length; // (its own words, left for the home and opened again)
        if (own.trim() && !same) {
          newKept = v.trim() ? v : ""; storeNew(v); if (el) el.value = own; c.autosize();
          if (newKept && !homeSend) c.notice(keptSay, "info");
        }
        else if (same) leftNew(v, false);
        else moveNew(id, v); // moves in, its pastes too
      }
      if (opened) { texts.delete(id); set({ browsing: null }); }
      set({ shownFor: id });
      if (opened) c.sync();
      return opened;
    },
    /** The open session closed (deleted): what was typed there stays in the box, now the no-session one. */
    closed() { set({ shownFor: null }); },
    /** A session deleted: its pastes (the open one's stay with its text in the box, now no-session ones). */
    forgetPastes(id: string) {
      if (sid() === id) c.toNew(id);
      c.setPastes(id, {});
    },
    /** (refreshSessions) The open #id does not exist: its box is the no-session one, its draft and pastes go. */
    missing(id: string) {
      set({ shownFor: null });
      c.dropDraft(id);
      c.toNew(id); c.setPastes(id, {});
    },

    // ---- history (Stage 2.4e): ↑ in an empty box or at caret 0 recalls what was sent (the session's, then this
    // browser's ring), ↓ on the last line comes forward and back to the draft
    historyKey(e: KeyboardEvent): boolean {
      const el = box();
      if (!el || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || el.readOnly) return false; // (a message on its way: the box holds still)
      if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
      if (env.popupShown?.() || el.selectionStart !== el.selectionEnd) return false;
      const b = get().browsing;
      const list = b ? b.list : historyList(sid() ? env.sessionSent() : [], readSent(env.storage()));
      const r = browseHistory(b, e.key, el.value, el.selectionStart, list);
      if (!r) return false;
      e.preventDefault();
      if (!b) c.flushDraft(); // the typed draft is stored before the first recall replaces it in the box
      set({ browsing: r.state && { ...r.state, list } });
      el.value = r.text;
      c.reattach(!!r.state); // (Stage 12.4w) the draft's files with a recalled text too (↓ to the draft: its own words)
      el.setSelectionRange(el.value.length, el.value.length);
      c.autosize();
      c.sync();
      env.closePopups?.(); // (not stored as the draft: the typed one stays stored until the recalled text is edited)
      return true;
    },

    /**
     * The box's keys, in order: nothing while an IME composes (its Enter, Esc and arrows are the composition's), the /
     * popup's, the @ popup's, the history's, then (Stage 4.8j, D245) Enter is a new line, ⌘/Ctrl+Enter sends, with
     * Shift the other way (Stage 4.1l); a touch screen sends only with the button (lib sendKey).
     */
    keydown(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return;
      if (c.tokenKey(e)) return;
      if (env.commandKey?.(e)) return;
      if (env.mentionKey?.(e)) return;
      if (c.historyKey(e)) return;
      const send = sendKey(e, { mac: env.mac(), touch: env.touch() });
      if (send) { e.preventDefault(); sendOther = send === "other"; env.form()?.requestSubmit(); }
    },

    /**
     * (Stage 12.4x, D641) Backspace with the caret right after a token of the draft's files (no selection, no modifier),
     * Delete right before one: the whole token goes at once (its file off: the input event's followTokens), as a
     * browser edit where it can (the undo brings it back). A touch keyboard's Backspace that is no key event (keyCode
     * 229, "Unidentified") comes as beforeinput: tokenInput.
     */
    tokenKey(e: KeyboardEvent): boolean {
      if ((e.key !== "Backspace" && e.key !== "Delete") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
      const r = c.tokenAtCaret(e.key === "Backspace");
      if (!r) return false;
      e.preventDefault();
      c.deleteToken(r[0], r[1], true);
      return true;
    },
    tokenInput(e: InputEvent) {
      if (e.isComposing || (e.inputType !== "deleteContentBackward" && e.inputType !== "deleteContentForward")) return;
      const r = c.tokenAtCaret(e.inputType === "deleteContentBackward");
      if (!r) return;
      e.preventDefault();
      c.deleteToken(r[0], r[1], false); // (an edit inside beforeinput: by hand)
    },
    /** The draft's token that ends at the caret (back) or starts there: its range. */
    tokenAtCaret(back: boolean): [number, number] | null {
      const el = box(), id = sid(), A = env.attachments?.();
      if (!el || !id || !A || el.readOnly || el.selectionStart !== el.selectionEnd) return null;
      const at = el.selectionStart, have = new Set(A.list(id).map((a) => a.token));
      for (const m of el.value.matchAll(TOKEN_RE)) {
        const s = m.index!, end = s + m[0].length;
        if (have.has(m[0]) && (back ? end === at : s === at)) return [s, end];
      }
      return null;
    },
    deleteToken(s: number, end: number, edit: boolean) {
      const el = box()!;
      el.setSelectionRange(s, end);
      let done = false;
      if (edit && el.ownerDocument.activeElement === el) { try { done = el.ownerDocument.execCommand("delete"); } catch {} }
      if (!done || el.selectionStart !== el.selectionEnd) {
        el.setRangeText("", s, end, "end");
        el.setSelectionRange(s, s);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },

    // ---- pastes: files (screenshots) are attachments; a long text goes in as a token. When the clipboard also has text
    // (an office app adds a picture of it), the text is pasted as usual too.
    paste(e: ClipboardEvent) {
      const files = [...((e.clipboardData && e.clipboardData.files) || [])];
      const v = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
      if (files.length) { if (!v) e.preventDefault(); void env.attachments?.()?.add(files, true); }
      if (v && isLongPaste(v)) { e.preventDefault(); c.insertPaste(v); }
    },
    /** A long paste in as "[Pasted #n: …]" at the caret; its text kept (pastesOf) until the message is sent. */
    insertPaste(v: string) {
      const el = box();
      if (!el || el.readOnly) return; // a message on its way (Stage 4.6b): the box holds still
      const have = pastesOf(sid()), n = nextPasteId(have);
      c.setPastes(sid(), { ...have, [n]: v });
      const label = pasteLabel(n, v);
      // insertText keeps the browser's undo; where it is not supported, setRangeText and the input event by hand
      let done = false;
      try { done = document.execCommand("insertText", false, label); } catch {}
      if (!done || !el.value.includes(label)) {
        el.setRangeText(label, el.selectionStart, el.selectionEnd, "end");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },

    // ---- the notice line above the composer: an error (red) by default, kind "info" for a neutral note. msg may be a
    // function returning the text (drawn again after a language switch); action {label, run}: a link button after it.
    notice(msg: Msg, kind?: string, action?: NoticeAction | null) {
      set({ notice: { msg: msg || "", kind, action: msg && action ? action : null } });
    },
    /** notice("") for a send or a command: an expired sign-in's notice stays while its provider is still marked. */
    clearNotice() { if (!env.keepNotice?.(get().notice.action)) c.notice(""); },

    // ---- the send mode (Stage 3.8b, D145): steer / followUp remembered; Interrupt one use, never remembered
    setBusyMode(m: string) {
      if (m === "interrupt") { c.setInterrupt(!get().sendInterrupt); return; } // (a second press puts it back)
      if (m !== "steer" && m !== "followUp") return;
      set({ busyMode: m, sendInterrupt: false });
      try { env.storage()?.setItem(MODE_KEY, m); } catch {}
      env.modeChanged?.();
    },
    setInterrupt(on: boolean) { if (get().sendInterrupt !== on) set({ sendInterrupt: on }); },
    /** What a message sent now does while the agent works (POST /messages whenBusy). */
    sendMode(): string { return get().sendInterrupt ? "interrupt" : get().busyMode; },
    /** The remembered mode at load. */
    loadMode() { try { const m = env.storage()?.getItem(MODE_KEY); if (m === "steer" || m === "followUp") set({ busyMode: m }); } catch {} },

    /**
     * Put words and files into session `id`'s composer (Stage 4.1g, D195; 4.1h): the words above what is typed there,
     * on a line of their own, the caret at their end; the files (env.putAtts). A recall gives way to the typed draft
     * first. Another session: its parked text and stored draft get the words. (Stage 4.9d, D248) That session's message
     * on its way: it waits for that send to end (the send puts it, in order).
     */
    put(id: string, put: Put = {}) {
      const hold = get().hold;
      if (hold && hold.sid === id) { putsWaiting.push({ sid: id, put }); return; }
      if (put?.tokens) { // (Stage 12.4w, D641) files added while a message was on its way: those not taken off since
        const have = new Set((env.attachments?.()?.list(id) ?? []).map((a) => a.token));
        const kept = put.tokens.filter((t) => have.has(t));
        if (!kept.length) return;
        put = { ...put, text: kept.join(" ") };
      }
      const { text: words0 = "", attachments = [] } = put || {};
      const x: CX = { phase: "put", sid: id, text: String(words0 || "") };
      env.emit("composeText", x); // (Stage 4.1h: a quote reply's passage back into its strip)
      // (Stage 12.4p) the files' tokens: one the draft had renamed in the words, one they lacked after them
      const toks = env.attachments?.()?.put(id, Array.isArray(attachments) ? attachments : []);
      let words = renameTokens(String(x.text || ""), toks ? toks.renames : {});
      if (toks && toks.added.length) words = words ? `${words} ${toks.added.join(" ")}` : toks.added.join(" ");
      const join = (old: string) => (words && old ? `${words}\n${old}` : words || old);
      if (id !== sid()) {
        const v = join(texts.get(id) ?? readDraft(env.storage(), id));
        texts.set(id, v);
        writeDraft(env.storage(), id, v);
        return;
      }
      const el = box();
      const base = c.draft();
      set({ browsing: null });
      if (el) {
        el.value = join(base);
        c.reattach(); // (Stage 12.4w) a box that lost the draft's tokens gets them back
        el.setSelectionRange(words.length, words.length);
      }
      c.autosize();
      c.sync();
      c.scheduleDraft();
      el?.focus();
    },

    /** The next submit is the other way (the e2e and PiP-less tests set it as the keys do). */
    sendOtherNext(on: boolean) { sendOther = on; },
    /**
     * The form's submit: a "submit" hook may take the text (slash commands); else the message, with its pastes put back
     * and what the "composeText" handlers make of it, to the open session (one made for it first). Nothing is cleared
     * until the server took it; meanwhile the box holds still and a put waits.
     */
    async submit() {
      const other = sendOther; // (taken at once: a later send is a plain one)
      sendOther = false;
      const v0 = value();
      const took = env.first("submit", { value: v0, full: expandPastes(v0, pastesOf(sid())) });
      if (took) { await took; return; }
      env.closeCommands?.(); // a template / skill typed out ("/review"): a message, sent as typed (the server expands it)
      const stillSending = c.stillSending;
      if (get().sending) { c.notice(stillSending, "info"); return; } // (Stage 4.9r) not sent: say so (the box keeps it)
      if (!env.gate().ready) {
        await env.refreshMe().catch(() => {}); // another tab or device may have configured it since
        if (!env.gate().ready) { c.notice(() => env.blockText(), "info"); return; }
      }
      // the first attachment may be creating the session right now: wait for it, so the text and the files go there
      const making = env.creating();
      if (!sid() && making) {
        try { await making; } catch { /* ensureSession below tries again */ }
        if (sid() && newKept) { c.notice(keptSay, "info"); return; } // (Stage 13.1h) one with its own draft opened meanwhile: that is not what was sent
      }
      if (get().sending) { c.notice(stillSending, "info"); return; } // another submit went first while this one waited
      // (Stage 12.4w, D641) every file goes with its token in the words (the bubble and the model's note line show it)
      const before = value();
      c.reattach();
      if (value() !== before) { c.autosize(); c.sync(); c.scheduleDraft(); }
      const v = value(), atts = env.attachments?.()?.list(sid()) ?? [];
      // what goes out: the box with its paste tokens replaced, then what the "composeText" handlers make of it
      const cx: CX = { phase: "send", sid: sid(), text: expandPastes(v, pastesOf(sid())), sent: [] };
      env.emit("composeText", cx);
      const full = cx.text;
      if (atts.some((a) => a.status === "reading" || a.status === "uploading")) { c.notice(() => env.t("send.waitUpload")); return; }
      if (atts.some((a) => a.status === "error")) { c.notice(() => env.t("send.fixFailed")); return; }
      const done = atts.filter((a) => a.status === "done");
      if (!v.trim() && !done.length) return;
      homeSend = !sid();
      set({ sending: true, hold: { sid: sid(), going: new Set(done.map((a) => a.key)) } }); // (Stage 4.6b) the box holds still
      c.sync();
      c.clearNotice();
      try {
        const id = sid() || await env.ensureSession(env.rawTitle(full.slice(0, 80)));
        set({ hold: { ...get().hold!, sid: id } });
        c.sync();
        const body: Record<string, unknown> = { text: full, whenBusy: other ? otherMode(c.sendMode()) : c.sendMode() };
        if (done.length) body.attachments = done.map((a) => ({ name: a.name, display: a.display, ...(a.token ? { token: a.token } : {}) }));
        // (Stage 4.9d, D248) one request id per message until it is known taken: the same message again after a lost
        // answer goes with the same id, which the server admits once
        const fp = sendFingerprint(["messages", body.text, body.attachments || [], body.whenBusy]);
        body.requestId = sendIdFor(env.storage(), id, fp, env.uuid);
        const res = await env.api(`/api/sessions/${id}/messages`, { method: "POST", body: JSON.stringify(body) });
        sendIdDrop(env.storage(), id, body.requestId); // taken (a refusal or no answer keeps it)
        if (body.whenBusy === "interrupt") c.setInterrupt(false); // one use (Stage 3.8b)
        const box2 = box();
        if (box2 && box2.value === v && sid() === id) { box2.value = ""; c.autosize(); set({ browsing: null }); } // cleared only after the server took it
        else if (texts.get(id) === v) texts.delete(id); // switched away meanwhile: the parked copy was sent, drop it
        if (newKept === v) { keptBack(); leftNew(v, true); } // (Stage 13.1h) sent from the home into one with its own draft
        // its stored draft goes too, unless more was typed into it meanwhile (the next debounced write stores that)
        if (id !== sid() || value() === "") {
          if (draftFor === id) { clear(draftTimer); draftFor = undefined; }
          writeDraft(env.storage(), id, id === sid() ? "" : texts.get(id) || "");
        }
        // the sent pastes go; a token typed again meanwhile keeps its own
        c.keepPastes(id, id === sid() ? c.draft() : texts.get(id) || "");
        rememberSent(env.storage(), full);
        // exactly the sent attachments leave the draft (files added meanwhile stay)
        if (done.length) env.attachments?.()?.sent(id, new Set(done.map((a) => a.key)));
        for (const f of cx.sent || []) f(id); // (Stage 4.1h) e.g. the quote strip empties
        if (res && res.images && res.images.skipped > 0 && !env.vision()) c.notice(() => env.t("send.imagesSkipped"), "info");
        env.sent?.(id);
      } catch (err) {
        const e = err as Err;
        // nothing is cleared: the text and the uploaded attachments stay in the draft for another try
        if (env.askedForProject(e)) { /* the folder picker asks for a project; the text stays for after it */ }
        else if (e.code === "provider_unconfigured" || e.code === "model_unavailable" || e.code === "needs_sign_in") {
          // changed meanwhile (another tab, a refresh that dropped the model, an expired sign-in): re-read the server's view
          const p = e.params || {};
          const why = () => e.code === "needs_sign_in" ? env.t("err.needs_sign_in") : e.code === "provider_unconfigured" ? (p.model ? env.t("err.provider_unconfigured") : env.t("send.noProvider"))
            : p.provider && p.provider !== "cliproxyapi" ? env.t("err.model_unavailable") : env.t("send.modelUnavailable", { model: p.model || env.t("model.none") });
          c.notice(() => env.t("send.kept", { message: why() }), "info");
          env.refreshMe().catch(() => {});
        } else c.notice(() => env.t("send.failed", { error: env.requestErrorText(e.code, e.message, e.params) }));
      } finally {
        homeSend = false;
        set({ sending: false, hold: null });
        c.sync();
        if (get().notice.msg === stillSending && !value().trim()) c.notice("");
        // (Stage 4.9d) what was put into its box meanwhile goes in now: after the sent words left it, or above the kept ones
        for (const w of putsWaiting.splice(0)) c.put(w.sid, w.put);
      }
      env.refreshSessions?.();
    },
    /** (Stage 4.9r) The notice of a submit while a message is still on its way (it goes when that send ends empty). */
    stillSending: () => env.t("send.stillSending"),

    /** Stop: the run (and a manual compaction still summarizing) ends; the queue is held (Stage 5.0d). */
    stop() {
      const id = sid();
      if (!id) return;
      // (cleared before the request: the state that ends the compaction may arrive before the abort answers)
      const waited = env.stopCompaction?.(id) ?? false;
      env.api(`/api/sessions/${id}/abort`, { method: "POST" }).then(() => {
        if (waited && id === sid()) c.notice(() => env.t("ctx.compactAborted"), "info");
      }, (err: Error) => { if (id === sid()) c.notice(() => env.t("stop.failed", { error: err.message })); });
    },
    // Esc twice within 1 s while the agent works stops it (and, like Stop, holds the queued messages). Never during IME
    // composition (Esc cancels the composition there) or key auto-repeat; an Esc a drawer, a menu or the search box took
    // (defaultPrevented) does not count. Idle: nothing.
    hideEscHint() { escAt = 0; clear(escTimer); if (get().escHint) set({ escHint: "" }); },
    escKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return;
      const s = session.getState();
      if (!s.busy || !s.sid || (env.escAllowed && !env.escAllowed())) return;
      const at = now();
      if (escAt && at - escAt <= ESC_MS) { e.preventDefault(); c.hideEscHint(); c.stop(); return; }
      escAt = at;
      const q = s.queuedCount;
      set({ escHint: q ? env.t("esc.hintQueue", { count: q }) : env.t("esc.hint") });
      clear(escTimer);
      escTimer = later(() => c.hideEscHint(), ESC_MS);
    },
  };
  // the session's moments the composer follows: idle ends an unused Interrupt (it is for the run it was chosen in) and
  // the Esc hint; another session (or none) too
  session.subscribe((s, p) => {
    if (s.sid !== p.sid) { c.hideEscHint(); c.setInterrupt(false); }
    if (s.busy !== p.busy && !s.busy) { c.hideEscHint(); c.setInterrupt(false); }
    if (s.sid !== p.sid) c.sync(); // (a hold is the session's: the box follows)
  });
  store.subscribe((s, p) => { if (s.atts !== p.atts) c.sync(); }); // (the chips changed: Send follows)
  return c;
}

export type Composer = ReturnType<typeof createComposer>;

const KEY = "__piaynPageComposer";
/** The page's one composer (app.js makes it with its env; the React part reads it with pageComposerOf). */
export function pageComposer(env: ComposerEnv, stores?: { composer: StoreApi<ComposerState>; session: StoreApi<SessionState> }): Composer {
  const g = globalThis as unknown as Record<string, Composer | undefined>;
  if (g[KEY]) return g[KEY]!;
  const s = stores ?? (g.__piaynPageStores as unknown as { composer: StoreApi<ComposerState>; session: StoreApi<SessionState> });
  return (g[KEY] = createComposer(s.composer, s.session, env));
}
/** The page's composer once app.js made it (a test sets its own with setPageComposer). */
export const pageComposerOf = (): Composer | undefined => (globalThis as unknown as Record<string, Composer | undefined>)[KEY];
export function setPageComposer(c: Composer | undefined): void { (globalThis as unknown as Record<string, Composer | undefined>)[KEY] = c; }
