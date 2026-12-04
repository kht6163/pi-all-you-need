// The file viewer's inside (Stage 2.4a, adapted from pi-pocket (MIT) web/sheets/file.js; React since Stage 8.3d): the
// head (up, title, Source / rendered, Download, copy path, close), the size line and the body for the FileView kind:
// text (highlighted; Markdown rendered, with a Source toggle), an image (/raw), a folder (its entries open in place),
// binary or too large (its size), an HTML file as a sandboxed preview frame of the html route (Stage 3.8o: an opaque
// origin, no network, view.ts HTML_PREVIEW_HEADERS) until Source. Text goes in as text; the lib's builders
// (renderMarkdown, appendSegs) draw as DOM islands. After each draw the vanilla hook "fileViewer" (App.emit, Stage
// 4.0b: web/features/design's Open in Design) gets the view (null on an error) and the head, whose children never change (only
// `hidden`), so a node a feature put there stays where it put it.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useDomIsland } from "../../core/dom-island.ts";
import { revealHost } from "../../core/host-modal.ts";
import { page } from "../../core/page-ref.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { renderRich } from "../rich/render.ts";
import { closeViewer, openViewer, toggleSource, viewer, type FileView } from "./store.ts";
import { formatBytes, requestErrorText } from "../../lib/core-errors.ts";
import { appendSegs } from "../../lib/core-highlight.ts";
import { renderMarkdown } from "../../lib/core-markdown.ts";
import { dirOf, fromBase, highlightFile, isMarkdown, viewerLang } from "../../lib/core-pane-files.ts";
import { splitLine, viewUrl } from "../../lib/core-paths.ts";

/** The access codes (Stage 4.7r / 4.7w, D230 / D233) the image and the frame show as text; other failures stay as they were. */
export const FV_ACCESS = new Set(["file_no_access", "folder_no_access"]);
/** The error code of a GET of the raw / html route, "" when it worked or said none. */
export async function fvFailCode(url: string): Promise<string> {
  try {
    const r = await fetch(url, { credentials: "same-origin" });
    if (r.ok) { void r.body?.cancel(); return ""; }
    const j = (await r.json().catch(() => ({}))) as { code?: unknown };
    return typeof j.code === "string" ? j.code : "";
  } catch { return ""; }
}


function AccessError({ code }: { code: string }) {
  const t = useT();
  return <p className="fv-error">{t("viewer.failed", { error: requestErrorText(code) })}</p>;
}

/** (Stage 4.7w, D233) an <img> does not say why it failed: asked again, a file the server may not read says so. */
function FvImage({ v, src }: { v: FileView; src: string }) {
  const t = useT();
  const [fail, setFail] = useState<string | null>(null);
  if (fail !== null) return FV_ACCESS.has(fail) ? <AccessError code={fail} /> : <p className="fv-note">{t("viewer.badImage")}</p>;
  return <img className="fv-img" alt={v.display} src={src} onError={() => { void fvFailCode(src).then((c) => setFail(c)); }} />;
}

/**
 * The HTML preview: sandboxed (scripts and downloads, never same-origin), no referrer. (Stage 4.7w, D233) a page /view
 * did not read (too large to show as text) is checked by the html route first (?check=1, no page): a file the server may
 * not read shows the error's text instead of a blank frame.
 */
function FvFrame({ v, src }: { v: FileView; src: string }) {
  const [state, setState] = useState<{ src: string | null; code: string }>(() => ({ src: v.kind === "text" ? src : null, code: "" }));
  useEffect(() => {
    if (v.kind === "text") return;
    let live = true;
    void fvFailCode(`${src}&check=1`).then((code) => { if (live) setState(FV_ACCESS.has(code) ? { src: null, code } : { src, code: "" }); });
    return () => { live = false; };
  }, [v, src]);
  if (state.code) return <AccessError code={state.code} />;
  return <iframe className="fv-frame" sandbox="allow-scripts allow-downloads" referrerPolicy="no-referrer" title={v.display} {...(state.src ? { src: state.src } : {})} />;
}

function FvMarkdown({ sid, v, text }: { sid: string; v: FileView; text: string }) {
  const locale = useLocale();
  // an image path in it is relative to the file's folder, like a path in it (the body's click)
  const ref = useDomIsland<HTMLDivElement>(() => {
    const base = dirOf(v.path);
    return renderMarkdown(document, text, undefined, { image: (p: string) => viewUrl(sid, fromBase(base, p), true) }) as unknown as Node[];
  }, [sid, v, text, locale], (el) => renderRich(el)); // (Stage 4.7p, web/features/rich render.ts)
  return <div className="md fv-md" ref={ref} />;
}

function FvCode({ v, text }: { v: FileView; text: string }) {
  const ref = useDomIsland<HTMLElement>(() => {
    const segs = highlightFile(viewerLang(v.lang, v.path), text); // a bigger budget than a chat block's (lib.js)
    if (!segs) return [document.createTextNode(text)];
    const tmp = document.createElement("code");
    appendSegs(document, tmp, segs);
    return [...tmp.childNodes];
  }, [v, text]);
  return <pre className="fv-code"><code ref={ref} /></pre>;
}

function FvBody({ sid, v, source }: { sid: string; v: FileView; source: boolean }) {
  const t = useT();
  if (v.kind === "dir") {
    const entries = v.entries ?? [];
    if (!entries.length) return <p className="fv-note">{t("viewer.emptyDir")}</p>;
    return (
      <>
        <ul className="fv-list">
          {entries.map((e, i) => (
            <li key={`${i}:${e.name}`}>
              {/* a name that holds a known secret comes masked (view.ts): no path to open it by */}
              <button className={`fv-entry${e.dir ? " dir" : ""}`} type="button" {...(e.masked ? { disabled: true, title: t("viewer.maskedName") } : { "data-path": `${v.path.replace(/\/+$/, "")}/${e.name}` })}>
                <Icon name={e.link ? "link" : e.dir ? "folder" : "file"} /><span>{e.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {v.truncated ? <p className="fv-note">{t("viewer.truncated", { count: entries.length })}</p> : null}
      </>
    );
  }
  if (v.kind === "image") return <FvImage v={v} src={viewUrl(sid, v.path, true)} />;
  if (v.preview && !source) return <FvFrame v={v} src={viewUrl(sid, v.path, "html")} />;
  if (v.kind === "binary") return <p className="fv-note">{t("viewer.binary", { size: formatBytes(v.size) })}</p>;
  if (v.kind === "too_large") return <p className="fv-note">{t("viewer.tooLarge", { size: formatBytes(v.size) })}</p>;
  const text = String(v.text ?? "");
  if (!text) return <p className="fv-note">{t("viewer.emptyFile")}</p>;
  if (isMarkdown(v.lang) && !source) return <FvMarkdown sid={sid} v={v} text={text} />;
  return <FvCode v={v} text={text} />;
}

/** Copy path: the icon says whether it reached the clipboard, for 1.5 s. */
function CopyButton({ path }: { path: string | null }) {
  const t = useT();
  const [done, setDone] = useState<boolean | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const label = done === null ? t("viewer.copyPath") : t(done ? "viewer.copied" : "viewer.copyFailed");
  return (
    <button id="fv-copy" className="icon-btn" type="button" hidden={!path} aria-label={t("viewer.copyPath")} title={label}
      onClick={async () => {
        if (!path) return;
        const ok = !!(await page.copyText(path));
        setDone(ok);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(null), 1500);
      }}>
      <Icon name={done === null ? "copy" : done ? "check" : "alert"} />
    </button>
  );
}

/** (Stage 5.0p, D269) Download: a regular file of up to 512 MiB, its bytes as they are; asked first (?check=1: a refusal shows as a notice, not as a failed download), then the link is followed. */
function DownloadLink({ href }: { href: string | null }) {
  const t = useT();
  const checked = useRef<string | null>(null), busy = useRef(false), a = useRef<HTMLAnchorElement | null>(null);
  return (
    <a ref={a} id="fv-download" className="icon-btn" download hidden={!href} {...(href ? { href } : {})} aria-label={t("viewer.download")} title={t("viewer.download")}
      onClick={async (e) => {
        if (!href || checked.current === href) { checked.current = null; return; }
        e.preventDefault();
        if (busy.current) return;
        busy.current = true;
        const failed = (error: string) => page.notice(() => t("viewer.downloadFailed", { error }));
        try {
          const r = await fetch(`${href}&check=1`, { credentials: "same-origin" });
          if (r.status === 204) { const n = a.current; if (n && n.isConnected && n.getAttribute("href") === href) { checked.current = href; n.click(); } return; }
          const j = (await r.json().catch(() => ({}))) as { code?: string; error?: string; params?: Record<string, unknown> };
          failed(requestErrorText(j.code, j.error || String(r.status), j.params));
        } catch (err) { failed(String((err as Error)?.message || err)); }
        finally { busy.current = false; }
      }}>
      <Icon name="download" />
    </a>
  );
}

export default function ViewerPanel() {
  const t = useT();
  const locale = useLocale();
  const s = useStore(viewer, (x) => x);
  const v = s.view;
  const head = useRef<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const close = useRef<HTMLButtonElement | null>(null);
  // drawn: the frame shows (not before: never an empty #viewer); the focus on the close button when it opened, in the
  // body when it moved inside (an entry, the parent)
  useLayoutEffect(() => revealHost(head.current), []);
  useLayoutEffect(() => {
    if (s.focus === "body") body.current?.focus(); else close.current?.focus();
  }, [s.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  // path:42 opens the text at line 42 (about: one line of the pre is its line height)
  useLayoutEffect(() => {
    const pre = body.current?.querySelector(".fv-code");
    if (v && s.line > 1 && pre && body.current) body.current.scrollTop = (s.line - 1) * (parseFloat(getComputedStyle(pre).lineHeight) || 20);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  // (Stage 4.0b) a feature's button in the head: after each draw, as renderFileViewer emitted it
  useLayoutEffect(() => { page.emit("fileViewer", s.error ? null : v, head.current); });
  const md = !!v && ((v.kind === "text" && isMarkdown(v.lang) && !!v.text) || !!v.preview);
  const dl = v && v.download ? viewUrl(s.sid, v.path, "download") : null;
  const meta = s.error ? "" : !v ? t("viewer.loading") : v.kind === "dir" ? t("viewer.items", { count: v.size }) : formatBytes(v.size);
  // an entry of a folder, or a path in a viewed Markdown file (relative to that file's folder; a link stays a link)
  const bodyClick = (e: MouseEvent<HTMLDivElement>) => {
    const p = (e.target as HTMLElement).closest<HTMLElement>("[data-path]");
    if (!p || !v || p.closest("a")) return;
    e.preventDefault();
    if (p.classList.contains("fv-entry")) { openViewer(p.dataset.path!); return; }
    const { path, line } = splitLine(p.dataset.path);
    openViewer(fromBase(dirOf(v.path), path), line);
  };
  void locale;
  return (
    <>
      <div className="cf-backdrop" id="fv-backdrop" onClick={() => closeViewer()} />
      <div id="fv-panel" className="cf-panel fv-panel" role="dialog" aria-modal="true" aria-labelledby="fv-title" aria-describedby="fv-meta">
        <div className="fv-head" ref={head}>
          <button id="fv-up" className="icon-btn" type="button" aria-label={t("viewer.up")} title={t("viewer.up")} hidden={!v || (v.kind === "dir" && !v.parent)}
            onClick={() => { if (v) openViewer(v.kind === "dir" ? v.parent! : dirOf(v.path)); }}><Icon name="corner-left-up" /></button>
          <h2 id="fv-title" className="fv-title" title={v ? v.path : s.path}>{v ? v.display : s.path}</h2>
          <button id="fv-mode" className="btn btn-outline fv-mode" type="button" hidden={!md} onClick={() => toggleSource()}>{md ? t(s.source ? "viewer.rendered" : "viewer.source") : ""}</button>
          <DownloadLink href={dl} />
          <CopyButton path={v ? v.path : null} />
          <button ref={close} id="fv-close" className="icon-btn" type="button" aria-label={t("viewer.close")} title={t("viewer.close")} onClick={() => closeViewer()}><Icon name="x" /></button>
        </div>
        <div id="fv-meta" className="fv-meta" aria-live="polite">{meta}</div>
        <div id="fv-body" ref={body} className={`fv-body${v && v.preview && !s.source ? " framed" : ""}`} tabIndex={0} aria-label={t("viewer.label")} onClick={bodyClick}>
          {s.error ? <p className="fv-error">{s.error()}</p> : v ? <FvBody key={s.seq} sid={s.sid} v={v} source={s.source} /> : null}
        </div>
      </div>
    </>
  );
}
