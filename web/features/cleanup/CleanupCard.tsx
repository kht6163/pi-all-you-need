// Settings > Projects' cleanup card (Stage 6.0l, D334; React since Stage 8.2j): drawn into the <section id="cu-card">
// the settingsTab hook put under the project list: its title, a hint and the button that opens the sheet.
// (Stage 11.2d, D568) When sessions were left without their parent (GET /api/cleanup/orphans, asked once as the card
// shows), a line says how many and a second button opens the sheet on them; none (or the ask failed): nothing more.
// (Stage 11.9z, D604) A third: the worktrees and branches no session uses, one project at a time (the open session's
// first) — no git runs until the sheet shows (an SSH project's host is not reached by the card).
// (Stage 12.1v, D624) A fourth: the sessions' temporary files (nothing is looked at until the sheet shows).
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { openCleanup } from "./store.ts";
import { page } from "../../core/page-ref.ts";

export function CleanupCard() {
  const t = useT();
  const [orphans, setOrphans] = useState(0);
  useEffect(() => {
    let live = true;
    api("/api/cleanup/orphans").then((r: any) => { if (live && r && Array.isArray(r.sessions)) setOrphans(r.sessions.length); }, () => {});
    return () => { live = false; };
  }, []);
  return (
    <>
      <h3 id="cu-card-title" className="card-title">{t("cleanup.cardTitle")}</h3>
      <p className="field-hint cu-card-hint">{t("cleanup.cardHint")}</p>
      <button id="cu-open" className="btn btn-outline cu-open" type="button" onClick={() => openCleanup()}><Icon name="archive" /><span>{t("cleanup.open")}</span></button>
      {orphans ? (
        <>
          <p id="cu-orphans-hint" className="field-hint cu-card-hint">{t("cleanup.cardOrphans", { count: orphans })}</p>
          <button id="cu-open-orphans" className="btn btn-outline cu-open" type="button" onClick={() => openCleanup("orphans")}><Icon name="users" /><span>{t("cleanup.openOrphans")}</span></button>
        </>
      ) : null}
      <p className="field-hint cu-card-hint">{t("cleanup.gitCardHint")}</p>
      <button id="cu-open-git" className="btn btn-outline cu-open" type="button" onClick={() => openCleanup("git", page.currentProjectId?.() || "")}><Icon name="git-branch" /><span>{t("cleanup.gitOpen")}</span></button>
      <p className="field-hint cu-card-hint">{t("cleanup.tmpCardHint")}</p>
      <button id="cu-open-tmp" className="btn btn-outline cu-open" type="button" onClick={() => openCleanup("tmp")}><Icon name="file" /><span>{t("cleanup.tmpOpen")}</span></button>
    </>
  );
}
