// The PiP panel's drawing (Stage 3.3i, D99; 3.4o–3.4q, 3.5f, 3.6b, 5.0u, 5.6n; React since Stage 8.3a, D419): a lazy
// chunk, fetched the first time the panel opens (Host.tsx), drawn hidden after it closed. Inside #app (a modal's
// #app.inert covers it), its scrim beside it for the sheet form. Its log draws lib.d pipRows' rows by key
// (web/ui/pip-rows.tsx, Stage 8.4a: the rows the session preview shares; answers through fillMarkdown, which streams in
// place). The images' chips (app.d/attachments.js attachmentChip, the composer's) and the quotes' strips
// (app.d/quote-reply.js qrStrips) are DOM islands too. The line under the log is written by an effect: a step may hide
// it by hand, and the next line must show again even when it says the same. Esc closes it (never the main view's
// Esc-Esc stop), or only its model menu while that shows, or only calls off a drag of the window; drops and pastes
// inside it stay in it; the sheet keeps Tab inside it.
import { useLayoutEffect, useMemo, useRef, type ClipboardEvent, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { legacy, pageLib } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { PipRow, rowKey, rowsClick, useStick, type Row } from "../../ui/pip-rows.tsx";
import * as A from "./actions.ts";
import * as geo from "./geo.ts";
import { ModelChip, ModelMenu } from "./ModelMenu.tsx";
import { pipStore, type Quote } from "./store.ts";

const L = () => pageLib();
const V = () => legacy() as any;
const mobile = () => matchMedia("(max-width: 899px)").matches;
const coarse = () => matchMedia("(pointer: coarse)").matches;
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const EDGES = ["n", "s", "e", "w", "ne", "se", "sw"];
const KEYS = "ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Home";
const NO_QUOTES: Quote[] = [];

/** The log: PiP's last state's rows (web/ui/pip-rows.tsx; no state yet: loading; none: the welcome). */
function Log() {
  const ref = useRef<HTMLDivElement>(null);
  const last = useStore(pipStore, (s) => s.last);
  const id = useStore(pipStore, (s) => s.now.id) ?? undefined;
  const locale = useLocale();
  const rows: Row[] = useMemo(() => {
    const r: Row[] = !last ? [{ kind: "loading", key: "loading" }] : L().pipRows(last);
    if (last && !r.length) r.push({ kind: "welcome", key: "welcome" });
    return r;
  }, [last]);
  useStick(ref, [rows, locale]);
  const click = (e: MouseEvent) => {
    if (rowsClick(e.nativeEvent, A.suggest)) return;
    const a = (e.target as Element).closest("a.pip-ref") as HTMLElement | null;
    const s = pipStore.getState().shown;
    if (!a || !s || !s.sheet) return; // (the window stays: the link opens the session beside it)
    e.preventDefault();
    const sid = a.dataset.sid;
    void A.closePip(false).then(() => { location.hash = `#${sid}`; }); // (after the sheet's Back has landed)
  };
  return <div className="pip-log" id="pip-log" role="log" ref={ref} onClick={click}>{rows.map((r) => <PipRow key={rowKey(r)} row={r} sid={id} />)}</div>;
}

/** The line under the log: an error (an alert), or a compaction's outcome / a hint (kind "info": a status). */
function ErrLine() {
  const ref = useRef<HTMLDivElement>(null);
  const err = useStore(pipStore, (s) => s.err);
  const locale = useLocale();
  useLayoutEffect(() => {
    const e = ref.current!;
    e.hidden = !err;
    e.textContent = err ? err.fn() : "";
    if (err && err.kind) e.dataset.kind = err.kind; else delete e.dataset.kind;
    e.setAttribute("role", err && err.kind ? "status" : "alert");
  }, [err, locale]);
  return <div className="pip-err" id="pip-err" role="alert" hidden ref={ref} />;
}

/** PiP's quotes over its box ("#12 “title”" over each session's run, each ✕, Remove all; off while sending). */
function Quotes() {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const list = useStore(pipStore, (s) => s.quotes) ?? NO_QUOTES;
  const sending = useStore(pipStore, (s) => s.sending);
  const locale = useLocale();
  useLayoutEffect(() => {
    ref.current!.replaceChildren(...V().qrStrips(list, { going: sending, text: (q: Quote) => q.text, from: (q: Quote) => t("pip.quoteFrom", { id: q.sid, title: q.title || t("session.new") }), remove: A.quoteRemove }));
  }, [list, sending, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pip-quote" role="group" aria-label={t("quote.label")} hidden={!list.length}>
      <div className="pip-quotes" ref={ref} />
      <button type="button" className="qr-clear pip-quote-clear" hidden={list.length < 2} disabled={sending} onClick={() => A.quoteRemove(null)}>{t("quote.clearAll")}</button>
    </div>
  );
}

/** The images' chips above the box (the composer's .att-chip): re-attached only when the chips changed, so a chip's
 *  focus and a held press on its ✕ survive the 250 ms ticks (a chip rebuilt for a new status that held the focus gives
 *  it to its new ✕). */
function Atts({ text }: { text: RefObject<HTMLTextAreaElement | null> }) {
  const ref = useRef<HTMLUListElement>(null), loc = useRef("");
  const ver = useStore(pipStore, (s) => s.atts);
  const locale = useLocale();
  const t = useT();
  useLayoutEffect(() => {
    const ul = ref.current!;
    if (loc.current !== locale) { loc.current = locale; for (const a of A.atts) a.li = null; } // (a language switch: rebuilt)
    // a chip's second line: its state, its size, or what went wrong (requestErrorText: pip_images_only is a request error)
    const meta = (a: any) => (a.status !== "error" ? V().attMeta(a) : a.code === "login" ? t("att.loginRequired") : L().requestErrorText(a.code, a.detail));
    const chip = (a: any) => {
      if (a.li && a.li.__st === a.status) { a.meta.textContent = meta(a); return a.li; }
      const refocus = !!a.li && typeof a.li.matches === "function" && a.li.matches(":focus-within");
      const { li, x } = V().attachmentChip(a, {
        sid: a.sid, meta, doneIcon: "image", retry: a.status === "error" && !!a.file && (V().retryable(a.code) || a.code === "login"), after: A.attsTick,
        remove: () => { if (A.going.has(a)) return; A.attRemove(a); if (!mobile()) text.current?.focus(); },
      });
      if (refocus) a.refocus = x;
      return li;
    };
    const lis = A.atts.map(chip), now = ul.children;
    if (lis.length !== now.length || lis.some((li: Element, i: number) => li !== now[i])) ul.replaceChildren(...lis);
    for (const a of A.atts) if (a.refocus) { const b = a.refocus; a.refocus = null; b.focus(); }
    for (const a of A.atts) if (a.li) a.li.toggleAttribute("data-going", A.going.has(a)); // (Stage 5.0r; app.css dims it)
  }, [ver, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  return <ul className="attachments pip-atts" id="pip-atts" hidden={!A.atts.length} ref={ref} />;
}

/** The meter: how full PiP's context is (lib meterView of its state's usage); the button that compacts it. */
function Meter() {
  const t = useT();
  const last = useStore(pipStore, (s) => s.last);
  const v = last ? L().meterView(last.usage) : null;
  const pct = v && v.pct !== null ? v.pctText : ""; // (a model whose window is unknown: the button alone)
  return (
    <button
      className="pip-meter" id="pip-meter" type="button" hidden={!v} aria-haspopup="dialog" data-level={v?.level || undefined}
      title={v ? `${v.title}\n${t("pip.compact")}` : undefined} aria-label={v ? (pct ? `${t("pip.meter", { pct })} · ${t("pip.compact")}` : t("pip.compact")) : undefined}
      onClick={A.compactDialog}
    >
      <Icon name="shrink" />
      <span className="pip-meter-pct" hidden={!pct}>{pct}</span>
    </button>
  );
}

export default function Panel() {
  const t = useT();
  const shown = useStore(pipStore, (s) => s.shown);
  const last = useStore(pipStore, (s) => s.last);
  const conn = useStore(pipStore, (s) => s.conn);
  const text = useStore(pipStore, (s) => s.text);
  const sending = useStore(pipStore, (s) => s.sending);
  const boxGoing = useStore(pipStore, (s) => s.boxGoing);
  const focusText = useStore(pipStore, (s) => s.focusText);
  useStore(pipStore, (s) => s.atts);
  const info = useStore(pipStore, (s) => A.modelNow(s));
  const box = useRef<HTMLElement>(null), grip = useRef<HTMLButtonElement>(null), ta = useRef<HTMLTextAreaElement>(null);
  const close = useRef<HTMLButtonElement>(null), file = useRef<HTMLInputElement>(null);
  const form = useRef("window");
  if (shown) form.current = shown.sheet ? "sheet" : "window";
  const sheet = !!shown && shown.sheet;

  useLayoutEffect(() => {
    geo.bind({ box: box.current!, grip: grip.current!, text: ta.current! });
    return () => geo.bind(null);
  }, []);
  // opened: the focus in its box (a phone's sheet: on Close, its keyboard would cover the panel)
  useLayoutEffect(() => {
    if (shown && shown.focus) (shown.sheet && coarse() ? close.current : ta.current)?.focus();
  }, [shown]);
  // a session's "Send to PiP" or a suggestion: the box takes the focus, the caret at its end
  useLayoutEffect(() => {
    const n = ta.current;
    if (!focusText || !n || !pipStore.getState().shown) return;
    n.focus();
    n.setSelectionRange(n.value.length, n.value.length);
  }, [focusText]);

  const state = conn ? t("status.reconnecting") : last && last.compacting ? t("status.compacting") : last && last.busy && last.limit ? t("limits.row") : last && last.busy ? t("status.working") : "";
  const busy = !!(last && (last.busy || last.compacting));
  const sendOff = sending || (!text.trim() && !A.atts.some((a) => a.status === "done"));
  const attach = t(info && info.vision === false ? "pip.attachNoVision" : "pip.attach");
  const label = (key: string) => ({ title: t(key), "aria-label": t(key) });

  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      e.stopPropagation();
      if (geo.dragging()) geo.cancel();
      else if (pipStore.getState().modelOpen) A.modelClose(true);
      else void A.closePip(true);
    } else if (e.key === "Tab" && pipStore.getState().shown?.sheet) {
      const stops = [...box.current!.querySelectorAll<HTMLElement>("button, textarea, input, a[href], summary")]
        .filter((x) => !(x as HTMLButtonElement).disabled && x.tabIndex >= 0 && !x.closest("[hidden]") && x.getClientRects().length);
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
    }
  };
  // a file dropped on the panel is never the main composer's: an image's drag is taken (the drop effect "copy", the
  // panel marked); any other file's is refused (the effect "none": a browser fires no "drop" then), its line on enter
  const drag = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation(); // (never the main composer's)
    document.getElementById("form")?.classList.remove("dragover");
    const dt = e.dataTransfer, b = box.current!;
    if (e.type === "dragleave") { if (!b.contains(e.relatedTarget as Node | null)) b.classList.remove("pip-drop"); return; }
    if (e.type === "drop") { b.classList.remove("pip-drop"); if (dt && dt.files && dt.files.length) void A.addFiles([...dt.files], false); return; }
    const kind = L().pipDragKind(dt);
    if (dt) dt.dropEffect = kind === "images" ? "copy" : "none";
    if (kind === "images") b.classList.add("pip-drop");
    else if (kind && e.type === "dragenter") A.imagesOnly();
  };
  // a pasted image (a screenshot) is attached; another file gets the line (any text pasted with it goes in)
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...((e.clipboardData && e.clipboardData.files) || [])];
    if (!files.length) return;
    if (L().pipImageFiles(files).images.length && ![...(e.clipboardData.types || [])].includes("text/plain")) e.preventDefault();
    void A.addFiles(files, true);
  };

  return (
    <>
      <div className="pip-scrim" id="pip-scrim" hidden={!sheet} onClick={() => { void A.closePip(true); }} />
      <aside
        className="pip" id="pip" hidden={!shown} role="dialog" aria-labelledby="pip-title" data-form={form.current} aria-modal={sheet ? "true" : "false"} ref={box}
        onKeyDown={keys} onDragEnter={drag} onDragOver={drag} onDragLeave={drag} onDrop={drag}
        onPointerDown={(e) => geo.down(e.nativeEvent)} onPointerMove={(e) => geo.move(e.nativeEvent)}
        onPointerUp={(e) => geo.pointerEnd(e.nativeEvent, false)} onLostPointerCapture={(e) => geo.pointerEnd(e.nativeEvent, false)}
        onPointerCancel={(e) => geo.pointerEnd(e.nativeEvent, true)} onDoubleClick={(e) => geo.dbl(e.nativeEvent)}
      >
        <div className="pip-head">
          <Icon name="message" cls="pip-icon" />
          <h2 className="pip-title" id="pip-title">{t("pip.title")}</h2>
          <span className="pip-state" id="pip-state" aria-live="polite">{state}</span>
          {/* (docked hides the button: the focus stays in the panel, on the grip) */}
          <button className="icon-btn pip-dock" type="button" id="pip-dock" {...label("pip.dock")} onClick={() => { geo.dock(); grip.current?.focus(); }}><Icon name="home" /></button>
          <button className="icon-btn" type="button" id="pip-fresh" {...label("pip.fresh")} onClick={() => { void A.fresh(); }}><Icon name="rotate-ccw" /></button>
          <button className="icon-btn" type="button" id="pip-close" {...label("pip.close")} ref={close} onClick={() => { void A.closePip(true); }}><Icon name="x" /></button>
        </div>
        <Log />
        <ErrLine />
        <Quotes />
        <Atts text={ta} />
        <form className="pip-form" id="pip-form" data-sending={boxGoing ? "" : undefined} onSubmit={(e) => { e.preventDefault(); void A.send(); }}>
          <button className="icon-btn" type="button" id="pip-attach" title={attach} aria-label={attach} onClick={() => file.current?.click()}><Icon name="paperclip" /></button>
          <textarea
            className="pip-text" id="pip-text" rows={1} maxLength={100000} enterKeyHint="enter" placeholder={t("pip.ask")} aria-label={t("pip.ask")}
            ref={ta} value={text} readOnly={boxGoing} onChange={(e) => A.setText(e.currentTarget.value)} onPaste={paste}
            // (Stage 4.8j, D245) as the session's composer: Enter is a new line, ⌘/Ctrl+Enter sends (with Shift too: PiP has
            // no Steer / Queue to swap), a touch screen sends only with the button
            onKeyDown={(e) => { if (L().sendKey(e.nativeEvent, { mac: isMac(), touch: coarse() })) { e.preventDefault(); void A.send(); } }}
          />
          <button className="icon-btn" type="button" id="pip-stop" hidden={!busy} {...label("pip.stop")} onClick={() => { void A.stop(); }}><Icon name="circle-stop" /></button>
          <button className="icon-btn pip-send" type="submit" id="pip-send" disabled={sendOff} {...label("pip.send")}><Icon name="arrow-up" /></button>
          <input
            id="pip-file" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden ref={file}
            onChange={(e) => { const n = e.currentTarget, files = [...(n.files || [])]; n.value = ""; void A.addFiles(files, false); }}
          />
        </form>
        <div className="pip-foot">
          <ModelChip />
          <Meter />
        </div>
        <ModelMenu />
        {EDGES.map((k) => <span className="pip-edge" data-edge={k} aria-hidden="true" key={k} />)}
        <button
          className="pip-grip" id="pip-grip" type="button" aria-keyshortcuts={KEYS} aria-label={t("pip.resize")} title={t("pip.resizeHelp")} ref={grip}
          onKeyDown={(e) => geo.keyDown(e.nativeEvent)}
        />
      </aside>
    </>
  );
}
