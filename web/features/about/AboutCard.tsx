// Settings > General > About (Stage 2.5v; React since Stage 8.1d, D415 — the first island; since Stage 8.7g drawn by
// web/features/general's pane, no island). Rendered inside its <section id="sg-about-card">: the title, the rows (<dl id="sg-about">) and the failure line
// (#sg-about-msg), the same ids, classes, ARIA and texts as the vanilla card it replaces. GET /api/version is
// fetched the first time the general tab shows (a restart reloads the page, so once per page); a failure is tried
// again on the next showing. Text only, never markup. (Stage 10.9o) The update block under them (./UpdateBlock.tsx).
import { Fragment, useEffect, useRef, useState } from "react";
import type { VersionInfo } from "../../../src/shared/version.ts";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { aboutRows } from "./rows.ts";
import { UpdateBlock } from "./UpdateBlock.tsx";

export function AboutCard() {
  const t = useT();
  // each selectTab("general") is a showing (0: not shown yet, or another tab)
  const shown = useStore(stores().ui, (s) => (s.settingsTab === "general" ? s.tabShown : 0));
  const [info, setInfo] = useState<Partial<VersionInfo> | null>(null);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);
  useEffect(() => {
    if (!shown || info || loading.current) return;
    loading.current = true;
    api("/api/version").then(
      (v) => { setInfo((v as Partial<VersionInfo>) || null); setFailed(false); },
      (err: unknown) => { if (!(err instanceof Error && err.message === "unauthorized")) setFailed(true); },
    ).finally(() => { loading.current = false; });
  }, [shown, info]);
  return (
    <>
      <h3 id="sg-about-h" className="card-title">{t("settings.about")}</h3>
      <dl id="sg-about" className="about-list">
        {aboutRows(info, t).map(([key, value, muted]) => (
          <Fragment key={key}>
            <dt>{t(key)}</dt>
            <dd className={muted ? "muted" : undefined}>{value}</dd>
          </Fragment>
        ))}
      </dl>
      <p id="sg-about-msg" className="pv-meta error" role="status" hidden={!failed}>{failed ? t("about.loadFailed") : ""}</p>
      {/* (Stage 10.9o, D548, D549) the update check and [Update] */}
      <UpdateBlock />
    </>
  );
}
