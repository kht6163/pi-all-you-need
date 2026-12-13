// The gone worktree folder's card (Stage 11.9w, D605; ./index.ts draws it while the state says so): what is gone, that
// nothing runs until the person picks a way on, the folder and what is left of its branch, and the two buttons —
// [Continue without a worktree] (POST {action: "detach"}: the session in the project root) and [Make it again (branch)]
// (POST {action: "remake"}: the same folder on its branch; no branch: a new one from the project's HEAD). The session's
// state then drops `gone` (the server refreshes it); a refusal says why in the card.
import { useLayoutEffect, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { pageList } from "../../core/list.ts";
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";

/** The state's worktreeGone (src/features/worktree.ts goneLook). */
export type GoneLook = { path: string; branch: string; left: "kept" | "missing" | "in_use" | "unknown"; unique?: number };

export function GoneBanner({ host, sid, gone }: { host?: HTMLElement; sid: string; gone: GoneLook }): ReactNode {
  const branch = gone.branch;
  const t = useT();
  // (its host #wt-gone shows while the card is drawn)
  useLayoutEffect(() => { if (!host) return; host.hidden = false; return () => { host.hidden = true; }; }, [host]);
  const [busy, setBusy] = useState<"" | "remake" | "detach">("");
  const [err, setErr] = useState("");
  const go = async (action: "remake" | "detach") => {
    setBusy(action); setErr("");
    try {
      const r = await api(`/api/sessions/${sid}/worktree`, { method: "POST", body: JSON.stringify({ action }) }) as { session?: never };
      // (the list row: its branch, or none after a detach; the state's worktreeGone goes with the server's refresh)
      if (action === "detach") page.dropWorktree(sid);
      if (r && r.session) pageList().patchRow(sid, r.session);
      page.renderSessions();
    } catch (e) { if (loggedOut(e)) return; const x = e as ApiError; setErr(requestErrorText(x.code, x.message, x.params)); }
    finally { setBusy(""); }
  };
  const left = gone.left === "kept" ? (gone.unique ? t("worktree.gone.keptOwn", { branch, count: gone.unique }) : t("worktree.gone.kept", { branch }))
    : gone.left === "missing" ? t("worktree.gone.missing", { branch })
    : gone.left === "in_use" ? t("worktree.gone.inUse", { branch })
    : "";
  return (
    <section className="wt-gone" role="alert" aria-labelledby="wt-gone-t">
      <div className="wt-gone-h"><Icon name="triangle-alert" /><h3 id="wt-gone-t">{t("worktree.gone.title")}</h3></div>
      <p>{t("worktree.gone.body")}</p>
      <p className="wt-gone-sub"><code>{gone.path}</code>{left ? ` · ${left}` : ""} {t("worktree.gone.lost")}</p>
      {err ? <p className="wt-gone-err">{err}</p> : null}
      <div className="wt-gone-acts">
        <button type="button" id="wt-gone-detach" className="btn btn-sm" disabled={!!busy} aria-busy={busy === "detach" || undefined} onClick={() => { void go("detach"); }}>{t("worktree.gone.detach")}</button>
        <button type="button" id="wt-gone-remake" className="btn btn-primary btn-sm" disabled={!!busy || gone.left === "in_use"} aria-busy={busy === "remake" || undefined} onClick={() => { void go("remake"); }}>
          {gone.left === "missing" ? t("worktree.gone.makeNew") : t("worktree.gone.remake", { branch })}
        </button>
      </div>
    </section>
  );
}
