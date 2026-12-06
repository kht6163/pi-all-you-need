// The commit sheet (Stage 9.9e, D474-D476; design 06a §6.1d, the lazy chunk drawn from the band's first "Commit…"):
// #cmt-sheet over the app (web/core/sheet.tsx: Esc, Back, the backdrop and Close close it, the focus back). It previews
// the picked files (POST preview) and shows "Commit on {branch}", the files and their counts, the warnings (one check
// each kind: secret_like, partly_staged), the author (the folder's; none: name and email fields, remembered in this
// browser), "the repository's hooks are not run here", the message (first: the session's title); Commit makes exactly
// what was previewed (a change since: previewed again, said so). Every server string is text.
import { useLayoutEffect, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput } from "../../ui/controls.tsx";
import { closeCommitSheet, commit, commitReady, makeCommit, previewCommit, setAck, setAuthor, setMessage, type CommitState } from "./store.ts";

const ST: Record<string, string> = { "??": "U" };

function Wait({ k }: { k: string }) {
  const t = useT();
  return <p className="cmt-wait" role="status"><Icon name="loader" cls="spin" /><span>{t(k)}</span></p>;
}

function Ready({ s }: { s: CommitState }) {
  const t = useT();
  const p = s.preview!;
  const busy = s.phase === "committing";
  const kinds = [...new Set(p.warnings.map((w) => w.kind))];
  let author: ReactNode;
  if (p.identity) author = <p className="cmt-who"><span className="cmt-k">{t("commit.author")}</span><span className="cmt-v">{`${p.identity.name} <${p.identity.email}>`}</span></p>;
  else author = (
    <div className="cmt-author">
      <p className="cmt-k">{t("commit.authorNone")}</p>
      <UiInput uiKey="cmt-name" id="cmt-name" value={s.author.name} label={t("commit.authorName")} placeholder={t("commit.authorName")} disabled={busy} onInput={(v) => setAuthor("name", v)} />
      <UiInput uiKey="cmt-email" id="cmt-email" value={s.author.email} label={t("commit.authorEmail")} placeholder={t("commit.authorEmail")} disabled={busy} onInput={(v) => setAuthor("email", v)} />
    </div>
  );
  return (
    <>
      <p className="cmt-branch">{t("commit.onBranch", { branch: p.branch })}</p>
      {s.again ? <p className="cmt-again" role="status">{t("commit.again")}</p> : null}
      <p className="cmt-stats">{t("commit.stats", { count: p.stats.files, added: p.stats.added, removed: p.stats.removed })}</p>
      <ul className="cmt-files">
        {p.files.map((f) => <li key={`${f.from ?? ""}:${f.path}`}><span className="cmt-st">{ST[f.status] ?? f.status}</span><span className="cmt-path">{f.from ? `${f.from} → ${f.path}` : f.path}</span></li>)}
      </ul>
      {kinds.map((k) => (
        <div key={k} className="cmt-warn" data-kind={k}>
          <UiCheck uiKey={`cmt-ack-${k}`} checked={s.acks.has(k)} disabled={busy} onChange={(on) => setAck(k, on)}
            label={t(`commit.warn.${k}`)} hint={p.warnings.filter((w) => w.kind === k).map((w) => w.path).join(", ")} />
        </div>
      ))}
      {author}
      {p.hooks.length ? <p className="cmt-hooks"><Icon name="alert" /><span>{t("commit.hooksNotRun", { hooks: p.hooks.join(", ") })}</span></p> : null}
      <label className="field-label" htmlFor="cmt-message">{t("commit.message")}</label>
      <textarea id="cmt-message" className="input cmt-message" rows={4} maxLength={16384} value={s.message} disabled={busy} spellCheck={false}
        onChange={(e) => setMessage(e.currentTarget.value)} />
      {s.err ? <p className="cmt-error" role="alert">{s.err()}</p> : null}
      <div className="cmt-actions">
        <button type="button" className="btn btn-outline" id="cmt-cancel" onClick={() => closeCommitSheet(true)}>{t("commit.cancel")}</button>
        <button type="button" className="btn btn-primary" id="cmt-go" disabled={busy || !commitReady(s)} onClick={() => { void makeCommit(); }}>{t(busy ? "commit.going" : "commit.go")}</button>
      </div>
    </>
  );
}

function Body({ s }: { s: CommitState }) {
  const t = useT();
  if (s.phase === "loading") return <Wait k="commit.loading" />;
  if (s.phase === "error" || !s.preview) {
    return (
      <>
        <p className="cmt-error" role="alert">{s.err ? s.err() : ""}</p>
        <div className="cmt-actions">
          <button type="button" className="btn btn-outline" id="cmt-cancel" onClick={() => closeCommitSheet(true)}>{t("commit.cancel")}</button>
          <button type="button" className="btn" id="cmt-retry" onClick={() => { void previewCommit(); }}>{t("commit.retry")}</button>
        </div>
      </>
    );
  }
  return <Ready s={s} />;
}

export default function CommitSheet() {
  const t = useT();
  const s = useStore(commit, (x) => x);
  useLayoutEffect(() => { if (s.open) document.getElementById("cmt-close")?.focus(); }, [s.open]);
  // the preview came: the message (all of it picked, easy to type over)
  useLayoutEffect(() => {
    if (!s.open || s.phase !== "ready") return;
    const m = document.getElementById("cmt-message") as HTMLTextAreaElement | null;
    if (m && document.activeElement?.id === "cmt-close") { m.focus(); m.select(); }
  }, [s.open, s.phase, s.seq]);
  return (
    <Sheet id="cmt-sheet" box="cmt-sheet" panel="cmt-panel" title="cmt-title" layer="commit" tag="div" state={s}
      onBack={() => closeCommitSheet(true)} onBackdrop={() => closeCommitSheet(true)}>
      <div className="cmt-head">
        <h2 className="cf-title cmt-title" id="cmt-title">{t("commit.title")}</h2>
        <button className="icon-btn" id="cmt-close" type="button" aria-label={t("commit.close")} title={t("commit.close")} onClick={() => closeCommitSheet(true)}><Icon name="x" /></button>
      </div>
      <div className="cmt-body" id="cmt-body" data-phase={s.phase}><Body s={s} /></div>
    </Sheet>
  );
}
