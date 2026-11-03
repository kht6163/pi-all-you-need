// ---- home menu (Stage 4.7s, D231; after pi-pocket (MIT) #256 ef247776: web/home.js's menu button, top right of the home
// screen). With no session open (a new install, every session deleted, an open #id that no longer exists) the top bar
// gets a ⋯ button at its right end that opens the launcher: the app's actions (new session, add a project, settings
// tabs, appearance, the shortcuts) and the sessions and projects, in one tap. On a desktop the sidebar has them too; on a
// phone they sat in the closed drawer (☰, then the launcher's button). pi-pocket's button opens its menu sheet with the
// app's items only; piayn's menu for the app is the launcher (Ctrl+K), so the button opens it. Shown by CSS only while
// no session is open (#title-btn is disabled exactly then: syncHeader), so every way of getting there is covered.
function hmMake() {
  const b = el("button", "icon-btn home-menu");
  b.id = "home-menu";
  b.type = "button";
  b.setAttribute("aria-haspopup", "dialog");
  b.setAttribute("aria-controls", "launcher");
  b.append(icon("more"));
  b.onclick = () => openLauncher();
  $("new-top").before(b);
  return b;
}
const hmButton = hmMake();
/** Its name follows the language (and names the launcher's keys, as the sidebar's button does). */
function hmTexts() {
  const label = t("home.menu", { keys: isMac ? "⌘K" : "Ctrl K" });
  hmButton.title = label;
  hmButton.setAttribute("aria-label", label);
}
hmTexts();
App.on("relocalize", hmTexts, 303);
