// PR create's sheet (Stage 9.9f, D477-D478; lazy, wanted from the band's first press; place "layers" 114): #pcr-dialog
// with #pcr-body's data-phase — "Checking…", the switch off (a link to its card), a refusal, the form (the repository
// and its visibility, head → base, the pushed commit and when, the title, the description, draft, "watch it afterwards"
// while PR watch is on, the first-repository and link warnings, whose account makes it; one filled button: "Check" while
// the fields differ from the preview, else "Create PR"), the made PR (its link; GitHub's branch moved meanwhile; watched),
// an open PR already there (its link, Watch) or a maybe-made one (the compare page; never made again). Every server
// string is text. Esc, Back, the backdrop and Close close it; Enter in a field does nothing.
import { useLayoutEffect, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput } from "../../ui/controls.tsx";
import { relTime } from "../../lib/core-sessions.ts";
import { prCloseRefs, prErrorText, prFieldOf } from "../../lib/pr-create.ts";
import { closePr, prBusy, prc, prDirty, prExtensions, prGo, prWatch, pushFirst, setPr, type Err, type PrState } from "./store.ts";

const errText = (e: Err) => (e ? prErrorText(e.code, e.message, e.params) : "");
const Ext = ({ href, children }: { href: string; children: ReactNode }) => <a className="pcr-link" href={href} target="_blank" rel="noopener noreferrer">{children}<Icon name="external" /></a>;
function Row({ k, children }: { k: string; children: ReactNode }) {
  const t = useT();
  return <div className="pcr-row"><div className="pcr-k">{t(k)}</div><div className="pcr-v">{children}</div></div>;
}
function Close({ primary }: { primary?: boolean }) {
  const t = useT();
  return <button type="button" className={primary ? "btn btn-outline" : "btn"} data-pcr-act="close" onClick={() => closePr(true)}>{t("prCreate.close")}</button>;
}

function Form({ s }: { s: PrState }) {
  const t = useT();
  const p = s.preview, busy = prBusy(s), dirty = prDirty(s);
  const field = prFieldOf(s.err?.code);
  const closes = prCloseRefs(s.body);
  const fieldErr = (f: "title" | "body") => (field === f ? <p className="pcr-error" id={`pcr-err-${f}`} role="alert">{errText(s.err)}</p> : null);
  return (
    <>
      {p ? (
        <div className="pcr-rows">
          <Row k="prCreate.repo"><span className="pcr-repo">{p.repo}</span> <span className="pcr-vis" data-vis={p.private ? "private" : "public"}>{t(p.private ? "prCreate.private" : "prCreate.public")}</span></Row>
          <Row k="prCreate.branches"><span className="pcr-head-base">{t("prCreate.headBase", { head: p.head, base: p.base })}</span></Row>
          <Row k="prCreate.commit"><span className="pcr-sha">{t("prCreate.pushed", { short: p.sha.slice(0, 7), time: p.pushedAt ? relTime(p.pushedAt) : "" })}</span></Row>
        </div>
      ) : s.phase === "checking" ? <p className="pcr-note">{t("prCreate.checking")}</p> : null}
      <label className="pcr-label" htmlFor="pcr-title-in">{t("prCreate.titleField")}</label>
      <UiInput id="pcr-title-in" uiKey="pcr-title" value={s.title} onInput={(v) => setPr({ title: v })} disabled={busy} />
      {s.titleDefault && s.title ? <p className="pcr-note" id="pcr-title-default">{t("prCreate.titleDefault")}</p> : null}
      {fieldErr("title")}
      <label className="pcr-label" htmlFor="pcr-body-in">{t("prCreate.bodyField")}</label>
      <textarea id="pcr-body-in" className="pcr-text" data-ui-key="pcr-body" rows={6} value={s.body} disabled={busy} placeholder={t("prCreate.bodyHint")} onChange={(e) => setPr({ body: e.currentTarget.value })} />
      {fieldErr("body")}
      <p className="pcr-note" id="pcr-workflows">{t("prCreate.workflows")}</p>
      <div className="pcr-checks">
        <UiCheck uiKey="pcr-draft" label={t("prCreate.draft")} checked={s.draft} onChange={(on) => setPr({ draft: on })} disabled={busy} />
        {p && p.watchable ? <UiCheck uiKey="pcr-watch" label={t("prCreate.watchAfter")} checked={s.watch} onChange={(on) => setPr({ watch: on })} disabled={busy} /> : null}
      </div>
      {p && p.firstRepo ? <p className="pcr-warn" data-kind="first">{t("prCreate.firstRepo")}</p> : null}
      {closes.length ? <p className="pcr-warn" data-kind="closes">{t("prCreate.closes", { count: closes.length, refs: closes.slice(0, 5).join(", ") })}</p> : null}
      {p && p.links.length ? <p className="pcr-warn" data-kind="links">{t("prCreate.links", { count: p.links.length, hosts: p.links.slice(0, 5).join(", ") })}</p> : null}
      <p className="pcr-note">{t("prCreate.account")}</p>
      {s.err && !field ? <p className="pcr-error" role="alert">{errText(s.err)}</p> : null}
      {s.phase === "creating" ? <p className="pcr-note">{t("prCreate.creating")}</p> : null}
      <div className="pcr-actions">
        <button type="button" className="btn btn-primary" data-pcr-act="go" disabled={busy || s.phase !== "ready"} onClick={() => { void prGo(); }}>{t(dirty ? "prCreate.check" : "prCreate.go")}</button>
      </div>
    </>
  );
}

function Body({ s }: { s: PrState }) {
  const t = useT();
  if (s.phase === "loading") return <p className="pcr-note">{t("prCreate.checking")}</p>;
  if (s.phase === "off") return (
    <><p className="pcr-note">{t("prCreate.off")}</p>
      <div className="pcr-actions"><button type="button" className="btn btn-outline" data-pcr-act="extensions" onClick={prExtensions}>{t("prCreate.extensions")}</button></div></>
  );
  if (s.phase === "error") {
    const push = s.err?.code === "pr_not_pushed" || s.err?.code === "pr_push_first";
    return (
      <><p className="pcr-error" role="alert">{errText(s.err)}</p>
        {push ? <div className="pcr-actions"><button type="button" className="btn btn-outline" data-pcr-act="push" onClick={() => { const sid = s.sid; closePr(false); pushFirst(sid); }}>{t("prCreate.pushFirst")}</button></div> : null}</>
    );
  }
  if (s.phase === "existing" && s.existing) return (
    <><p className="pcr-done">{t("prCreate.existing", { n: s.existing.number })}</p>
      <p><Ext href={s.existing.url}>{t("prCreate.open")}</Ext></p>
      {s.watched === "ok" ? <p className="pcr-note" data-watched="ok">{t("prCreate.watching")}</p> : s.watched === "failed" ? <p className="pcr-error">{t("prCreate.watchFailed", { error: errText(s.watchErr) })}</p> : null}
      {s.watched !== "ok" ? <div className="pcr-actions"><button type="button" className="btn btn-outline" data-pcr-act="watch" onClick={() => { void prWatch(s.sid, s.existing!.url); }}>{t("prCreate.watch")}</button></div> : null}</>
  );
  if (s.phase === "done" && s.made) return (
    <><p className="pcr-done">{t("prCreate.done", { n: s.made.number })}</p>
      <p><Ext href={s.made.url}>{t("prCreate.open")}</Ext></p>
      {/* (Stage 10.8e) GitHub made it on a newer tip than the preview's (a push between the server's last look and the write) */}
      {s.made.headMoved ? <p className="pcr-warn" data-kind="moved" role="status">{t("prCreate.headMoved")}</p> : null}
      {s.watched === "ok" ? <p className="pcr-note" data-watched="ok">{t("prCreate.watching")}</p> : s.watched === "failed" ? <p className="pcr-error">{t("prCreate.watchFailed", { error: errText(s.watchErr) })}</p> : null}
      <div className="pcr-actions"><Close primary /></div></>
  );
  if (s.phase === "unknown") return (
    <><p className="pcr-error" role="alert">{t("prCreate.unknown")}</p>
      {s.unknownUrl ? <p><Ext href={s.unknownUrl}>{t("prCreate.compare")}</Ext></p> : null}
      <div className="pcr-actions"><Close primary /></div></>
  );
  return <Form s={s} />;
}

export default function PrSheet() {
  const t = useT();
  const s = useStore(prc, (x) => x);
  useLayoutEffect(() => { if (s.open) document.getElementById("pcr-close")?.focus(); }, [s.open]);
  return (
    <Sheet id="pcr-dialog" box="pcr-dialog" panel="pcr-panel" title="pcr-title" layer="pr-create" tag="div" state={s}
      onBack={() => closePr(true)} onBackdrop={() => closePr(true)}
      onKey={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }}>
      <div className="bp-head pcr-head">
        <h2 className="cf-title bp-title" id="pcr-title">{t("prCreate.button")}</h2>
        <button className="icon-btn bp-close" id="pcr-close" type="button" aria-label={t("prCreate.close")} title={t("prCreate.close")} onClick={() => closePr(true)}><Icon name="x" /></button>
      </div>
      <div className="pcr-body" id="pcr-body" data-phase={s.phase}>{s.open ? <Body s={s} /> : null}</div>
    </Sheet>
  );
}
