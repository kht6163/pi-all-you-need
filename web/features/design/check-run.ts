// A design check run in this tab (Stage 10.5h, D521; a lazy chunk: index.ts imports it when the open session's state
// offers a check, design.check {id, did, n, viewports, round}). The server's side is src/design/check.ts.
//  - Claimed first (POST …/design/checks/<id>/claim {tab}): the first tab wins, a later one gets 409 and stops. A hidden
//    tab waits 2 s first, so that a visible one is the one that takes it.
//  - Each viewport in turn: a hidden iframe (sandbox="allow-scripts", never allow-same-origin: the canvas's frame) of
//    that size, off the screen (laid out: not display:none, not 0 px), framing GET …/v/<n>/check-page?size=&t=<token>,
//    whose probe (src/design/check-probe.ts) posts its measurements and the width it measured at (Stage 10.5o: the frame
//    is out of process and sized by this tab's renderer, 0×0 while this tab is busy; the probe waits for the asked width,
//    the server takes no other). Only a message from that frame's window, from an
//    opaque origin ("null"), with the token and at most 64 KiB is taken; a second load of the frame (the page went
//    somewhere else) is a blocked item; no answer in 12 s an error. The frame is removed after.
//  - The results go to …/checks/<id>/result {token, viewports} (the server types, cuts and masks them again).
import { api } from "../../core/api.ts";

const TAB = Math.random().toString(36).slice(2, 12);
const PER_VIEWPORT_MS = 12_000, MSG_MAX = 65536;
const tried = new Set<string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const texts = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, max).map((s) => s.slice(0, 300)) : []);
const count = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);

type Measured = { size: string; width?: number; errors: string[]; blocked: string[]; overflow: string[]; pids: number; duplicatePids: string[]; lowContrast: number; height?: number; system?: { colors: number; offColors: number; first: string[] } };
const empty = (size: string, more: Partial<Measured>): Measured => ({ size, errors: [], blocked: [], overflow: [], pids: 0, duplicatePids: [], lowContrast: 0, ...more });

/** The probe's message as the server takes it (a page could post anything: only the known fields, typed). */
function measured(size: string, d: any): Measured {
  const s = d.system && typeof d.system === "object" ? { colors: count(d.system.colors), offColors: count(d.system.offColors), first: texts(d.system.first, 5) } : undefined;
  return { size, ...(Number.isSafeInteger(d.width) && d.width >= 0 ? { width: d.width } : {}), errors: texts(d.errors, 20), blocked: texts(d.blocked, 20), overflow: texts(d.overflow, 5), pids: count(d.pids), duplicatePids: texts(d.duplicatePids, 20), lowContrast: count(d.lowContrast), ...(count(Math.ceil(Number(d.height) || 0)) ? { height: Math.ceil(Number(d.height)) } : {}), ...(s ? { system: s } : {}) };
}

function measure(src: string, size: string, token: string): Promise<Measured> {
  const [w, h] = size.split("x").map(Number);
  return new Promise((resolve) => {
    const f = document.createElement("iframe");
    let loads = 0, ended = false;
    const end = (m: Measured) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      f.remove();
      resolve(m);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== f.contentWindow || e.origin !== "null") return;
      const d = e.data;
      if (!d || typeof d !== "object" || d.piaynCheck !== token) return;
      let n = 0;
      try { n = JSON.stringify(d).length; } catch {}
      end(n && n <= MSG_MAX ? measured(size, d) : empty(size, { errors: ["the page's measurements were too big"] }));
    };
    const timer = setTimeout(() => end(empty(size, { errors: [`the page did not answer in ${PER_VIEWPORT_MS / 1000} s`] })), PER_VIEWPORT_MS);
    addEventListener("message", onMessage);
    f.addEventListener("load", () => { if (++loads > 1) end(empty(size, { blocked: ["the page navigated away from itself"] })); });
    f.setAttribute("sandbox", "allow-scripts");
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    f.className = "dsn-check-frame";
    f.style.cssText = `position:fixed;left:-20000px;top:0;width:${w}px;height:${h}px;border:0;pointer-events:none`;
    f.src = src;
    document.body.append(f);
  });
}

/** Takes the offered check `o` of session `sid` (once per offer round) and measures it here. */
export async function runCheck(sid: string, o: any): Promise<void> {
  if (!o || typeof o !== "object" || typeof o.id !== "string" || !/^[0-9a-f]{32}$/.test(o.id)) return;
  const key = `${sid}:${o.id}:${Number(o.round) || 0}`;
  if (tried.has(key)) return;
  tried.add(key);
  if (document.visibilityState !== "visible") await sleep(2000);
  const base = `/api/sessions/${encodeURIComponent(sid)}/design`;
  let c: any;
  try { c = await api(`${base}/checks/${o.id}/claim`, { method: "POST", body: JSON.stringify({ tab: TAB }) }); } catch { return; }
  if (!c || typeof c.token !== "string" || typeof c.did !== "string" || !Array.isArray(c.viewports)) return;
  const out: Measured[] = [];
  for (const size of c.viewports) {
    if (typeof size !== "string" || !/^\d{2,4}x\d{2,4}$/.test(size)) continue;
    out.push(await measure(`${base}/${encodeURIComponent(c.did)}/v/${Number(c.n)}/check-page?size=${size}&t=${c.token}`, size, c.token));
  }
  try { await api(`${base}/checks/${o.id}/result`, { method: "POST", body: JSON.stringify({ token: c.token, viewports: out }) }); } catch {}
}
