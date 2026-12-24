// The page's composer and attachments (Stage 8.8i, D429; design 8.8 §2.3 P2a): was app.js's COMPOSER and ATTS (their env)
// and the one-line names the vanilla page calls (notice, clearNotice, stop, syncComposer, ...), with the composer's page
// listeners (the form's submit, the empty state's suggestions, Esc twice, the draft's flush on pagehide or hide). No React:
// web/core/early.ts puts pageComposerPart on window.PiaynLib (lib.js), and app.js takes the names from one call. The page
// has one (a globalThis key). The actions themselves: web/core/composer.ts and attachments.ts (D427); the box and the
// chips: web/features/composer. env: app.js's functions (new session, lists: P2b's), read when called.
import { pageStores } from "../stores.ts";
import { GONE_KEY } from "../home-draft.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { rawTitle } from "../../lib/core-sessions.ts";
import { pageComposer, type Composer } from "../composer.ts";
import { pageAttachments, type Attachments } from "../attachments.ts";
import { $, meMade, t } from "./me.ts";
import { callPort } from "../ports.ts";

export type PageComposerEnv = {
  api: (path: string, init?: RequestInit) => Promise<any>;
  uuid: () => string;
  first: (name: string, arg: unknown) => unknown;
  emit: (name: string, arg: unknown) => void;
  showLogin(): void;
  /** A Mac (the send keys), a touch screen, a phone's width (app.js's media queries). */
  mac(): boolean;
  touch(): boolean;
  mobile(): boolean;
  /** The new session a first message or file makes (app.js ensureSession, its promise while it is made). */
  creating(): Promise<unknown> | null;
  ensureSession(title?: string, ask?: unknown): Promise<string>;
  askedForProject(err: unknown): boolean;
  refreshSessions(): void;
};

export type PageComposer = ReturnType<typeof makeComposer>;

const KEY = "__piaynPageComposerPart";
const g = () => globalThis as unknown as Record<string, any>;
/** The page's one (made by app.js, after pageMe; a second call returns the same one). */
export function pageComposerPart(env: PageComposerEnv): PageComposer {
  return (g()[KEY] ??= makeComposer(env));
}
/** The page's one once app.js made it. */
export function composerMade(): PageComposer | undefined { return g()[KEY]; }
/** Test only: forget the page's one (and the composer and attachments it made). */
export function resetPageComposer(): void { delete g()[KEY]; delete g().__piaynPageComposer; delete g().__piaynPageAttachments; }


function makeComposer(env: PageComposerEnv) {
  const stores = pageStores();
  const M = meMade()!; // (made first: app.js calls pageMe before this)
  /** localStorage, or null where the browser refuses it. */
  const store = (): Storage | null => { try { return localStorage; } catch { return null; } };
  const tabStore = (): Storage | null => { try { return sessionStorage; } catch { return null; } };
  // The composer's @ popup (Stage 8.7b: web/features/composer/mentions.ts) and its / popup (Stage 8.7c,
  // web/features/composer/commands.ts): what the composer's keys call
  const closeMention = () => { callPort("mentionClose"); };
  const updateMention = () => { callPort("mentionUpdate"); };
  const mentionKey = (e: KeyboardEvent) => !!callPort("mentionKey", e);
  const closeCommands = () => { callPort("commandsClose"); };
  const updateCommands = () => !!callPort("commandsUpdate");
  const commandKey = (e: KeyboardEvent) => !!callPort("commandKey", e);
  // The composer (Stage 8.7a, D427): web/core/composer.ts's actions over the `composer` store (what each session's box
  // holds, drafts and history, long pastes, the keys, the send and its hold, Stop and Esc twice, the busy mode, the notice
  // line), its box drawn by web/features/composer (#text, uncontrolled: the page reads it through the `text` accessor).
  // Busy input (busyMode, store-backed): what a message sent while the agent works does ("steer": placed after the current
  // tool round, "followUp": after the answer ends; remembered); Interrupt (Stage 3.8b, D145; sendInterrupt): the next one
  // stops the run first, one use.
  const COMPOSER: Composer = pageComposer({
    el: () => $("text"), form: () => $("form"), storage: store, tab: tabStore, t, mac: env.mac, touch: env.touch,
    commandKey: (e) => commandKey(e), mentionKey: (e) => mentionKey(e),
    popupShown: () => !!stores.composer.getState().mention || !!stores.composer.getState().cmd, closePopups: () => { closeMention(); closeCommands(); },
    closeCommands, typed: updateMention,
    gate: () => { const ready = M.s.providerReady; $("attach").disabled = !ready; return { ready, blocked: ready ? "" : M.blockText() }; },
    sessionSent: () => [...$("col").querySelectorAll(".msg-user:not(.queued)")].map((n: any) => n.__text || ""), // (oldest first; queued ones are not sent yet)
    keepNotice: M.keepNotice, first: env.first, emit: env.emit, refreshMe: M.refreshMe, blockText: M.blockText, creating: env.creating,
    ensureSession: env.ensureSession, rawTitle, attachments: () => ATTS as any, api: env.api, uuid: env.uuid, requestErrorText,
    askedForProject: env.askedForProject, vision: () => M.s.vision,
    sent: (sid) => { stores.session.setState({ stick: true } as any); if (sid === stores.session.getState().sid) M.refreshSessionModel(); }, refreshSessions: env.refreshSessions,
    stopCompaction: (id) => callPort("stopCompaction", id) as boolean, // (web/features/ctx, Stage 8.7e)
    escAllowed: () => !$("app").hidden && (stores.ui.getState() as any).page !== "settings" && !(stores.ui.getState() as any).picker && !document.body.classList.contains("drawer-open"),
  });
  COMPOSER.loadMode();
  // Attachments (Stage 8.7b: web/core/attachments.ts over the composer store, its chips web/features/composer's): per-session
  // drafts in memory, the server's limits from /api/me. ATTS.install (the paperclip, drag and drop): the React part.
  const ATTS: Attachments = pageAttachments({
    t, storage: store, notice: (msg, kind) => notice(msg, kind), ready: () => M.s.providerReady, uploadMax: () => M.s.uploadMax,
    ensureSession: env.ensureSession, askedForProject: env.askedForProject, showLogin: env.showLogin, api: env.api,
    focusBox: () => { if (!env.mobile()) $("text").focus(); }, appShown: () => !$("app").hidden, form: () => $("form"),
    // (Stage 12.4p, D639) the files' tokens in the box's text
    insertTokens: (id, tokens) => COMPOSER.insertTokens(id, tokens), tokenRemoved: (id, token) => COMPOSER.removeToken(id, token),
  });
  /** Files for the open session's next message (a paste, a drop, the paperclip, the folder picker's Open; the e2e). */
  const addFiles = (files: File[], pasted?: boolean) => ATTS.add(files, !!pasted);

  // The names the vanilla parts still call (web/core/composer.ts's)
  // The box: textarea#text, drawn by the React part before boot (null on a page without the module bundle)
  Object.defineProperty(window, "text", { get: () => $("text"), configurable: true });
  // The composer's own functions (none reads `this`): syncComposer, the box's words and the send's conditions into its
  // store (the provider's here: COMPOSER's env gate); notice, the line above the composer: an error (red) by default, kind
  // "info" for a neutral note, msg a text or a function returning it (drawn again after a language switch), action
  // {label: () => text, run} a link button after it (the expired sign-in's "Open Providers", Stage 2.5l); clearNotice,
  // notice("") for a send or a command (an expired sign-in's notice stays while its provider is still marked).
  const { sync: syncComposer, setBusyMode, notice, clearNotice, stop, hideEscHint } = COMPOSER;
  const noticeNow = () => stores.composer.getState().notice as any;
  addEventListener("pagehide", COMPOSER.hide);
  addEventListener("pageshow", COMPOSER.newGone); // (back from the browser's page cache: the "storage" events meanwhile were not heard)
  addEventListener("storage", (e) => { if (e.key === GONE_KEY) COMPOSER.newGone(); }); // (another tab's)
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") COMPOSER.hide(); });
  /** The form's submit: a "submit" hook's (slash commands, !cmd) or the message (web/core/composer.ts submit). */
  $("form").onsubmit = (e: Event) => { e.preventDefault(); return COMPOSER.submit(); };
  // Esc twice within 1 s while the agent works stops it (web/core/composer.ts escKey: never while an IME composes)
  addEventListener("keydown", (e) => COMPOSER.escKey(e));

  return {
    COMPOSER, ATTS, store, addFiles, closeCommands, updateCommands, syncComposer, setBusyMode, notice, noticeNow, clearNotice, stop, hideEscHint,
  };
}
