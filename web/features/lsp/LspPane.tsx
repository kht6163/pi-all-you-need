// Settings > LSP (Stage 3.9p, D176; React since Stage 8.2a, D417). The projects' language servers (GET /api/lsp,
// src/features/lsp.ts): one card per (project, server) with its state, memory (a local server's process tree; an SSH
// host's when it can be read), uptime, restarts, folders (the project root and the worktrees its sessions work in),
// open files, the last error and the end of its stderr (folded). Restart starts it again now; Stop stops it (it starts
// again on its next use). Reloaded every 3 s while the tab shows. A server appears once a session of its project used
// it. The "lsp" switch (Settings > Extensions) off: a banner says so. Every string the server sends is text.
// (Stage 11.8a) The last error in the page's words: its code's text (err.lsp_*), the program's own words after a dash
// (MCP's card does the same, web/lib/mcp.ts); a code the page has no text for: the server's sentence.
import { useEffect, useRef, useState } from "react";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { useT, type t as T } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { registerErrors, requestErrorText } from "../../lib/core-errors.ts";
import { displayPath } from "../../lib/core-pane.ts";
import { projectLabel } from "../../lib/core-sessions.ts";

// (Stage 11.8a) a server's last error (src/lsp/manager.ts LspFault)
registerErrors({
  lsp_not_here: "lsp.err.notHere", lsp_not_installed: "lsp.err.notInstalled", lsp_prepare_failed: "lsp.err.prepareFailed",
  lsp_start_failed: "lsp.err.startFailed", lsp_protocol: "lsp.err.protocol", lsp_init_failed: "lsp.err.initFailed",
  lsp_not_found: "lsp.err.notFound", lsp_killed: "lsp.err.killed", lsp_exited: "lsp.err.exited",
});

export type LspServer = {
  key: string;
  server: string;
  version?: string;
  state: string;
  projectId: string;
  projectName?: string;
  memoryMB?: number;
  startedAt?: number;
  restarts?: number;
  openDocs?: number;
  pid?: number;
  typescript?: string;
  folders?: string[];
  lastError?: string;
  error?: { code?: string; params?: Record<string, unknown> };
  stderr?: string;
};

/** A card's last error as text: its code's (and its detail after a dash), else the server's lastError. */
export function lspErrorText(s: LspServer): string {
  const raw = s.lastError ?? "";
  const code = s.error?.code;
  if (!raw || typeof code !== "string") return raw;
  const p = s.error?.params && typeof s.error.params === "object" ? s.error.params : {};
  const text = requestErrorText(code, raw, p);
  return text === raw || typeof p.detail !== "string" || !p.detail ? text : `${text} — ${p.detail}`;
}
export type LspAnswer = { enabled?: boolean; servers?: LspServer[] };

/** How long ago `ms` is, short: seconds, minutes, then hours to a tenth. */
export function lspAge(ms: number, t: typeof T): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return t("lsp.ageS", { n: s });
  if (s < 3600) return t("lsp.ageM", { n: Math.round(s / 60) });
  return t("lsp.ageH", { n: Math.round(s / 360) / 10 });
}

/** A card's facts in order: [text key, value]; an empty value is left out. */
export function lspFacts(s: LspServer, t: typeof T, now: number): [string, string][] {
  const facts: [string, unknown][] = [
    ["lsp.memory", typeof s.memoryMB === "number" ? `${s.memoryMB} MB` : s.state === "running" ? "—" : ""],
    ["lsp.uptime", s.startedAt ? lspAge(now - s.startedAt, t) : ""],
    ["lsp.restarts", s.restarts ? s.restarts : ""],
    ["lsp.openDocs", s.state === "running" ? s.openDocs : ""],
    ["lsp.pid", s.pid ?? ""],
    ["lsp.typescript", s.typescript ? t(`lsp.ts.${s.typescript}`) : ""],
  ];
  return facts.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]);
}

function LspCard({ s, busy, act }: { s: LspServer; busy: string; act: (key: string, action: string) => void }) {
  const t = useT();
  const p = (page.projects() ?? []).find((x) => x.id === s.projectId);
  const folder = (f: string) => (p ? String(displayPath(f, p.path === f ? "" : p.path)).replace(/^~\//, "./") : f);
  const btn = (action: "restart" | "stop") => (
    <button className="btn" type="button" onClick={() => act(s.key, action)}
      disabled={busy === s.key || (action === "stop" && s.state !== "running" && s.state !== "starting")}>{t(`lsp.${action}`)}</button>
  );
  return (
    <div className="slsp-card" data-key={s.key} data-state={s.state}>
      <div className="slsp-head">
        <span className="slsp-server">{s.version || s.server}</span>
        <span className="slsp-state">{t(`lsp.state.${s.state}`) || s.state}</span>
        <span className="slsp-project">{p ? projectLabel(p) : s.projectName || s.projectId}</span>
      </div>
      <div className="slsp-facts">
        {lspFacts(s, t, Date.now()).map(([k, v]) => (
          <span key={k} className="slsp-fact"><span className="slsp-k">{t(k)}</span><span className="slsp-v">{v}</span></span>
        ))}
      </div>
      <ul className="slsp-folders">
        {(s.folders ?? []).map((f, i) => <li key={i} className="slsp-folder">{folder(f)}</li>)}
      </ul>
      {s.lastError ? <p className="slsp-error">{lspErrorText(s)}</p> : null}
      {s.stderr ? <details className="slsp-stderr"><summary>{t("lsp.stderr")}</summary><pre className="slsp-pre">{s.stderr}</pre></details> : null}
      <div className="slsp-acts">{btn("restart")}{btn("stop")}</div>
    </div>
  );
}

export default function LspPane() {
  const t = useT();
  const shown = usePaneShown("lsp");
  const [got, setGot] = useState<{ r: LspAnswer | null; failed: boolean } | null>(null);
  const [busy, setBusy] = useState("");
  const [reloads, setReloads] = useState(0);
  const busyRef = useRef("");
  const seq = useRef(0);
  useEffect(() => {
    if (!shown) return;
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const my = ++seq.current;
      let r: LspAnswer | null = null, failed = false;
      try { r = (await api("/api/lsp")) as LspAnswer; } catch { failed = true; }
      if (!alive || my !== seq.current) return;
      setGot({ r, failed });
      timer = setTimeout(load, 3000);
    };
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [shown, reloads]);
  const act = async (key: string, action: string) => {
    if (busyRef.current) return;
    busyRef.current = key;
    setBusy(key);
    try { await api("/api/lsp", { method: "POST", body: JSON.stringify({ action, key }) }); }
    catch (e) {
      const err = e as { code?: string; message?: string; params?: unknown };
      page.notice(err.code ? requestErrorText(err.code, err.message, err.params) : t("lsp.actFailed"), "error");
    } finally { busyRef.current = ""; setBusy(""); setReloads((n) => n + 1); }
  };
  const r = got?.r ?? null;
  const servers = Array.isArray(r?.servers) ? r!.servers! : [];
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.lsp.lede")}</p>
      <p id="slsp-off" className="pv-banner" hidden={!r || r.enabled !== false}>{t("lsp.off")}</p>
      <div id="slsp-list" className="slsp-list">
        {!got ? null
          : got.failed ? <p className="pv-banner">{t("lsp.loadFailed")}</p>
          : !servers.length ? <p className="slsp-empty">{t("lsp.empty")}</p>
          : servers.map((s) => <LspCard key={s.key} s={s} busy={busy} act={act} />)}
      </div>
    </div>
  );
}
