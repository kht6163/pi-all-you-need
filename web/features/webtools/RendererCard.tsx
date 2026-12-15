// (Stage 12.4l, D637) The renderer's card under the web-fetch switch of Settings > Extensions (./index.ts extCard 16, a
// lazy chunk): what renders pages' JavaScript now (piayn's install, the owner's own path, or one on PATH), its version
// (another than the pinned one is "not verified", Q11), the isolation check's result, [Install] / [Remove] piayn's
// copy (the install's progress polled from GET /api/webtools), the owner's own path, [Check again] and the one-line risk
// (page JavaScript runs without an OS sandbox). Routes: src/features/webtools.ts; errors: err.<code>.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { domRoot } from "../../core/dom-root.ts";
import { useT } from "../../core/i18n.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

export type RendererInfo = {
  state: "none" | "installing" | "installed" | "failed";
  source?: "setting" | "piayn" | "path";
  path?: string;
  setting?: string;
  version?: string;
  pinned: boolean;
  pinnedVersion?: string;
  got?: number;
  total?: number;
  canary: "pass" | "fail" | "untested";
  why?: string;
};
type Err = { code?: string; message?: string; params?: Record<string, unknown> };
const errText = (e: unknown) => { const x = e as Err; return requestErrorText(x?.code, x?.message, x?.params); };
const mb = (n: number | undefined) => ((n ?? 0) / 1048576).toFixed(1);

export function RendererCard(): ReactNode {
  const tr = useT();
  const [info, setInfo] = useState<RendererInfo | undefined>(undefined);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const live = useRef(true);
  const load = async () => {
    try {
      const r: any = await api("/api/webtools");
      if (!live.current) return;
      setInfo(r?.renderer);
      return r?.renderer as RendererInfo | undefined;
    } catch (e) { if (live.current) setMsg({ ok: false, text: errText(e) }); }
  };
  useEffect(() => {
    live.current = true;
    void load().then((r) => { if (live.current) setPath(r?.setting ?? ""); });
    return () => { live.current = false; };
  }, []);
  // (an install runs on the server: its progress every second until it ends)
  useEffect(() => {
    if (info?.state !== "installing") return;
    const id = setInterval(() => void load(), 1000);
    return () => clearInterval(id);
  }, [info?.state]);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setMsg(null);
    try { await f(); } catch (e) { setMsg({ ok: false, text: errText(e) }); } finally { setBusy(false); await load(); }
  };
  const install = () => act(() => api("/api/webtools/renderer/install", { method: "POST", body: "{}" }));
  const remove = () => act(() => api("/api/webtools/renderer", { method: "DELETE" }));
  const savePath = (value: string) => act(async () => { await api("/api/webtools/renderer", { method: "POST", body: JSON.stringify({ path: value.trim() }) }); setPath(value.trim()); });
  const check = () => act(async () => {
    const r: any = await api("/api/webtools/renderer/check", { method: "POST", body: "{}" });
    setMsg(r?.canary === "pass" ? { ok: true, text: tr("wt.rd.canaryOk") } : { ok: false, text: tr("wt.rd.canaryFailed", { why: r?.why ?? "" }) });
  });

  const i = info;
  const installing = i?.state === "installing";
  const status = !i ? "…"
    : installing ? tr("wt.rd.installing", { got: mb(i.got), total: mb(i.total) })
    : i.path ? tr("wt.rd.installed", { version: i.version ?? "?", path: i.path })
    : tr("wt.rd.none");
  const canary = i?.path ? (i.canary === "pass" ? tr("wt.rd.canaryOk") : i.canary === "fail" ? tr("wt.rd.canaryFailed", { why: i.why ?? "" }) : tr("wt.rd.canaryUntested")) : "";
  const changed = path.trim() !== (i?.setting ?? "");
  return (
    <div className="wt-sx wt-rd" data-pid="wt-renderer">
      <p className="wt-rd-title">{tr("wt.rd.title")}</p>
      <p className="wt-sx-status" id="wt-rd-status">{status}{i?.path && !i.pinned ? <span className="wt-rd-unverified" id="wt-rd-unverified"> · {tr("wt.rd.unverified")}</span> : null}</p>
      {canary ? <p className="wt-sx-status" id="wt-rd-canary" data-canary={i?.canary}>{canary}</p> : null}
      {i?.state === "failed" && i.why ? <p className="wt-sx-msg" data-ok="0" role="alert">{requestErrorText(i.why)}</p> : null}
      <div className="wt-sx-actions">
        {i?.source === "piayn" ? null : <button type="button" className="btn btn-sm" id="wt-rd-install" disabled={busy || installing || !i} onClick={() => void install()}>{tr("wt.rd.install", { version: i?.pinnedVersion ?? "" })}</button>}
        {i?.source === "piayn" ? <button type="button" className="btn btn-outline btn-sm" id="wt-rd-remove" disabled={busy || installing} onClick={() => void remove()}>{tr("wt.rd.remove")}</button> : null}
        {i?.path ? <button type="button" className="btn btn-outline btn-sm" id="wt-rd-check" disabled={busy || installing} onClick={() => void check()}>{tr("wt.rd.check")}</button> : null}
      </div>
      <p className="wt-sx-guide" id="wt-rd-risk">{tr("wt.rd.risk")}</p>
      <label className="wt-sx-row">
        <span>{tr("wt.rd.path")}</span>
        <input id="wt-rd-path" type="text" spellCheck={false} autoComplete="off" placeholder="/usr/local/bin/obscura" value={path} disabled={busy} onChange={(e) => setPath(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && changed) { e.preventDefault(); void savePath(path); } }} />
      </label>
      <div className="wt-sx-actions">
        <button type="button" className="btn btn-outline btn-sm" id="wt-rd-path-save" disabled={busy || !changed} onClick={() => void savePath(path)}>{tr("wt.rd.pathSave")}</button>
      </div>
      {msg ? <p className="wt-sx-msg" data-ok={msg.ok ? "1" : "0"} role={msg.ok ? "status" : "alert"}>{msg.text}</p> : null}
    </div>
  );
}

/** Draws the card in `host` (./index.ts extCard 16). */
export function rendererCard(host: HTMLElement): void {
  if (!host.isConnected) return;
  domRoot(host, RendererCard, {});
}
