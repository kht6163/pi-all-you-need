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
import { attachedBack, readAttached, writeAttached } from "../lib/core-composer.ts";
import { RETRYABLE, formatBytes, pasteName, requestErrorText, uploadErrorText } from "../lib/core-errors.ts";
/** (Stage 8.8v) The web/lib names this part reads (env.lib, a test's, stands in for it). */
const LIB: Record<string, any> = { RETRYABLE, attachedBack, formatBytes, pasteName, readAttached, requestErrorText, uploadErrorText, writeAttached };

/** An attachment of a draft: PiP's images are the same shape (they go through the same upload queue). */
export type Att = {
  key: number; sid: string; file: File | null; uploadName: string; display: string; size: number;
  status: AttView["status"]; progress: number; name?: string; image?: boolean; code?: string; detail?: string;
  xhr?: XMLHttpRequest | null; removed?: boolean; [k: string]: unknown;
};

export type AttachmentsEnv = {
  t: (key: string, params?: Record<string, unknown>) => string;
  /** web/lib; default its named imports, LIB (Stage 8.8v). */
  lib?: () => Record<string, any>;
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
};

/** At most this many files per message (the server's limit too). */
export const MAX_ATTACH = 10;

const lib = (env: { lib?: () => Record<string, any> }) => (env.lib ? env.lib() : LIB) as Record<string, any>;

/** A chip's second line: reading, uploading n %, its size, or what went wrong. */
export function attMeta(a: Pick<Att, "status" | "code" | "detail" | "progress" | "size">, t: AttachmentsEnv["t"], L: Record<string, any> = LIB): string {
  if (a.status === "error") return a.code === "login" ? t("att.loginRequired") : L.uploadErrorText(a.code, a.detail);
  return a.status === "reading" ? t("att.reading") : a.status === "uploading" ? t("att.uploading", { percent: Math.round((a.progress || 0) * 100) }) : a.status === "done" ? L.formatBytes(a.size) : "";
}
/** Whether a failed upload can be tried again (its file is still here; a passing failure or a sign-in). */
export const canRetry = (a: Pick<Att, "file" | "code">, L: Record<string, any> = LIB): boolean => !!a.file && (L.RETRYABLE.has(a.code) || a.code === "login");

export function createAttachments(store: StoreApi<ComposerState>, session: StoreApi<SessionState>, env: AttachmentsEnv) {
  const L = () => lib(env);
  const sid = () => session.getState().sid;
  const drafts = new Map<string, Att[]>(); // session id -> its draft's entries
  const keptChecked = new Set<string>(); // sessions whose stored references this load has put back (or had none)
  const keptWaiting = new Map<string, any[]>(); // session id -> stored references read before they were put back
  let attKey = 0, chain: Promise<unknown> = Promise.resolve();
  const listOf = (id: string) => { let l = drafts.get(id); if (!l) drafts.set(id, (l = [])); return l; };
  const view = (a: Att): AttView => ({
    key: a.key, sid: a.sid, display: a.display, size: a.size, status: a.status, progress: a.progress, name: a.name, image: a.image,
    code: a.code, detail: a.detail, retry: a.status === "error" && canRetry(a, L()),
  });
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
      if (!keptChecked.has(id) && !keptWaiting.has(id)) keptWaiting.set(id, L().readAttached(env.storage(), id));
      const done = c.list(id).filter((a) => a.status === "done"), names = new Set(done.map((a) => a.name));
      L().writeAttached(env.storage(), id, [...(keptWaiting.get(id) || []).filter((a: any) => !names.has(a.name)), ...done]);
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
        if (!env.askedForProject(err)) env.notice(() => env.t("att.sessionFailed", { error: L().requestErrorText(e.code, e.message, e.params) }));
        return;
      }
      const list = listOf(id);
      for (const file of files) {
        if (list.length >= MAX_ATTACH) { env.notice(() => L().uploadErrorText("too_many_attachments")); break; }
        const name = pasted ? L().pasteName(file.name, file.type, new Date()) : file.name || "file";
        const a: Att = { key: ++attKey, sid: id, file, uploadName: name, display: name, size: file.size, status: "reading", progress: 0 };
        list.push(a);
        if (file.size > env.uploadMax()) { Object.assign(a, { status: "error", code: "too_large", file: null }); continue; }
        c.enqueue(id, a);
      }
      c.touched(id);
    },
    /**
     * (Stage 4.1g, D195) Files put back into session `id`'s draft (a queued message taken back to edit: already
     * uploaded to `id`, [{name, display, size, image}]) after the chips there, a name already there once, at most MAX_ATTACH.
     */
    put(id: string, attachments: unknown[]) {
      const list = listOf(id);
      for (const x of Array.isArray(attachments) ? attachments : []) {
        const a = x as Record<string, unknown>;
        if (!a || typeof a.name !== "string" || list.some((b) => b.name === a.name)) continue;
        if (list.length >= MAX_ATTACH) { env.notice(() => L().uploadErrorText("too_many_attachments")); break; }
        const display = String(a.display || a.name);
        list.push({ key: ++attKey, sid: id, file: null, uploadName: display, display, size: Number(a.size) || 0, status: "done", progress: 1, name: a.name, image: a.image === true });
      }
      c.touched(id);
    },
    /** Exactly the sent attachments leave session `id`'s draft (files added meanwhile stay). */
    sent(id: string, keys: ReadonlySet<number>) {
      drafts.set(id, c.list(id).filter((a) => !keys.has(a.key)));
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
      env.focusBox?.();
    },
    /** A failed chip's Retry: its upload queued again. */
    retry(key: number) {
      const id = sid(), a = c.list(id).find((x) => x.key === key);
      if (!id || !a || !canRetry(a, L())) return;
      Object.assign(a, { status: "reading", code: undefined, detail: undefined, progress: 0 });
      c.enqueue(id, a);
      c.touched(id);
    },
    /** A session deleted: its uploads called off (the files stay in the project folder) and its stored references go. */
    forget(id: string) {
      for (const a of drafts.get(id) || []) { a.removed = true; a.xhr?.abort(); }
      drafts.delete(id);
      keptWaiting.delete(id); keptChecked.delete(id);
      L().writeAttached(env.storage(), id, []);
      if (id === sid()) c.show();
    },
    /** The open session's first state since the load: its stored references back as chips (those still there). */
    async restore(state: { items?: unknown[] } | null) {
      const id = sid();
      if (!id || keptChecked.has(id)) return;
      keptChecked.add(id);
      const kept = keptWaiting.get(id) || L().readAttached(env.storage(), id);
      if (!kept.length) { keptWaiting.delete(id); return; }
      keptWaiting.set(id, kept); // (a chip added meanwhile is stored with them)
      let files: unknown;
      try { ({ files } = await env.api(`/api/sessions/${id}/uploads?names=${kept.map((a: any) => a.name).join(",")}`)); }
      catch { keptChecked.delete(id); return; } // (the next state asks again; the stored list stays)
      if (!keptWaiting.has(id)) return; // forgotten meanwhile
      keptWaiting.delete(id);
      const list = listOf(id);
      const back = L().attachedBack(kept, state && state.items, files, id).filter((a: any) => !list.some((b) => b.name === a.name));
      list.unshift(...back.slice(0, Math.max(0, MAX_ATTACH - list.length)).map((a: any): Att => ({ key: ++attKey, sid: id, file: null, uploadName: a.display, display: a.display, size: a.size, status: "done", progress: 1, name: a.name, image: a.image })));
      c.touched(id);
    },
    /** Uploads `a` after the ones before it (one at a time per tab; PiP's images too: `after` follows its changes). */
    enqueue(id: string, a: Att, after: () => void = () => c.touched(id)) { chain = chain.then(() => upload(id, a, after)).catch(() => {}); },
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
  /** detail: the server's message, shown only for a code without a text of its own. */
  const fail = (a: Att, code: string, detail?: string) => { Object.assign(a, { status: "error", code, detail }); };
  function upload(id: string, a: Att, after: () => void): Promise<void> {
    return new Promise((resolve) => {
      if (a.removed || !a.file) { resolve(); return; }
      const fr = new FileReader();
      fr.onerror = () => { fail(a, "bad_data"); after(); resolve(); };
      fr.onload = () => {
        if (a.removed) { resolve(); return; }
        const r = String(fr.result || "");
        const data = r.slice(r.indexOf(",") + 1); // "data:<type>;base64,<data>"
        const xhr = env.xhr ? env.xhr() : new XMLHttpRequest(); // XHR, not fetch: upload progress. Same-origin POST: the browser sends Origin.
        a.xhr = xhr;
        a.status = "uploading";
        after();
        xhr.open("POST", `/api/sessions/${id}/uploads`);
        xhr.setRequestHeader("content-type", "application/json");
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) { a.progress = e.loaded / e.total; if (id === sid()) c.show(); } };
        xhr.onload = () => {
          a.xhr = null;
          let body: Record<string, any> = {};
          try { body = JSON.parse(xhr.responseText || "{}"); } catch {}
          if (xhr.status === 201 && body.name) Object.assign(a, { status: "done", name: body.name, display: body.display || a.display, size: body.size, image: !!body.image, file: null });
          else if (xhr.status === 401) { fail(a, "login"); env.showLogin(); }
          else fail(a, body.code || `http_${xhr.status}`, body.error || `HTTP ${xhr.status}`);
          after();
          resolve();
        };
        xhr.onerror = () => { a.xhr = null; fail(a, "network"); after(); resolve(); };
        xhr.onabort = () => { a.xhr = null; resolve(); }; // removed by the person: nothing to show
        xhr.send(JSON.stringify({ name: a.uploadName, data }));
      };
      fr.readAsDataURL(a.file);
    });
  }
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
