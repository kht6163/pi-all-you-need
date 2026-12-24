// The composer's attachments (Stage 8.7b; was public/app.d/attachments.js, Stage 2.4–4.6b, D213): the attach button,
// pasted files and drag and drop. Each file is uploaded at once (one at a time per tab) into
// <project>/.piayn/uploads/<session>/ (POST /uploads, JSON + base64: the global application/json rule stays), and the
// next message references the uploaded ones. Drafts are per session and in memory; a failed send keeps them. Removing a
// chip only removes it from the draft: the file stays in the project (there is no delete route). Since Stage 4.6b a
// session's finished uploads are kept with its stored draft (lib writeAttached: piayn.attached.<sid>, references only),
// so a reload keeps them; after the reload the session's first state puts back those the server still has and its
// messages do not show as sent or queued (lib attachedBack), before the chips added since.
// No React: app.js makes the page's one (PiaynLib.pageAttachments(env), before the module bundle: the composer's send
// and paste and PiP's images call it at once); the chips are web/features/composer's, drawn from the `composer` store's
// `atts` (copies made at each change). An entry is changed in place by its upload (PiP's own list of entries polls
// them). A test makes its own with createAttachments.
import type { StoreApi } from "zustand/vanilla";
import type { AttView, ComposerState, SessionState } from "./stores";
import { readAttached, writeAttached } from "../lib/core-composer.ts";
import { RETRYABLE, formatBytes, pasteName, requestErrorText, uploadErrorText } from "../lib/core-errors.ts";
import { kindOfType, nextNumber, tokenOf, type TokenKind } from "./att-tokens.ts";
import { chunk, unsaved } from "./chunk.ts";

/** (Stage 12.4p, D639) What put() made of the tokens of the files it put back: renamed (one the draft had), new (none). */
export type PutTokens = { renames: Record<string, string>; added: string[] };

/** An attachment of a draft: PiP's images are the same shape (they go through the same upload queue). */
export type Att = {
  key: number; sid: string; file: File | null; uploadName: string; display: string; size: number;
  status: AttView["status"]; progress: number; name?: string; image?: boolean; code?: string; detail?: string;
  xhr?: XMLHttpRequest | null; removed?: boolean;
  /** (Stage 12.4p, D639) Its token in the draft's text (web/core/att-tokens.ts). */
  token?: string; [k: string]: unknown;
};

export type AttachmentsEnv = {
  t: (key: string, params?: Record<string, unknown>) => string;
  storage: () => Storage | null;
  notice: (msg: string | (() => string), kind?: string) => void;
  /** A provider is configured (no files without one). */
  ready: () => boolean;
  uploadMax: () => number;
  /** The open session, or one made for these files (the folder picker may ask for a project and keep them). */
  ensureSession: (title: string | undefined, ask: { files: File[]; pasted: boolean }) => Promise<string>;
  askedForProject: (err: unknown) => boolean;
  showLogin: () => void;
  api: (path: string) => Promise<any>;
  /** After a chip's Remove (not on a phone: its keyboard would open). */
  focusBox?: () => void;
  /** The app shows (a drop over the login card does nothing). */
  appShown?: () => boolean;
  form?: () => HTMLElement | null;
  /** Test only: the XHR to upload with. */
  xhr?: () => XMLHttpRequest;
  /** (Stage 12.4p, D639) New files' tokens into session `id`'s text (the composer: at the caret). */
  insertTokens?: (id: string, tokens: string[]) => void;
  /** (Stage 12.4p) A file taken off by its Remove: its token leaves session `id`'s text. */
  tokenRemoved?: (id: string, token: string) => void;
};

/** At most this many files per message (the server's limit too). */
export const MAX_ATTACH = 10;

/** A chip's second line: reading, uploading n %, its size, or what went wrong. */
export function attMeta(a: Pick<Att, "status" | "code" | "detail" | "progress" | "size">, t: AttachmentsEnv["t"]): string {
  if (a.status === "error") return a.code === "login" ? t("att.loginRequired") : uploadErrorText(a.code, a.detail);
  return a.status === "reading" ? t("att.reading") : a.status === "uploading" ? t("att.uploading", { percent: Math.round((a.progress || 0) * 100) }) : a.status === "done" ? formatBytes(a.size) : "";
}
/** Whether a failed upload can be tried again (its file is still here; a passing failure or a sign-in). */
export const canRetry = (a: Pick<Att, "file" | "code">): boolean => !!a.file && (RETRYABLE.has(a.code ?? "") || a.code === "login");

export function createAttachments(store: StoreApi<ComposerState>, session: StoreApi<SessionState>, env: AttachmentsEnv) {
  const sid = () => session.getState().sid;
  const drafts = new Map<string, Att[]>(); // session id -> its draft's entries
  const keptChecked = new Set<string>(); // sessions whose stored references this load has put back (or had none)
  const keptWaiting = new Map<string, any[]>(); // session id -> stored references read before they were put back
  // (Stage 12.4p) session id -> uploaded files whose token was deleted from its text: an undo that brings the token back
  // brings them back (they hold their numbers until the draft is sent)
  const gone = new Map<string, Att[]>();
  let attKey = 0, chain: Promise<unknown> = Promise.resolve();
  const queued = new Set<Att>(); // (Stage 13.1i) every file given to the queue until it is uploaded or taken off (a failed one waits for its Retry)
  unsaved.add(() => { for (const a of queued) if (a.removed || a.status === "done") queued.delete(a); return queued.size > 0; });
  const listOf = (id: string) => { let l = drafts.get(id); if (!l) drafts.set(id, (l = [])); return l; };
  const view = (a: Att): AttView => ({
    key: a.key, sid: a.sid, display: a.display, size: a.size, status: a.status, progress: a.progress, name: a.name, image: a.image,
    code: a.code, detail: a.detail, retry: a.status === "error" && canRetry(a), token: a.token,
  });
  /** The next token of `kind` in session `id`'s draft (its files and those whose token was deleted). */
  const nextToken = (id: string, kind: TokenKind) => tokenOf(kind, nextNumber(kind, [...c.list(id), ...(gone.get(id) || [])].map((a) => a.token)));
  const taken = (id: string, tok: string) => c.list(id).some((a) => a.token === tok) || (gone.get(id) || []).some((a) => a.token === tok);
  const c = {
    /** Session `id`'s draft (the entries themselves). */
    list: (id: string | null | undefined): Att[] => (id && drafts.get(id)) || [],
    /** The open session's chips into the store. */
    show() { store.setState({ atts: c.list(sid()).map(view) }); },
    /** Session `id`'s draft changed: stored, and the chips when it is the open one. */
    touched(id: string) { c.keep(id); if (id === sid()) c.show(); },
    /** Session `id`'s finished uploads with its stored draft (a stored list not put back yet stays with them). */
    keep(id: string | null | undefined) {
      if (!id) return;
      if (!keptChecked.has(id) && !keptWaiting.has(id)) keptWaiting.set(id, readAttached(env.storage(), id));
      const done = c.list(id).filter((a) => a.status === "done"), names = new Set(done.map((a) => a.name));
      writeAttached(env.storage(), id, [...(keptWaiting.get(id) || []).filter((a: any) => !names.has(a.name)), ...done]);
    },
    nextKey: () => ++attKey,
    /** Files for the open session's next message (one is made first when none is open); pasted: named by time. */
    async add(files: File[], pasted: boolean) {
      if (!files.length) return;
      if (!env.ready()) { env.notice(() => env.t("att.noProvider"), "info"); return; }
      let id: string;
      // no project yet: the files wait in the picker and are attached after Open starts the session
      try { id = await env.ensureSession(undefined, { files, pasted }); }
      catch (err) {
        const e = err as { code?: string; message?: string; params?: unknown };
        if (!env.askedForProject(err)) env.notice(() => env.t("att.sessionFailed", { error: requestErrorText(e.code, e.message, e.params) }));
        return;
      }
      const list = listOf(id), tokens: string[] = [];
      for (const file of files) {
        if (list.length >= MAX_ATTACH) { env.notice(() => uploadErrorText("too_many_attachments")); break; }
        const name = pasted ? pasteName(file.name, file.type, new Date()) : file.name || "file";
        const a: Att = { key: ++attKey, sid: id, file, uploadName: name, display: name, size: file.size, status: "reading", progress: 0, token: nextToken(id, kindOfType(file.type)) };
        list.push(a);
        tokens.push(a.token!);
        if (file.size > env.uploadMax()) { Object.assign(a, { status: "error", code: "too_large", file: null }); continue; }
        c.enqueue(id, a);
      }
      c.touched(id);
      if (tokens.length) env.insertTokens?.(id, tokens);
    },
    /**
     * (Stage 4.1g, D195) Files put back into session `id`'s draft (a queued message taken back to edit: already
     * uploaded to `id`, [{name, display, size, image, token}]) after the chips there, a name already there once, at most
     * MAX_ATTACH. (Stage 12.4p) Each keeps its token unless the draft has it (then the next one: `renames`, for the words
     * that come with them); one without a token gets one (`added`: the words do not hold it).
     */
    put(id: string, attachments: unknown[]): PutTokens {
      const list = listOf(id), out: PutTokens = { renames: {}, added: [] };
      for (const x of Array.isArray(attachments) ? attachments : []) {
        const a = x as Record<string, unknown>;
        if (!a || typeof a.name !== "string" || list.some((b) => b.name === a.name)) continue;
        if (list.length >= MAX_ATTACH) { env.notice(() => uploadErrorText("too_many_attachments")); break; }
        const display = String(a.display || a.name);
        const token = c.tokenFor(id, a.token, a.image === true, out);
        list.push({ key: ++attKey, sid: id, file: null, uploadName: display, display, size: Number(a.size) || 0, status: "done", progress: 1, name: a.name, image: a.image === true, token });
      }
      c.touched(id);
      return out;
    },
    /** A file coming back into session `id`'s draft: its own token when it is free there, else the next one (put's rule). */
    tokenFor(id: string, want: unknown, image: boolean, out: PutTokens): string {
      const ok = typeof want === "string" && /^\[(Image|File)#[1-9]\d{0,2}\]$/.test(want);
      if (ok && !taken(id, want)) return want;
      const tok = nextToken(id, ok ? (want.slice(1, 6) === "Image" ? "Image" : "File") : image ? "Image" : "File");
      if (ok) out.renames[want] = tok; else out.added.push(tok);
      return tok;
    },
    /**
     * (Stage 12.4w, D641) Words not the draft's own came into session `id`'s box (a recalled text) holding `clash`, tokens
     * of its files: those files take the next numbers free of the draft, the files kept aside and `avoid` (the words'
     * tokens). Old token -> new (the composer renames the kept draft's words with it).
     */
    renumber(id: string, clash: string[], avoid: string[]): Record<string, string> {
      const map: Record<string, string> = {};
      for (const a of c.list(id)) {
        if (!a.token || !clash.includes(a.token)) continue;
        const kind: TokenKind = a.token.slice(1, 6) === "Image" ? "Image" : "File";
        const tok = tokenOf(kind, nextNumber(kind, [...c.list(id), ...(gone.get(id) || [])].map((b) => b.token).concat(avoid)));
        map[a.token] = tok;
        a.token = tok;
      }
      if (Object.keys(map).length) c.touched(id);
      return map;
    },
    /**
     * (Stage 12.4p, D639) The person deleted these tokens from session `id`'s text: their files leave the draft (an upload
     * is called off; an uploaded one is kept aside, `tokensBack` brings it back with its token). Not while they go with a
     * message (the box holds still then). (Their code: ./att-later.ts.)
     */
    tokensGone(id: string, tokens: string[]): Promise<void> { return chunk(import("./att-later.ts")).then((m) => m.tokensGone(id, tokens, store, c, gone)); },
    /** These tokens came back into session `id`'s text (an undo): the files kept aside for them return. */
    tokensBack(id: string, tokens: string[]): Promise<void> { return chunk(import("./att-later.ts")).then((m) => m.tokensBack(id, tokens, c, gone)); },
    /** Exactly the sent attachments leave session `id`'s draft (files added meanwhile stay). */
    sent(id: string, keys: ReadonlySet<number>) {
      drafts.set(id, c.list(id).filter((a) => !keys.has(a.key)));
      gone.delete(id); // (their numbers free again: a new draft counts from 1)
      c.touched(id);
    },
    /** A chip's Remove: off the draft, its upload called off (not while it goes with a message, Stage 4.6b). */
    remove(key: number) {
      const id = sid(), hold = store.getState().hold;
      if (!id || (hold && hold.going.has(key))) return;
      const list = c.list(id), i = list.findIndex((a) => a.key === key);
      if (i < 0) return;
      const a = list[i]!;
      a.removed = true;
      a.xhr?.abort();
      list.splice(i, 1);
      c.touched(id);
      if (a.token) env.tokenRemoved?.(id, a.token); // (Stage 12.4p) its token leaves the text
      env.focusBox?.();
    },
    /** A failed chip's Retry: its upload queued again. */
    retry(key: number) {
      const id = sid(), a = c.list(id).find((x) => x.key === key);
      if (!id || !a || !canRetry(a)) return;
      Object.assign(a, { status: "reading", code: undefined, detail: undefined, progress: 0 });
      c.enqueue(id, a);
      c.touched(id);
    },
    /** A session deleted: its uploads called off (the files stay in the project folder) and its stored references go. */
    forget(id: string) {
      for (const a of drafts.get(id) || []) { a.removed = true; a.xhr?.abort(); }
      drafts.delete(id); gone.delete(id);
      keptWaiting.delete(id); keptChecked.delete(id);
      writeAttached(env.storage(), id, []);
      if (id === sid()) c.show();
    },
    /** The open session's first state since the load: its stored references back as chips (those still there). */
    // (Stage 12.4p) its code a lazy chunk (./att-later.ts): it waits for the server's answer anyway
    restore(state: { items?: unknown[] } | null): Promise<void> {
      return chunk(import("./att-later.ts")).then((m) => m.restore(state, { env, sid, keptChecked, keptWaiting, listOf, nextKey: c.nextKey, tokenFor: c.tokenFor, touched: c.touched }));
    },
    /** Uploads `a` after the ones before it (one at a time per tab; PiP's images too: `after` follows its changes). */
    // (Stage 12.4p) the upload's code is a lazy chunk (./att-later.ts), fetched with the first file
    enqueue(id: string, a: Att, after: () => void = () => c.touched(id)) {
      queued.add(a);
      chain = chain.then(() => chunk(import("./att-later.ts")).then((m) => m.upload(id, a, after, { env, show: () => { if (id === sid()) c.show(); } }))).catch(() => {});
    },
    /** The paperclip, the file input and drag and drop anywhere in the window (a drop that misses the composer must never navigate to the file). */
    install(doc: Document = document) {
      const $ = (id: string) => doc.getElementById(id);
      const input = $("file-input") as HTMLInputElement | null;
      const attach = $("attach");
      if (attach && input) attach.addEventListener("click", () => input.click());
      input?.addEventListener("change", () => { const files = [...(input.files || [])]; input.value = ""; void c.add(files, false); });
      const shown = () => env.appShown?.() ?? true;
      const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
      const win = doc.defaultView!;
      win.addEventListener("dragover", (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer!.dropEffect = shown() ? "copy" : "none";
        if (shown()) env.form?.()?.classList.add("dragover");
      });
      win.addEventListener("dragleave", (e) => { const r = e.relatedTarget as Node | null; if (!r || !doc.documentElement.contains(r)) env.form?.()?.classList.remove("dragover"); });
      win.addEventListener("drop", (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        env.form?.()?.classList.remove("dragover");
        if (shown()) void c.add([...e.dataTransfer!.files], false);
      });
    },
  };
  // another session (or none): its chips
  session.subscribe((s, p) => { if (s.sid !== p.sid) c.show(); });
  return c;
}

export type Attachments = ReturnType<typeof createAttachments>;

const KEY = "__piaynPageAttachments";
/** The page's one (app.js makes it with its env; the React parts read it with pageAttachmentsOf). */
export function pageAttachments(env: AttachmentsEnv, stores?: { composer: StoreApi<ComposerState>; session: StoreApi<SessionState> }): Attachments {
  const g = globalThis as unknown as Record<string, Attachments | undefined>;
  if (g[KEY]) return g[KEY]!;
  const s = stores ?? (g.__piaynPageStores as unknown as { composer: StoreApi<ComposerState>; session: StoreApi<SessionState> });
  return (g[KEY] = createAttachments(s.composer, s.session, env));
}
export const pageAttachmentsOf = (): Attachments | undefined => (globalThis as unknown as Record<string, Attachments | undefined>)[KEY];
export function setPageAttachments(a: Attachments | undefined): void { (globalThis as unknown as Record<string, Attachments | undefined>)[KEY] = a; }
