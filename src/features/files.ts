/**
 * The session folder's file routes (moved out of src/server.ts in Stage 5.7s13, review R8 S9, unchanged): the
 * transcript's Markdown download (GET /export, Stage 2.3a), the folder's path (GET /folder, Stage 4.1f), the file
 * viewer (GET /view, /raw, /html, /download; Stage 2.4a, 3.8o, 5.0p), the file list for @ mentions (GET /files, Stage
 * 2.4c) and the templates and skills for the slash popup (GET /commands, Stage 2.5e), registered by registerFilesRoutes
 * with src/server.ts sessionRoute where the handlers were. The Files tile's listing is src/features/files-tree.ts.
 */
import { exportSession, SessionGone, sessionFolder, sessionProject, type Agent } from "../agent.ts";
import type { Backends } from "../backend.ts";
import { attachmentDisposition, exportFileName } from "../export.ts";
import { FILES_QUERY_MAX, FileLists, filterFiles } from "../files.ts";
import { maskAll, maskDeep, maskingOn } from "../mask.ts";
import type { PathFlavor } from "../path-flavor.ts";
import type { Project, ProjectStore } from "../projects.ts";
import { commandRows, type CommandSet } from "../prompts.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import { SECURITY_HEADERS } from "../static.ts";
import { DOWNLOADS_PER_PROJECT, HTML_PREVIEW_HEADERS, openDownload, rawHtml, rawImage, viewFile, ViewError, type ViewTarget } from "../view.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";

export type FilesRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  projects: Pick<ProjectStore, "resolveFor">; backends: Pick<Backends, "get">;
  /** src/features/archify.ts archifyFolders: an absolute path inside the session's Archify folder is read there. */
  archify: { viewTarget(conversationId: string, path: unknown): ViewTarget | undefined };
  /** src/server.ts shownFolder: the session's folder as the export names it ("<host>:<path>" for an SSH project). */
  shownFolder: (conv: any) => Promise<string | undefined>;
  /** src/server.ts remotePaths: an SSH project's path flavor (sessionFolder's `remote`), false for a local one. */
  remotePaths: (p: Project) => boolean | PathFlavor;
  /** src/server.ts sessionCommands: the session's templates and skills (prompts.ts find, or its SSH host's). */
  sessionCommands: (conv: any) => Promise<CommandSet>;
};

export function registerFilesRoutes({ sessionRoute, json, log, agent, codedError, projects, backends, archify, shownFolder, remotePaths, sessionCommands }: FilesRouteDeps): void {
  const fileLists = new FileLists(); // GET /api/sessions/:id/files (src/files.ts)
  // The whole transcript as a Markdown download (src/export.ts; every entry, not the state's 400-item window,
  // display-masked). Like an upload's image, a request another site starts (Sec-Fetch-Site other than same-origin /
  // none) is refused: with auth off there is no cookie to stop a foreign page's link.
  sessionRoute("export", {}, async ({ req, conv, id, gone }) => {
    if (req.method !== "GET") return;
    const sfs = req.headers.get("sec-fetch-site");
    if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site export request" });
    let title: string, markdown: string;
    const folder = await shownFolder(conv);
    try { ({ title, markdown } = await exportSession(agent, conv, folder)); } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
    // (Stage 5.0p, D269) filename* percent-encodes ' ( ) * too (RFC 5987; encodeURIComponent left them)
    return new Response(markdown, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": "text/markdown; charset=utf-8", "cache-control": "private, no-store", "content-disposition": attachmentDisposition(exportFileName(title, id), exportFileName(title, id, true)) } });
  });
  // The session's folder as text (Stage 4.1f, D194: the session menu's Copy folder path): GET /folder -> {path}
  // (shownFolder, display-masked as every path the browser gets; "" for none). Read-only, nothing logged; a JSON GET,
  // which another site's page cannot read (no CORS).
  sessionRoute("folder", {}, async ({ req, conv, gone }) => {
    if (req.method !== "GET") return;
    try { return json(200, { path: maskAll((await shownFolder(conv)) ?? "") }); } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // The file viewer (Stage 2.4a, src/view.ts): GET /view?path= -> a FileView of the session's file or folder (a
  // relative path from the session's folder, its worktree if any; confined to the project root by realpath; text
  // display-masked); GET /raw?path= -> an image's bytes (sniffed png/jpeg/gif/webp, never SVG), which an <img> loads:
  // like an upload's thumbnail, a request another site starts (Sec-Fetch-Site) is refused. GET /html?path= (Stage
  // 3.8o) -> an .html/.htm file's display-masked text for the viewer's preview <iframe>, as a sandboxed document with
  // an opaque origin and no network (view.ts HTML_PREVIEW_HEADERS); same-site only, like /raw. ?check=1 (Stage 4.7w,
  // D233): the same checks and read, 204 without the page (the viewer cannot read its sandboxed frame's answer, so it
  // asks this way why a frame stays blank). A file the server may not read: 403 file_no_access on /raw and /html too.
  // An absolute path inside the session's Archify folder on the server (Stage 3.9m) is read there instead, through the
  // server's file helpers (src/features/archify.ts viewTarget), whatever the project (an SSH host's too).
  /** Downloads under way per project (Stage 5.0p): at most DOWNLOADS_PER_PROJECT each. */
  const downloads = new Map<string, number>();
  // GET /download?path= (Stage 5.0p, D269; after pi-pocket (MIT) c94cbcf4, a698f7bb): a regular file's bytes as they
  // are (never masked: a person's own file, as opening the session's folder gives it; the inline /raw still refuses a
  // file holding a secret), read through the project's backend reader and streamed (view.ts openDownload: 404
  // not_a_file, 413 download_too_large over 512 MiB, 403 file_no_access), as an attachment named by its masked last part
  // (filename* RFC 5987). Same-site only, like /raw; ?check=1: the checks and the open, 204. At most DOWNLOADS_PER_PROJECT
  // at once per project (429 download_busy: the helpers left for the tools). Logged: the byte count only, no path.
  sessionRoute(["view", "raw", "html", "download"], {}, async ({ req, url, conv, id, verb, gone }) => {
    if (req.method !== "GET") return;
    if (verb === "raw" || verb === "html" || verb === "download") {
      const sfs = req.headers.get("sec-fetch-site");
      if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site image request" });
    }
    try {
      const path = url.searchParams.get("path") ?? "";
      // the session's Archify folder on the server (Stage 3.9m: an artifact's Preview and links, local or remote project)
      const own = archify.viewTarget(conv.id, path);
      const p = own ? undefined : projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = own ?? { runner: backends.get(p!), root: p!.path, cwd: await sessionFolder(agent, conv, p!.path, remotePaths(p!)) };
      if (verb === "view") return json(200, maskDeep(await viewFile(target, path)));
      if (verb === "download") {
        const key = own ? `archify:${conv.id}` : `project:${p!.id}`;
        const check = url.searchParams.get("check") === "1";
        if (!check && (downloads.get(key) ?? 0) >= DOWNLOADS_PER_PROJECT) return json(...refusalReply(refuse(Refusal, "download_busy", `at most ${DOWNLOADS_PER_PROJECT} downloads at once per project`, { status: 429 }), "none"));
        if (!check) downloads.set(key, (downloads.get(key) ?? 0) + 1);
        let held = !check;
        const free = () => { if (!held) return; held = false; const n = (downloads.get(key) ?? 1) - 1; if (n > 0) downloads.set(key, n); else downloads.delete(key); };
        try {
          const d = await openDownload(target, path, check);
          if (check || !d.body) return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, "cache-control": "private, no-store" } });
          log(`session ${id}: file download (${d.size} bytes)`);
          // the slot is held until the stream ends, fails or the client goes
          const reader = d.body.getReader();
          const body = new ReadableStream<Uint8Array>({
            async pull(c) { try { const r = await reader.read(); if (r.done) { free(); c.close(); } else c.enqueue(r.value); } catch (e) { free(); c.error(e); } },
            async cancel(why) { free(); await reader.cancel(why).catch(() => {}); },
          }, { highWaterMark: 0 });
          return new Response(body, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": "application/octet-stream", "content-length": String(d.size), "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin", "content-disposition": attachmentDisposition(maskAll(d.name)) } });
        } catch (e) { free(); throw e; }
      }
      if (verb === "html") {
        const page = await rawHtml(target, path);
        if (page === undefined) return json(...refusalReply(refuse(Refusal, "no_such_file", "no such page", { status: 404 }), "none"));
        if (url.searchParams.get("check") === "1") return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, "cache-control": "private, no-store" } });
        return new Response(page, { status: 200, headers: HTML_PREVIEW_HEADERS });
      }
      const img = await rawImage(target, path, (l) => log(`session ${id}: ${l}`));
      if (!img) return json(...refusalReply(refuse(Refusal, "no_such_file", "no such image", { status: 404 }), "none"));
      return new Response(img.bytes, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": img.mime, "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin", "content-disposition": "inline" } });
    } catch (e) {
      if (e instanceof ViewError) return json(...refusalReply(e, "none"));
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  // The session folder's files for @ mentions (Stage 2.4c, src/files.ts): GET /files -> {files, truncated, version,
  // source} (git ls-files in the project's folder, else a capped walk; kept a few seconds per folder). ?since=<version>
  // -> {same: true, version} while the list is unchanged. ?q= (optional): only the paths holding q (any case), a
  // prefilter for clients that do not want the whole list; the composer ranks the whole list itself (lib.js). ?fresh=1
  // (Stage 11.1s, the viewer's bare name): a list made now, not the kept one (src/files.ts FileLists FRESH_ASKED_MS).
  sessionRoute("files", {}, async ({ req, url, conv, gone }) => {
    if (req.method !== "GET") return;
    const q = url.searchParams.get("q") ?? "", since = url.searchParams.get("since"), fresh = url.searchParams.get("fresh") === "1";
    if (q.length > FILES_QUERY_MAX || q.includes("\0")) return json(...refusalReply(refuse(Refusal, "bad_query", "invalid q", { status: 400 }), "none"));
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const cwd = await sessionFolder(agent, conv, p.path, remotePaths(p));
      const list = await fileLists.get(`${p.id}\0${cwd ?? ""}\0${maskingOn()}`, /* (Stage 13.0i) a name masking would change is left out of a list */ { runner: backends.get(p), root: p.path, cwd }, fresh);
      if (since !== null && since === list.version && !q) return json(200, { same: true, version: list.version });
      return json(200, maskDeep(filterFiles(list, q)));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  // Prompt templates and skills of the session's folder and $PIAYN_HOME (Stage 2.5e, src/prompts.ts), for the composer's
  // slash popup: GET /commands -> {commands: [{name, kind: template | skill, description, argumentHint?, source:
  // project | global}]} (a skill's name is "skill:<name>"; display-masked). Sending "/name args" or
  // "/skill:name text" expands it (POST /messages).
  sessionRoute("commands", {}, async ({ req, conv, gone }) => {
    if (req.method !== "GET") return;
    try {
      return json(200, maskDeep({ commands: commandRows(await sessionCommands(conv)) }));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
}
