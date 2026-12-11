// The login form and the page around it (Stage 8.7i; app.js's showLogin, showApp and #login-form's submit until then):
// with --auth token every 401 lands in showLogin (with the default --auth off the server answers /api/me and it never
// shows). The token is read from its field once, at the submit, and the field is emptied at once: it is kept in no
// store, no state and no log (POST /api/login sets the HttpOnly cookie).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { stores } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";

const $ = (id: string) => document.getElementById(id);

/** The form's error line: a dictionary key ("" none), so a language switch draws it again. */
export const loginStore = createStore<{ error: string }>(() => ({ error: "" }));
export const setLoginError = (key: string): void => loginStore.setState({ error: key });

/**
 * The login form instead of the app: the session's stream ends, what closes for it closes (occasion "login", Stage 3.0s:
 * the picker, menus, dialogs — or they would cover the form), the list's feed ends with the app hidden, the token field
 * takes the focus.
 */
export function showLogin(): void {
  page.closeStream();
  page.closeOverlays("login");
  const app = $("app");
  if (app) app.hidden = true;
  page.syncList();
  const box = $("login");
  if (box) box.hidden = false;
  $("token")?.focus();
}

/**
 * The app instead of the login form: the lists (`pre`: boot's requests on their way), then the session the page names.
 * (Stage 9.1a, D441) An #id the person went to while the lists loaded keeps its address after this open (keepAsked):
 * its own hashchange, still on its way, opens it then (or puts the address back to this one: missing, PiP's). (Stage
 * 9.2a) This open goes through keepAsked: the boot's, not a person's — a row clicked after that edit is newer and stays.
 */
export async function showApp(pre?: unknown): Promise<void> {
  const box = $("login"), app = $("app");
  if (box) box.hidden = true;
  if (app) app.hidden = false;
  await page.refreshSessions(pre);
  const sid = stores().session.getState().sid;
  page.keepAsked(sid && !$("app")?.hidden ? sid : null); // (opened only still signed in: a 401 while refreshing shows the login)
}

/** The form's submit: the token once, the app on a yes (then /api/me, and settings' tab focused if a 401 left it open). */
export async function signIn(token: string): Promise<void> {
  setLoginError("");
  const res = await fetch("/api/login", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => null);
  if (res && res.ok) {
    await showApp();
    if (!$("app")?.hidden) await page.refreshMe(); // the footer model, the gear's target, the setup bar
    const ui = stores().ui.getState();
    if (ui.page === "settings" && !$("app")?.hidden) $(`st-tab-${ui.settingsTab}`)?.focus(); // settings left open by a 401
  } else setLoginError(res && res.status === 401 ? "login.invalidToken" : res && res.status === 429 ? "login.tooMany" : "login.failed");
}

/**
 * The sidebar's Sign out: the cookie goes, the form shows. (Stage 11.6g, RV4 #3) A failed request (a restart, no
 * network) says so and the app stays: the cookie still signs in; a 401 is already signed out.
 */
export async function signOut(): Promise<void> {
  try { await api("/api/logout", { method: "POST" }); } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e)) { page.notice(() => t("logout.failed", { error: requestErrorText(e.code, e.message, e.params) })); return; }
  }
  showLogin();
}
