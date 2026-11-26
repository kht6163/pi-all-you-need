// ---- thinking chip (Stage 3.6i, D130): a chip beside the composer's model chip shows the thinking level the next
// message runs with (its word, and a bar per level other than "off", lit up to it; lib.d thinkBars). It shows only for
// a model with levels to choose (reasoning and two or more); on a phone only the bars stay (the label is its name). A
// click opens #think-menu above it: the model's levels, the current one checked; a pick sets it like the model menu's
// level buttons (chooseModel: the open session's, or the new session's). A pinned model: the chip is disabled. The model
// chip's own level word (.mc-think) stays hidden while this chip shows. It follows renderChip through the hook
// "modelChip" (c: chipRef(), m: the model's row or undefined).
const { thinkBars } = window.PiaynLib;
let tcState = null; // the last render's { ref, levels, level, pinned, model }, null while the chip is hidden

/** The chip after renderChip: hidden without levels to choose, else its word, bars, label and pinned state. */
function tcRender(c, m) {
  const chip = $("think-chip"), levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  if (!c || !c.ref || levels.length < 2) { chip.hidden = true; tcState = null; tcClose(false); return; }
  const level = c.level || "off";
  tcState = { ref: c.ref, levels, level, pinned: !!c.pinned, model: modelRefLabel(c.ref, modelRows) };
  $("model-chip-think").hidden = true; // (this chip says it)
  chip.hidden = false;
  chip.disabled = !!c.pinned;
  chip.dataset.level = level;
  const label = t("tc.label", { level: thinkingLabel(level) });
  chip.setAttribute("aria-label", label);
  chip.title = c.pinned ? `${label} · ${t("cmd.modelPinned")}` : label;
  $("think-chip-text").textContent = thinkingLabel(level);
  $("think-chip-bars").replaceChildren(...tcBars(levels, level));
  if (!$("think-menu").hidden) tcFill();
}
App.on("modelChip", tcRender, 10);

/** The bar spans for `level` of `levels` (data-on on the lit ones). */
function tcBars(levels, level) {
  const b = thinkBars(levels, level);
  return Array.from({ length: b.total }, (_, i) => { const s = el("span", "tc-bar"); if (i < b.on) s.dataset.on = ""; return s; });
}

/** The menu's head (the model's name) and a radio item per level, the current one checked. */
function tcFill() {
  const s = tcState;
  if (!s) return;
  const head = el("div", "tcm-head"); // (tcm-*: the team card owns tm-*, Stage 5.3a)
  head.append(el("span", "tcm-title", t("tc.menu")), el("span", "tcm-sub", s.model));
  $("think-menu").replaceChildren(head, ...s.levels.map((lv) => {
    const b = el("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(lv === s.level));
    b.dataset.level = lv;
    const bars = el("span", "tc-bars");
    bars.setAttribute("aria-hidden", "true");
    bars.append(...tcBars(s.levels, lv));
    b.append(el("span", "tcm-label", thinkingLabel(lv)), bars, icon("check", "tcm-check"));
    return b;
  }));
}
/** Opens the menu (a second click closes it): the other overlays close first, the focus goes to the checked level. */
function tcOpen() {
  const menu = $("think-menu");
  if (!menu.hidden) { tcClose(true); return; }
  if (!tcState || tcState.pinned) return;
  App.closeOverlays("open:overlay");
  tcFill();
  menu.hidden = false;
  backStack.open("think-menu", () => tcClose(false));
  $("think-chip").setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", tcOutside, true);
  const on = menu.querySelector('[aria-checked="true"]') || menu.querySelector("button");
  if (on) on.focus();
}
function tcClose(refocus) {
  const menu = $("think-menu");
  if (menu.hidden) return;
  menu.hidden = true;
  backStack.close("think-menu");
  $("think-chip").setAttribute("aria-expanded", "false");
  removeEventListener("pointerdown", tcOutside, true);
  if (refocus) $("think-chip").focus();
}
function tcOutside(e) { if (!$("think-menu").contains(e.target) && !$("think-chip").contains(e.target)) tcClose(false); }
App.overlay("think-menu", { close: () => tcClose(false), closeOn: { login: 26, settings: 21, "open:menu": 11, "open:overlay": 36, "open:launcher": 31, "open:picker": 31, "open:settings": 31 } });
$("think-chip").onclick = tcOpen;
$("think-menu").addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("button[data-level]");
  const s = tcState;
  if (!b || !s) return;
  tcClose(true);
  if (b.dataset.level === s.level) return;
  await chooseModel({ provider: s.ref.provider, modelId: s.ref.modelId, thinkingLevel: b.dataset.level }, false);
  renderChip();
});
$("think-menu").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); tcClose(true); return; }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
  e.preventDefault();
  const opts = [...$("think-menu").querySelectorAll("button")];
  const j = stepIndex(opts.length, opts.indexOf(document.activeElement), e.key);
  if (opts[j]) opts[j].focus();
});
// Tab (or a click that takes the focus) out of the menu closes it, as the model menu does
$("think-menu").addEventListener("focusout", (e) => {
  const to = e.relatedTarget;
  if (!to || $("think-menu").contains(to) || $("think-chip").contains(to)) return;
  tcClose(false);
});
