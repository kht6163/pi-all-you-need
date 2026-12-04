// The app's frame (Stage 8.7i): the sidebar's drawer and what is inert (drawer.ts), the confirmation dialog (#confirm,
// confirm.ts and Confirm.tsx) and the login card (#login, login.ts and Login.tsx). Lent to the vanilla page by name:
// app.js's setDrawer, syncInert, openSidebar, confirmDanger, showLogin and showApp are one-line adapters; app.d/bridge.js
// lends setDrawer, syncInert and confirmDanger to the React parts as before (the resize helpers: web/core/viewport.ts). The overlays
// keep their numbers (drawer: open:settings 10; confirm: login 20, open:ctx-dialog 10).
import { mountComponentNow, overlay, provide } from "../../core/bridge.ts";
import { closeConfirm, confirmDanger, renderConfirm } from "./confirm.ts";
import { Confirm, confirmKeys } from "./Confirm.tsx";
import { installDrawer, openSidebar, setDrawer, syncInert } from "./drawer.ts";
import { showApp, showLogin, signOut } from "./login.ts";
import { LoginCard } from "./Login.tsx";
import { page } from "../../core/page-ref.ts";

provide("setDrawer", setDrawer);
provide("syncInert", syncInert);
provide("openSidebar", openSidebar);
provide("confirmDanger", confirmDanger);
provide("closeConfirm", closeConfirm);
provide("renderConfirm", renderConfirm);
provide("showLogin", showLogin);
provide("showApp", showApp);
if (typeof document !== "undefined") {
  const box = document.getElementById("confirm");
  if (box) { mountComponentNow(box, Confirm); box.addEventListener("keydown", confirmKeys); }
  const login = document.getElementById("login");
  if (login) mountComponentNow(login, LoginCard);
  const out = document.getElementById("logout");
  if (out) out.onclick = () => { void signOut(); };
  if (document.getElementById("sidebar")) installDrawer();
}
if (page.has("overlay")) {
  overlay("drawer", () => setDrawer(false), { "open:settings": 10 }); // (openFind / openLauncher close it themselves, only while open)
  overlay("confirm", () => closeConfirm(false), { login: 20, "open:ctx-dialog": 10 });
}
