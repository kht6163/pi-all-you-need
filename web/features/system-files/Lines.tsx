// Which SYSTEM.md and APPEND_SYSTEM.md are in use (Stage 11.1l; D564's files, src/system-files.ts), read-only: one line
// per name — "SYSTEM.md: The project's file · <path>" (or the global one, "None", the switch off: "Off (Settings >
// Extensions)"), a cut one says so, and a copy button for the path (the page's copyText). GET /api/system-files
// [?project=<id>] when drawn and each time the pane shows (not when it hides); `at` given: each time it changes while
// the pane shows instead (Stage 12.3w: a row of Settings > Projects asks once the tab's list came again, so a project
// removed elsewhere — another tab, the CLI — is out of it by then, not asked for and answered 404 on coming back to the
// tab, nor on closing Settings, as it was). `project` absent: the global ones (Settings > General's card); given: that
// project's (a row of Settings > Projects). The texts are the dictionaries' (sysfiles.*); no file text is ever shown.
import { useEffect, useRef, useState } from "react";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { Icon } from "../../ui/controls.tsx";
import type { SystemFileRow, SystemFilesAnswer } from "../../../src/shared/system-files.ts";

const NAMES = [["system", "SYSTEM.md"], ["append", "APPEND_SYSTEM.md"]] as const;

export default function SystemFilesLines({ tab, project, cls, at }: { tab: string; project?: string; cls?: string; at?: number }) {
  const t = useT();
  const shown = usePaneShown(tab);
  // what asks again: a showing, or (`at` given) a new list while the pane shows; hidden: nothing
  const when = shown ? (at ?? shown) : 0;
  // the last request: its project, its showing (or list) and number; an answer is taken only for the newest. Asked once
  // for each: not again when the pane hides, nor when React runs the effect again for the same one.
  const asked = useRef<{ key: string; when: number; n: number } | null>(null);
  const [a, setA] = useState<SystemFilesAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<{ name: string; ok: boolean } | null>(null);
  useEffect(() => {
    const key = project ?? "", was = asked.current;
    if (was && was.key === key && (was.when === when || !when)) return;
    const n = (was?.n ?? 0) + 1;
    asked.current = { key, when, n };
    const mine = () => asked.current?.n === n;
    api(`/api/system-files${project ? `?project=${encodeURIComponent(project)}` : ""}`)
      .then((r) => { if (mine()) { setA(r as SystemFilesAnswer); setFailed(false); } })
      .catch(() => { if (mine()) setFailed(true); });
  }, [project, when]);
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
