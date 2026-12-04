// The page's boot (Stage 8.1d, D415; the boot itself since Stage 8.8m, D429, was app.js's last microtask): web/main.tsx
// imports this. The i18n runtime first, the page's frame next (web/core/shell-start.ts: Shell into #root, Stage 8.8t) (web/core/i18n-page.ts: window.PiaynI18n, its locale, the page's static texts;
// Stage 8.8o, D433: was lib.js's first import), then the page (web/core/page-start.ts: web/lib and pageApp, one copy of
// the page modules' state), then every feature (virtual:features,
// web/features/*/index.ts by name; their top level registers: entries, hooks, SSE handlers, overlays, commands, and
// mounts), then window.PiaynBridge ({ islands, provided, ... }) and window.__piayn (web/core/test-window.ts), then the
// boot: only once everything registered (the SSE hub takes a stream's handlers when it opens, Stage 8.5c).
import "./i18n-page.ts";
import "./shell-start.ts"; // (Stage 8.8t, D430) the frame (web/core/Shell.tsx), drawn before the page and the features look for it
import "./page-start.ts";
import { install } from "./bridge.ts";
import "./chunk.ts"; // (Stage 8.8d, D435) a failed chunk import: "a new version" (its listener before any feature)
import "virtual:features";
import { installTestWindow } from "./test-window.ts";
import { settingsRoute } from "../lib/core-models.ts";

install();
installTestWindow();
boot();

/**
 * /api/me, the session list, the projects and the models are asked at once (Stage 8.5a, D421: one round trip less on a
 * phone); /api/me's request takes the page's `<link rel="preload" as="fetch">` (src/static.ts: index.html's head, the
 * same mode: cors, same-origin credentials), so it starts while this bundle loads. The others go through boot's own
 * api, which shows no login on a 401: they are taken once /api/me said yes (showApp's refreshSessions takes them in
 * place of new ones); after a 401 the list's and the projects' answers are dropped (LIST.drop) and showApp asks again
 * after the sign-in. (The models' answer is only a cache: a 401 rejects it.)
 */
async function boot(): Promise<void> {
  const P = (globalThis as any).__piaynPage;
  const asked = fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
  const quiet = (p: string) => fetch(p, { credentials: "same-origin" }).then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.status === 401 ? "unauthorized" : res.statusText))));
  const pre = { list: P.LIST.startActive(quiet), projects: P.loadProjects(quiet) };
  pre.list.answer.catch(() => {}); pre.projects.catch(() => {}); // (taken below, or dropped)
  P.loadModels(false, quiet).catch(() => {});
  // (Stage 5.7t2, D309) the saved language's dictionary when the page came without it: shown once it has come (or failed)
  await P.I18N.ready();
  const r = await asked;
  if (r && r.ok) {
    const me = await r.json().catch(() => ({}));
    P.$("logout").hidden = me.auth === "off"; // no login, nothing to sign out of
    P.applyMe(me);
    const h = location.hash.slice(1);
    if (/^\d+$/.test(h)) P.current = h;
    // not configured: settings > providers first (replace, not push: Back never lands on a view that cannot send);
    // #settings/<tab> (or the old #provider) opens that tab
    const tab = settingsRoute(h) || (!P.anyConfigured ? "providers" : null);
    if (tab) { history.replaceState(null, "", `#settings/${tab}`); P.showSettings(tab); }
    await P.showApp(pre);
    if (P.page === "settings" && !P.$("app").hidden) P.$(`st-tab-${P.settingsTab}`).focus();
  }
  else { P.LIST.drop(); P.showLogin(); }
}
