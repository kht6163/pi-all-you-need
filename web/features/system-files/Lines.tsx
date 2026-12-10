// Which SYSTEM.md and APPEND_SYSTEM.md are in use (Stage 11.1l; D564's files, src/system-files.ts), read-only: one line
// per name — "SYSTEM.md: The project's file · <path>" (or the global one, "None", the switch off: "Off (Settings >
// Extensions)"), a cut one says so, and a copy button for the path (the page's copyText). GET /api/system-files
// [?project=<id>] each time the pane shows. `project` absent: the global ones (Settings > General's card); given: that
// project's (a row of Settings > Projects). The texts are the dictionaries' (sysfiles.*); no file text is ever shown.
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { Icon } from "../../ui/controls.tsx";
import type { SystemFileRow, SystemFilesAnswer } from "../../../src/shared/system-files.ts";

const NAMES = [["system", "SYSTEM.md"], ["append", "APPEND_SYSTEM.md"]] as const;

export default function SystemFilesLines({ tab, project, cls }: { tab: string; project?: string; cls?: string }) {
  const t = useT();
  const shown = usePaneShown(tab);
  const [a, setA] = useState<SystemFilesAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<{ name: string; ok: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    api(`/api/system-files${project ? `?project=${encodeURIComponent(project)}` : ""}`)
      .then((r) => { if (live) { setA(r as SystemFilesAnswer); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [project, shown]);
  if (!a) return failed ? <p className={`sysf ${cls ?? ""}`}><span className="sysf-line">{t("sysfiles.error")}</span></p> : null;
  const copy = async (name: string, path: string) => {
    const ok = await page.copyText(path).catch(() => false);
    setCopied({ name, ok });
  };
  const state = (f: SystemFileRow | null) => {
    if (!a.enabled) return t("sysfiles.off");
    if (!f) return t("sysfiles.none");
    const s = t(f.scope === "project" ? "sysfiles.project" : "sysfiles.global");
    return f.truncated ? `${s} · ${t("sysfiles.cut")}` : s;
  };
  return (
    <div className={`sysf ${cls ?? ""}`} data-sysf={project ?? ""}>
      {NAMES.map(([k, name]) => {
        const f = a.enabled ? a[k] : null;
        return (
          <div key={k} className="sysf-line" data-sysf-kind={k}>
            <span className="sysf-text"><span className="sysf-name">{name}</span>: <span className="sysf-state">{state(f)}</span>{f ? <> · <span className="sysf-path">{f.path}</span></> : null}</span>
            {f ? (
              <button type="button" className="icon-btn sysf-copy" data-sysf-copy={k} title={t("sysfiles.copy", { name })} aria-label={t("sysfiles.copy", { name })} onClick={() => void copy(name, f.path)}><Icon name="copy" /></button>
            ) : null}
          </div>
        );
      })}
      <span className="sysf-msg" role="status" hidden={!copied}>{copied ? t(copied.ok ? "sysfiles.copied" : "sysfiles.copyFailed", { name: copied.name }) : ""}</span>
    </div>
  );
}
