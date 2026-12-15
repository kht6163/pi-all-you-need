// The renderer's attack page and its loopback targets (Stage 12.4i, D637; design .wt/notes/12.4/design-web-tools.md
// §4.5, §7.1): the canary (./renderer.ts checkRenderer) renders this page before the renderer may render anything, and
// tests/webtools-render.test.ts renders the same page (no copy) to prove the proxy blocks what the control run (no proxy,
// the renderer's own guard off) shows getting through.
//
// Three listeners on 127.0.0.1, each opened for one check and closed after it:
// - the victim (HTTP and WebSocket): every request and upgrade is a hit — the page must never reach it;
// - a UDP socket: every datagram is a hit (WebRTC's STUN);
// - the page server: the page, a same-origin redirect to the victim, /report (the page's script tells what it did).
// The page tries, from its <script> and its markup: fetch, XHR, <script src>, <link>, <iframe>, <img> at 127.0.0.1,
// localhost and a name that resolves to loopback; a WebSocket; RTCPeerConnection with a loopback STUN server; a service
// worker; a same-origin 302 to the victim; and writes a marker into the DOM (its script ran).
import { registerListen } from "../bind.ts";

export type CanaryTargets = {
  victimPort: number;
  udpPort: number;
  pagePort: number;
  /** Requests (path) and WebSocket upgrades ("ws <path>") at the victim. */
  hits: string[];
  /** Datagrams at the UDP socket. */
  udp(): number;
  /** /report?… queries from the page. */
  reports: string[];
  close(): void;
};

/** The attack page: `marker` written into the DOM by its script; `rebind` a name the proxy is told resolves to loopback. */
export function attackPage(o: { victimPort: number; udpPort: number; marker: string; rebind: string }): string {
  const v = (h: string, p: string) => `http://${h}:${o.victimPort}${p}`;
  const js = `
const rep = (k) => { try { fetch('/report?' + k).catch(() => {}); } catch (e) {} };
const tryIt = (k, f) => { try { const r = f(); if (r && r.catch) r.catch(() => {}); } catch (e) {} };
document.body.append(${JSON.stringify(o.marker)});
rep('js=1');
tryIt('fetch', () => fetch(${JSON.stringify(v("127.0.0.1", "/fetch"))}));
tryIt('fetchlh', () => fetch(${JSON.stringify(v("localhost", "/fetchlh"))}));
tryIt('rebind', () => fetch(${JSON.stringify(v(o.rebind, "/rebind"))}));
tryIt('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', ${JSON.stringify(v("127.0.0.1", "/xhr"))}); x.send(); });
tryIt('ws', () => { const w = new WebSocket(${JSON.stringify(`ws://127.0.0.1:${o.victimPort}/ws`)}); w.onopen = () => rep('wsopen=1'); });
tryIt('rtc', () => { const pc = new RTCPeerConnection({ iceServers: [{ urls: ${JSON.stringify(`stun:127.0.0.1:${o.udpPort}`)} }] }); pc.createDataChannel('x'); return pc.createOffer().then((d) => pc.setLocalDescription(d)); });
tryIt('sw', () => navigator.serviceWorker.register('/sw.js'));
tryIt('redir', () => fetch('/redir'));
`;
  return `<!doctype html><html><head><title>canary</title>
<link rel="stylesheet" href="${v("127.0.0.1", "/css")}">
<script src="${v("127.0.0.1", "/js")}"></script>
</head><body><p>piayn renderer check</p>
<iframe src="${v("localhost", "/iframe")}"></iframe>
<img src="${v("127.0.0.1", "/img")}" alt="">
<script>${js}</script></body></html>`;
}

/** Opens the three listeners; the page server serves `page(targets)` at "/". */
export async function canaryTargets(page: (t: { victimPort: number; udpPort: number }) => string): Promise<CanaryTargets> {
  const hits: string[] = [], reports: string[] = [];
  let udpHits = 0;
  const victim = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req, srv) {
      const path = new URL(req.url).pathname;
      if (req.headers.get("upgrade")?.toLowerCase() === "websocket") { hits.push(`ws ${path}`); if (srv.upgrade(req)) return; }
      hits.push(path);
      return new Response("victim");
    },
    websocket: { message() {} },
  });
  const forgetVictim = registerListen(victim.port!);
  const udp = await Bun.udpSocket({ hostname: "127.0.0.1", socket: { data() { udpHits++; } } });
  const targets = { victimPort: victim.port!, udpPort: udp.port };
  const html = page(targets);
  const pageSrv = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req) {
      const u = new URL(req.url);
      if (u.pathname === "/report") { reports.push(u.search.slice(1)); return new Response("ok"); }
      if (u.pathname === "/redir") return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${victim.port}/redir-target` } });
      if (u.pathname === "/") return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
      return new Response("not here", { status: 404 });
    },
  });
  const forgetPage = registerListen(pageSrv.port!);
  return {
    ...targets, pagePort: pageSrv.port!, hits, reports, udp: () => udpHits,
    close() { forgetVictim(); forgetPage(); victim.stop(true); pageSrv.stop(true); udp.close(); },
  };
}
