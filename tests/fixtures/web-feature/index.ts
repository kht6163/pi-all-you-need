// (Stage 8.8b, D431) The browser e2e's test feature: one more web/features folder that only the e2e's fragment servers
// build in (their PIAYN_WEB_EXTRA, src/web-build.ts; tests/helpers/e2e-suite.ts E2E_FEATURE), never a production
// bundle (tests/web-build.test.ts). It registers through the page API a feature uses, in the names that stay while
// their insides move (design 8.8 §2.3 E1): entries.ts entry, lifecycle.ts onForget / onClose, hub.ts hook, sse.ts sse, layers.ts
// overlay, commands.ts command (and lib's registerCommand for the entry). The steps of tests/e2e.test.ts read what it
// records in window.e2eFragment (the modules too: a composer text that starts with "!" is taken by its submit
// handler); it was the fragments app.d/zz-e2e.js and css.d/zz-e2e.css until then (Stage 3.0o-3.2b).
import { hook } from "../../../web/core/hub.ts";
import { overlay } from "../../../web/core/layers.ts";
import { sse } from "../../../web/core/sse.ts";
import { command } from "../../../web/core/commands.ts";
import { entry } from "../../../web/core/entries.ts";
import { registerCommand } from "../../../web/lib/core-composer.ts";
import { page } from "../../../web/core/page-ref.ts";
import { onClose, onForget } from "../../../web/core/lifecycle.ts";
// (its e2e.css is the folder's stylesheet: src/web-build.ts cssFiles takes an extra folder's *.css, last; never imported)

const w = window as any;
/** The page object (web/core/page/app.ts, what window.__piayn reads), read when a handler runs: window.__piayn itself is a
 *  lazy chunk since Stage 11.4i (web/core/test-window-late.ts), not always here by the list feed's first event. */
const pg = () => w.__piaynPage as { current: string | null; hub: { session: EventSource | null; list: EventSource | null } };

// Every fetch the page made, in the order they started. This module runs after app.js's boot asked /api/me (a module
// comes after the classic scripts): what started before it was loaded is read from the page's resource timing (a
// fetch's entry lands when it ends), the rest is seen by a wrapper as it is called.
const loaded = performance.now();
const calls: { t: number; url: string }[] = [];
const path = (u: string) => { try { const x = new URL(u, location.href); return x.origin === location.origin ? x.pathname + x.search : u; } catch { return u; } };
new PerformanceObserver((list) => {
  for (const e of list.getEntries() as PerformanceResourceTiming[]) if (e.initiatorType === "fetch" && e.startTime < loaded) calls.push({ t: e.startTime, url: path(e.name) });
}).observe({ type: "resource", buffered: true });
const pageFetch = window.fetch;
window.fetch = (url: RequestInfo | URL, init?: RequestInit) => { calls.push({ t: performance.now(), url: String(url) }); return pageFetch(url, init); };

const ran: string[] = [];
const seen: string[] = [];
const closed: string[] = [];
registerCommand({ name: "e2e-cmd", args: true, session: true });
w.e2eFragment = {
  get fetches() { return [...calls].sort((a, b) => a.t - b.t).map((c) => c.url); },
  // (Stage 8.8y4) with their start times: boot asks /api/me and the list in one go (8.5a), so their starts can be the
  // same in the page's clock (coarsened) and the sort above then keeps the order the entries ended in
  get starts() { return [...calls].sort((a, b) => a.t - b.t); },
  // the page's lib and the app's hub as this feature found them when it loaded
  lib: typeof registerCommand,
  app: typeof (page.has("on") ? page.on : undefined),
  ran,
  sse: seen,
  closed,
};

// (Stage 3.0r) handlers of the streams' `sessions` event, which each stream sends first when it opens: one on both
// streams says which it ran on, one on each stream alone runs right after it there
sse("sessions", (ev: any) => { seen.push(ev.target === pg().hub.session ? "session" : ev.target === pg().hub.list ? "list" : "?"); }, 15, "both");
sse("sessions", () => { seen.push("list-only"); }, 16, "list");
sse("sessions", () => { seen.push("session-only"); }, 17, "session");
// (Stage 3.0o) entries in the launcher (115), the session menu (145) and the project header menu (25; a hidden one at 5)
entry("launcher", 115, (L) => L.act("e2e launcher entry", "plus", () => ran.push("launcher")));
entry("sessionMenu", 145, (menu) => menu.item({ act: "e2e", icon: "plus", text: "e2e menu item", run: (s: { id: string }) => ran.push(`menu:${s.id}`) }));
entry("headMenu", 25, (menu) => menu.item({ act: "e2e", icon: "plus", text: "e2e head item", run: (p: { id: string }) => ran.push(`head:${p.id}`) }));
entry("headMenu", 5, (menu) => menu.item({ act: "e2e-hidden", icon: "plus", text: "e2e hidden item", hidden: true, run: () => ran.push("hidden") }));
// a composer text that starts with "!" is this feature's (nothing is sent)
hook("submit", 50, ({ value }: { value: string }) => value.startsWith("!") && ran.push(`submit:${value}`) > 0);
// (Stage 3.0p) the session's end; the open session is already none in sessionClose's later handlers
onForget(45, (id) => ran.push(`forget:${id}`));
onClose(185, (id) => ran.push(`close:${id}:${pg().current}`));
// (Stage 3.0s) an overlay of its own, closed on the occasions it names: the login form (after the launcher, at 45), a
// hash change, an overlay opening; it records the hash and whether the launcher is closed
overlay("e2e", () => closed.push(`${location.hash}:${document.getElementById("launcher")!.hidden}`), { login: 45, hashchange: 15, "open:overlay": 5 });
// (Stage 3.2b) a slash command of its own: its entry above, its runner here
command("e2e-cmd", (arg, sid) => { ran.push(`cmd:${arg}:${sid}`); });
