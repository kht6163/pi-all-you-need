// (Stage 12.4h, D637; design .wt/notes/12.4/design-web-tools.md §2.1–§2.2) SearXNG under the web-search switch of
// Settings > Extensions (./index.ts extCard 15, a lazy chunk): its URL, [Save], [Test], [Forget] and a status line.
// A loopback, private or tailnet address is asked about first (409 web_confirm_local {net}: the confirm dialog, then the
// same save with allowLocal); a public one needs https (the server says web_public_http). Routes:
// src/features/webtools.ts; errors: err.<code> (requestErrorText).
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { domRoot } from "../../core/dom-root.ts";
import { t, useT } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

type Saved = { url: string; net: string; savedAt: number; tested?: { at: number; results: number } };
type Err = { code?: string; message?: string; params?: Record<string, unknown> };

const errText = (e: unknown) => { const x = e as Err; return requestErrorText(x?.code, x?.message, x?.params); };
const timeText = (at: number) => new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });

async function confirmLocal(net: unknown, url: string): Promise<boolean> {
  const n = net === "loopback" || net === "tailnet" ? net : "private";
  return page.confirmDanger({
    title: () => t("wt.sx.localTitle"),
    body: () => [["cf-warn", t("wt.sx.localBody", { net: t(`wt.sx.net.${n}`), url })]],
    ok: () => t("wt.sx.localYes"),
    cancel: () => t("ctx.cancel"),
    plain: true,
  });
}

export function SearxngCard(): ReactNode {
  const tr = useT();
  const [saved, setSaved] = useState<Saved | null | undefined>(undefined);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    api("/api/webtools").then((r: any) => { if (!live) return; setSaved(r?.searxng ?? null); setUrl(r?.searxng?.url ?? ""); }, (e) => { if (live) { setSaved(null); setMsg({ ok: false, text: errText(e) }); } });
    return () => { live = false; };
  }, []);

  const save = async (value: string) => {
    setBusy(true);
    setMsg(null);
    try {
      for (let allowLocal = false; ; allowLocal = true) {
        try {
          const r: any = await api("/api/webtools/searxng", { method: "POST", body: JSON.stringify({ url: value.trim(), ...(allowLocal ? { allowLocal } : {}) }) });
          setSaved(r?.searxng ?? null);
          if (!r?.searxng) setUrl("");
          return;
        } catch (e) {
          const x = e as Err;
          if (x?.code === "web_confirm_local" && !allowLocal) {
            if (await confirmLocal(x.params?.net, value.trim())) continue;
            return;
          }
          throw e;
        }
      }
    } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r: any = await api("/api/webtools/searxng/test", { method: "POST", body: "{}" });
      const n = Number(r?.results) || 0;
      setSaved((s) => (s ? { ...s, tested: { at: Date.now(), results: n } } : s));
      setMsg({ ok: true, text: t("wt.sx.testOk", { n }) + (Array.isArray(r?.unresponsive) && r.unresponsive.length ? ` ${t("wt.sx.unresponsive", { list: r.unresponsive.join(", ") })}` : "") });
    } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    finally { setBusy(false); }
  };

  const status = saved === undefined ? "…" : saved ? [tr("wt.sx.saved", { net: tr(`wt.sx.net.${saved.net}`) }), saved.tested ? tr("wt.sx.tested", { at: timeText(saved.tested.at), n: saved.tested.results }) : ""].filter(Boolean).join(" · ") : tr("wt.sx.none");
  const changed = url.trim() !== (saved?.url ?? "");
  return (
    <div className="wt-sx" data-pid="wt-searxng">
      <label className="wt-sx-row">
        <span>{tr("wt.sx.url")}</span>
        <input id="wt-sx-url" type="url" inputMode="url" spellCheck={false} autoComplete="off" placeholder="http://127.0.0.1:8899" value={url} disabled={busy} onChange={(e) => setUrl(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && url.trim() && changed) { e.preventDefault(); void save(url); } }} />
      </label>
      <div className="wt-sx-actions">
        <button type="button" className="btn btn-sm" id="wt-sx-save" disabled={busy || !url.trim() || !changed} onClick={() => void save(url)}>{tr("wt.sx.save")}</button>
        <button type="button" className="btn btn-outline btn-sm" id="wt-sx-test" disabled={busy || !saved || changed} onClick={() => void test()}>{tr("wt.sx.test")}</button>
        {saved ? <button type="button" className="btn btn-outline btn-sm" id="wt-sx-clear" disabled={busy} onClick={() => void save("")}>{tr("wt.sx.clear")}</button> : null}
      </div>
      <p className="wt-sx-status" id="wt-sx-status">{status}</p>
      {msg ? <p className="wt-sx-msg" data-ok={msg.ok ? "1" : "0"} role={msg.ok ? "status" : "alert"}>{msg.text}</p> : null}
      <p className="wt-sx-guide">{tr("wt.sx.guide")}</p>
    </div>
  );
}

/** Draws the card in `host` (./index.ts extCard 15). */
export function searxngCard(host: HTMLElement): void {
  if (!host.isConnected) return;
  domRoot(host, SearxngCard, {});
}
