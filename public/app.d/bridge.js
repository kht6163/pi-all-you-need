// The vanilla side of the bridge to the React parts (Stage 8.1d, D415; design 8.0 §4.3; gone in 8.8 with app.js).
// window.PiaynBridge is made here, before the module bundle (web/main.tsx, a deferred module script after app.js)
// runs: web/core/bridge.ts fills it (stores, mount, unmount, hook) and resolves `ready` once every feature has
// registered. app.js's boot waits for `ready` before it applies /api/me and shows the page. DOMContentLoaded comes
// after every deferred and module script has run, so a page without the module script, or whose bundle failed to load
// or threw, resolves then (nothing of React shows; the vanilla page still works).
// What app.js lends the React side is `legacy` (typed in web/core/globals.ts; the list shrinks wave by wave).
window.PiaynBridge = (() => {
  let resolve;
  const ready = new Promise((r) => { resolve = r; });
  document.addEventListener("DOMContentLoaded", () => resolve(), { once: true });
  // (Stage 8.2a) projects: the list as it is when called; notice: the line above the composer
  return { ready, resolve: () => resolve(), legacy: { api, backStack, on: App.on, projects: () => projects, notice } };
})();
/** Writes to a React store once the bundle has made them (before that, and without the bundle: nothing). */
function bridgeSet(store, patch) {
  const s = window.PiaynBridge.stores;
  if (s && s[store]) s[store].setState(patch);
}
/** /api/me's answer for the React parts (applyMe). */
function bridgeMe(me) { bridgeSet("me", { me }); }
/** A settings tab shown (selectTab): the tab, and one more showing. */
function bridgeTab(tab) {
  const s = window.PiaynBridge.stores;
  if (s) s.ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 }));
}
/** Settings closed (hideSettings). */
function bridgePage(page) { bridgeSet("ui", { page }); }
