// The page's boot run (Stage 8.9e, D438; was web/core/boot.ts boot, Stage 8.8m): web/core/boot.ts calls
// bootRun(window.__piaynPage, fetch) once every feature registered and drew; tests/web-boot.test.ts calls it with a
// stand-in page.
//   /api/me, the session list, the projects and the models are asked at once (Stage 8.5a, D421: one round trip less on
//   a phone); /api/me's request takes the page's `<link rel="preload" as="fetch">` (src/static.ts: index.html's head,
//   the same mode: cors, same-origin credentials), so it starts while the bundle loads. The others go through boot's
//   own api, which shows no login on a 401: they are taken once /api/me said yes (showApp's refreshSessions takes them
//   in place of new ones); after a 401 the list's and the projects' answers are dropped (LIST.drop) and showApp asks
//   again after the sign-in. (The models' answer is only a cache: a 401 rejects it.)
import { settingsRoute } from "../lib/core-models.ts";
import { startAfterBoot } from "./after-boot.ts";

/** The page's names the boot uses (web/core/page/app.ts). */
export type BootPage = {
  LIST: { startActive(get: (p: string) => Promise<unknown>): { answer: Promise<unknown> }; drop(): void };
  loadProjects(get: (p: string) => Promise<unknown>): Promise<unknown>;
  loadModels(force: boolean, get: (p: string) => Promise<unknown>): Promise<unknown>;
  I18N: { ready(): Promise<unknown> };
  $(id: string): any;
  applyMe(me: unknown): void;
  anyConfigured: boolean;
  current: string | null;
  page: string;
  settingsTab: string;
  showSettings(tab: string): void;
  showApp(pre: unknown): Promise<unknown>;
  showLogin(): void;
};

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The boot: asks, signs in or shows the login form. */
export async function bootRun(P: BootPage, get: Fetch = fetch): Promise<void> {
  const asked = get("/api/me", { credentials: "same-origin" }).catch(() => null);
  const quiet = (p: string) => get(p, { credentials: "same-origin" }).then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.status === 401 ? "unauthorized" : res.statusText))));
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
    startAfterBoot(); // (Stage 9.1f, D442) the chunks of what is not on the first screen, at the next idle moment
    if (P.page === "settings" && !P.$("app").hidden) P.$(`st-tab-${P.settingsTab}`).focus();
  }
  else { P.LIST.drop(); P.showLogin(); }
}
