// The push dialog's body (Stage 3.5e, D116; React since Stage 8.3g; the lazy chunk with ./dialog.ts): #psh-body with
// data-phase — "Checking…" (Cancel aborts it), the target check (the repository typed again: Continue only then), the
// preview (the target and its visibility, the remote when both are on github.com, the branch, the changes, the
// commits, the warnings with one check per kind, the branch typed for a deployment-like branch, two fixed lines),
// "Pushing…", the result with the compare link, or a refusal. Every server string is text (bidi-isolated by CSS);
// colours by data-*. Push is a click or its own keys only (the frame drops Enter in a field); nothing is focused by
// itself but Close (a ready preview opens at its top) or the first thing to use after a step.
import { useLayoutEffect, type ReactNode } from "react";
import { pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput, UiSeg } from "../../ui/controls.tsx";
import { dlg, focusReq, pshAck, pshBusy, pshDo, pshPreviewAgain, pshReadyOk, pshType, type Dlg } from "./dialog.ts";
import { push } from "./store.ts";

const lib = () => pageLib();

/** A button of the dialog: `act` (pshDo), its text `k` (params), class `cls`. */
function Btn({ act, k, cls, params, disabled }: { act: string; k: string; cls: string; params?: Record<string, unknown>; disabled?: boolean }) {
  const t = useT();
  return <button type="button" className={`btn ${cls}`} data-psh-act={act} disabled={disabled} onClick={() => { void pshDo(act); }}>{t(k, params)}</button>;
}
const Actions = ({ children }: { children: ReactNode }) => <div className="psh-actions">{children}</div>;
/** A name and its value (the preview's rows). */
function Row({ name, children }: { name: string; children: ReactNode }) {
  const t = useT();
  return <div className="psh-row"><div className="psh-k">{t(name)}</div><div className="psh-v">{children}</div></div>;
}
/** The target: owner/name on its own (large, isolated) and its visibility. */
function Repo({ p }: { p: any }) {
  const t = useT();
  return <div className="psh-repo"><span className="psh-repo-name">{p.repo}</span><span className="badge psh-vis" data-vis={p.private ? "private" : "public"}>{t(p.private ? "push.private" : "push.public")}</span></div>;
}
function Wait({ k }: { k: string }) {
  const t = useT();
  return <p className="psh-wait" role="status"><Icon name="loader" cls="spin" /><span>{t(k)}</span></p>;
}

function Target({ d }: { d: Dlg }) {
  const t = useT();
  const p = d.preview, busy = pshBusy(d), label = t("push.typeRepo", { repo: p.repo });
  return (
    <>
      <h3 className="psh-step">{t("push.targetTitle")}</h3>
      <Repo p={p} />
      <p className="psh-target-warn"><Icon name="triangle-alert" /><span>{p.target === "changed" && p.previousRepo ? t("push.targetChanged", { previous: p.previousRepo }) : t("push.targetFirst")}</span></p>
      <p className="field-hint">{t("push.targetHint")}</p>
      <p className="field-label psh-type-label" id="psh-type-label">{label}</p>
      <UiInput uiKey="psh-retype" value={d.typed} mono label={label} disabled={busy} onInput={pshType} />
      <Actions>
        <Btn act="cancel" k="push.cancel" cls="btn-outline" />
        <Btn act="continue" k="push.continue" cls="btn-primary" disabled={busy || !lib().pushRetypeOk(p, d.typed)} />
      </Actions>
    </>
  );
}

function Ready({ d }: { d: Dlg }) {
  const t = useT();
  const p = d.preview, busy = pshBusy(d);
  const groups: { kind: string; places: string[]; more: number }[] = lib().pushWarningGroups(p);
  return (
    <>
      <Row name="push.target"><Repo p={p} /></Row>
      {p.remotes.length > 1 ? <Row name="push.remote"><UiSeg uiKey="psh-remote" label={t("push.remote")} choices={p.remotes.map((r: string) => [r, r] as [string, string])} value={p.remote} onPick={(v) => { void pshPreviewAgain(v); }} disabled={busy} /></Row> : null}
      <Row name="push.branch">
        <div className="psh-branch">
          <span className="psh-mono">{p.branch}</span><span className="psh-arrow">→</span><span className="psh-mono">{`${p.repo}:${p.branch}`}</span>
          <span className="badge psh-kind" data-kind={p.newBranch ? "new" : "ff"}>{p.newBranch ? t("push.newBranch") : t("push.fastForward", { count: p.ahead })}</span>
        </div>
      </Row>
      <Row name="push.changes"><span>{t("push.diffstat", p.diffstat)}</span></Row>
      <Row name="push.commits">
        <ul className="psh-commits">
          {p.commits.map((c: any, i: number) => (
            <li key={i} className="psh-commit">
              <code className="psh-sha">{c.sha7}</code><span className="psh-subject">{c.subject}</span>
              <span className="psh-who">{c.committer && (c.committer !== c.author || c.committerEmail !== c.authorEmail) ? `${c.author} <${c.authorEmail}> / ${c.committer} <${c.committerEmail}>` : `${c.author} <${c.authorEmail}>`}</span>
            </li>
          ))}
        </ul>
        {p.more ? <p className="field-hint psh-more">{t("push.moreCommits", { count: p.more })}</p> : null}
      </Row>
      {groups.length ? (
        <Row name="push.warnings">
          <div className="psh-warnings">
            {groups.map((g) => (
              <div key={g.kind} className="psh-warn" data-kind={g.kind}>
                <p className="psh-warn-line"><Icon name="triangle-alert" /><span>{t(`push.warnLine.${g.kind}`, { count: g.places.length + g.more })}</span></p>
                {g.places.length ? (
                  <ul className="psh-places">
                    {g.places.map((x, i) => <li key={i} className="psh-mono">{x}</li>)}
                    {g.more ? <li className="field-hint">{t("push.morePlaces", { count: g.more })}</li> : null}
                  </ul>
                ) : null}
                <UiCheck uiKey={`psh-ack:${g.kind}`} label={t(`push.ack.${g.kind}`)} checked={d.acks.has(g.kind)} onChange={(on) => pshAck(g.kind, on)} disabled={busy} />
              </div>
            ))}
          </div>
        </Row>
      ) : null}
      {p.needs.retype === "branch" ? (
        <>
          <p className="field-label psh-type-label">{t("push.typeBranch", { branch: p.branch })}</p>
          <UiInput uiKey="psh-retype" value={d.typed} mono label={t("push.typeBranch", { branch: p.branch })} disabled={busy} onInput={pshType} />
        </>
      ) : null}
      <ul className="psh-info"><li>{t("push.infoLater")}</li><li>{t("push.infoActions", { repo: p.repo })}</li></ul>
      <Actions>
        <Btn act="cancel" k="push.cancel" cls="btn-outline" />
        <Btn act="push" k="push.pushN" cls="btn-primary" params={{ count: p.ahead }} disabled={busy || !pshReadyOk(d)} />
      </Actions>
    </>
  );
}

function Done({ d }: { d: Dlg }) {
  const t = useT();
  const r = d.done;
  return (
    <>
      <p className="psh-done" role="status"><Icon name="check" /><span>{t(r.newBranch ? "push.doneNew" : "push.doneFf", { sha7: r.sha7, repo: r.repo, branch: r.branch })}</span></p>
      {r.compareUrl ? <a className="psh-compare" href={r.compareUrl} target="_blank" rel="noopener noreferrer">{t("push.compare")}<Icon name="external" /></a> : null}
      <Actions><Btn act="close" k="push.close" cls="btn-outline" /></Actions>
    </>
  );
}

function Failed({ d }: { d: Dlg }) {
  const t = useT();
  const e = d.err || {};
  const info = e.code === "push_up_to_date" || e.code === "push_behind" || e.code === "push_no_commits"; // (not a mistake: a neutral line)
  return (
    <>
      <p className="psh-error" role={info ? "status" : "alert"} data-tone={info ? "info" : undefined}>{lib().pushErrorText(e.code, e.message, e.params)}</p>
      {/* (a stale branch: rebase, not a terminal push of the old workflows) */}
      {e.code === "push_ci_files" && e.params?.stale !== 1 ? <p className="field-hint">{t("push.terminalHintCi")}</p> : e.code === "push_lfs" ? <p className="field-hint">{t("push.terminalHintLfs")}</p> : null}
      <Actions>
        {e.code === "push_off" ? <Btn act="extensions" k="push.openExtensions" cls="btn-outline" /> : <Btn act="again" k="push.again" cls="btn-outline" />}
        <Btn act="close" k="push.close" cls="btn-outline" />
      </Actions>
    </>
  );
}

function Phase({ d }: { d: Dlg }) {
  const t = useT();
  switch (d.phase) {
    case "loading": return <p className="field-hint">{t("push.loading")}</p>;
    case "off": return <><p className="psh-off">{t("push.off")}</p><Actions><Btn act="extensions" k="push.openExtensions" cls="btn-outline" /><Btn act="close" k="push.close" cls="btn-outline" /></Actions></>;
    case "refused": return <><p className="psh-off">{lib().pushErrorText(d.refused, "")}</p><Actions><Btn act="close" k="push.close" cls="btn-outline" /></Actions></>;
    case "checking": return <><Wait k="push.checking" /><p className="field-hint">{t("push.checkingHint")}</p><Actions><Btn act="cancel" k="push.cancel" cls="btn-outline" /></Actions></>;
    case "target": return <Target d={d} />;
    case "ready": return <Ready d={d} />;
    case "pushing": return <><Wait k="push.pushing" /><p className="field-hint">{t("push.pushingHint")}</p></>;
    case "done": return <Done d={d} />;
    default: return <Failed d={d} />;
  }
}

/**
 * The first thing to use in the dialog: the field, else the first enabled button that is not Push, else Close. A ready
 * preview: Close without scrolling, the panel at its top (the target, its visibility and the branch first).
 */
function pshFocus(body: HTMLElement): void {
  const close = document.getElementById("psh-close");
  if (dlg && dlg.phase === "ready") { close?.focus({ preventScroll: true }); const pnl = body.closest<HTMLElement>(".psh-panel"); if (pnl) pnl.scrollTop = 0; return; }
  (body.querySelector<HTMLElement>("input:not([disabled])") || body.querySelector<HTMLElement>('button:not([disabled]):not([data-psh-act="push"])') || close)?.focus();
}

export default function Body() {
  useStore(push, (s) => s.rev);
  const body = () => document.getElementById("psh-body");
  // (read while the old body is still in the page: did the focus sit in it before this draw)
  const had = !!body()?.contains(document.activeElement);
  useLayoutEffect(() => {
    const b = body();
    if (!b) return;
    const a = document.activeElement as HTMLButtonElement | null;
    const lost = had && (!a || !b.contains(a) || a.disabled);
    if (focusReq.on || lost) { focusReq.on = false; pshFocus(b); }
  });
  const d = dlg;
  return d ? <Phase d={d} /> : null;
}
