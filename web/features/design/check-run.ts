// A design check run in this tab (Stage 10.5h, D521; a lazy chunk: index.ts imports it when the open session's state
// offers a check, design.check {id, did, n, viewports, round}). The server's side is src/design/check.ts.
//  - Claimed first (POST …/design/checks/<id>/claim {tab}): the first tab wins, a later one gets 409 and stops.
//    (Stage 10.5s, SR5 S3) Only a visible tab of a browser that runs a sandboxed frame in a process of its own
//    (framesApart: desktop Chromium; Firefox, Safari and phones run it in the tab's, where the page's `while(true){}`
//    stops this tab and the 12 s timer below with it) claims; any other declines (POST …/decline {tab}): with no
//    claim from another tab soon the check is skipped, neutrally (the user, 2026-12-07: no check is fine, the canvas
//    shows the page). Lightest of the ways: no consent step, no setting, no wait for the tab to show.
//  - Each viewport in turn: a hidden iframe (sandbox="allow-scripts", never allow-same-origin: the canvas's frame) of
//    that size, off the screen (laid out: not display:none, not 0 px), framing GET …/v/<n>/check-page?size=&t=<token>,
//    whose probe (src/design/check-probe.ts) posts its measurements and the width it measured at (Stage 10.5o: the frame
//    is out of process and sized by this tab's renderer, 0×0 while this tab is busy; the probe waits for the asked width,
//    the server takes no other). Only a message from that frame's window, from an
//    opaque origin ("null"), with the claim's key (Stage 10.5s: not the token of the frame's URL) and at most 64 KiB is taken; a second load of the frame (the page went
//    somewhere else) is a blocked item; no answer in 12 s an error. The frame is removed after.
//  - The results go to …/checks/<id>/result {token, tab, viewports} (the server types, cuts and masks them again; only
//    from the tab that claimed it).
import { api } from "../../core/api.ts";

const TAB = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
/** Chromium isolates sandboxed frames (no allow-same-origin) in a process of their own since 2024 (about 126); 128 here. */
const APART_SINCE = 128;

/**
 * Whether this browser runs a sandboxed frame apart from the tab (desktop Chromium; Chrome, Edge and the like on a phone
 * do not isolate it, nor do Firefox and Safari).
 */
export function framesApart(ua: string): boolean {
  if (/Android|Mobile|iPhone|iPad|iPod|CriOS|FxiOS|EdgiOS/.test(ua)) return false;
  const m = /(?:HeadlessChrome|Chrome|Chromium)\/(\d+)/.exec(ua);
  return !!m && Number(m[1]) >= APART_SINCE;
}
const PER_VIEWPORT_MS = 12_000, MSG_MAX = 65536;
const tried = new Set<string>();
const texts = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, max).map((s) => s.slice(0, 300)) : []);
const count = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);

type Measured = { size: string; width?: number; errors: string[]; blocked: string[]; overflow: string[]; pids: number; duplicatePids: string[]; lowContrast: number; height?: number; system?: { colors: number; offColors: number; first: string[] } };
const empty = (size: string, more: Partial<Measured>): Measured => ({ size, errors: [], blocked: [], overflow: [], pids: 0, duplicatePids: [], lowContrast: 0, ...more });

/** The probe's message as the server takes it (a page could post anything: only the known fields, typed). */
function measured(size: string, d: any): Measured {
  const s = d.system && typeof d.system === "object" ? { colors: count(d.system.colors), offColors: count(d.system.offColors), first: texts(d.system.first, 5) } : undefined;
  return { size, ...(Number.isSafeInteger(d.width) && d.width >= 0 ? { width: d.width } : {}), errors: texts(d.errors, 20), blocked: texts(d.blocked, 20), overflow: texts(d.overflow, 5), pids: count(d.pids), duplicatePids: texts(d.duplicatePids, 20), lowContrast: count(d.lowContrast), ...(count(Math.ceil(Number(d.height) || 0)) ? { height: Math.ceil(Number(d.height)) } : {}), ...(s ? { system: s } : {}) };
}

function measure(src: string, size: string, key: string): Promise<Measured> {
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
      if (!d || typeof d !== "object" || d.piaynCheck !== key) return;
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
  const base = `/api/sessions/${encodeURIComponent(sid)}/design`;
  if (document.visibilityState !== "visible" || !framesApart(navigator.userAgent)) {
    try { await api(`${base}/checks/${o.id}/decline`, { method: "POST", body: JSON.stringify({ tab: TAB }) }); } catch {}
    return;
  }
  let c: any;
  try { c = await api(`${base}/checks/${o.id}/claim`, { method: "POST", body: JSON.stringify({ tab: TAB }) }); } catch { return; }
  if (!c || typeof c.token !== "string" || typeof c.key !== "string" || typeof c.did !== "string" || !Array.isArray(c.viewports)) return;
  const out: Measured[] = [];
  for (const size of c.viewports) {
    if (typeof size !== "string" || !/^\d{2,4}x\d{2,4}$/.test(size)) continue;
    out.push(await measure(`${base}/${encodeURIComponent(c.did)}/v/${Number(c.n)}/check-page?size=${size}&t=${c.token}`, size, c.key));
  }
  try { await api(`${base}/checks/${o.id}/result`, { method: "POST", body: JSON.stringify({ token: c.token, tab: TAB, viewports: out }) }); } catch {}
}
