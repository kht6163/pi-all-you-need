"use strict";
// ---- the custom listbox (Stage 3.7h; app.d/mcp.js's until Stage 8.2c, when Settings > MCP became React) -------------
// mcpSelect: a custom single-choice listbox styled like the model chip / .menu (user rule 2026-10-22: no native select),
// used by the vanilla fragments (design, design-system, agent-defs, no-progress). A render that rebuilds an open
// listbox's trigger takes it out first (mcpListboxTake) and puts it back on the new trigger after (mcpListboxKeep).
// Settings > MCP's own listbox is React's (web/features/mcp/Listbox.tsx, the same markup): the overlay below closes it
// too (bridgeCall "mcpListboxClose"). Registrations: the overlay mcp-listbox (the spares: login 77, hashchange 37,
// open:overlay 27, settings 47, open:settings 57).
/** The open listbox: {button, pop, wrap, key} or null. */
let mcpLb = null;
/**
 * A custom single-choice listbox styled like the model chip / .menu (user rule 2026-10-22: no native select): the
 * trigger (icon, value, muted hint, chevron; aria-haspopup=listbox) opens a .menu of role=option rows, the chosen one
 * accent-soft with a check; arrows, Home / End, Enter / Space pick, Esc and Tab close, the focus goes back to the trigger.
 * `options`: [{value, label, hint?, icon?} | {caption} | {sep: true}].
 */
function mcpSelect({ key, label, name, options, value, onPick, disabled, wide }) {
  const wrap = el("div", `smc-pick${wide ? " smc-pick-wide" : ""}`);
  const b = el("button", "smc-select");
  b.type = "button";
  b.dataset.uiKey = key;
  b.setAttribute("aria-haspopup", "listbox");
  b.setAttribute("aria-expanded", "false");
  const opts = options.filter((o) => o.value !== undefined);
  const cur = opts.find((o) => o.value === value) || opts[0] || { label: "" };
  if (label) b.appendChild(el("span", "smc-select-label", label));
  b.appendChild(icon(cur.icon || "globe", "smc-select-icon"));
  b.appendChild(el("span", "smc-select-value", cur.label));
  b.appendChild(icon("chevron-down", "smc-select-chev"));
  b.setAttribute("aria-label", label || name ? `${label || name}: ${cur.label}` : cur.label);
  b.disabled = !!disabled;
  // (what the listbox shows, on the trigger: a render that keeps an open listbox rebuilds it from the new trigger's)
  b.__lb = { options, value: cur.value, onPick };
  const open = () => mcpListboxOpen({ key, wrap, button: b, options, value: cur.value, onPick });
  b.onclick = open;
  b.onkeydown = (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!mcpLb) open(); } };
  wrap.appendChild(b);
  return wrap;
}
function mcpListboxOpen({ key, wrap, button, options, value, onPick }) {
  if (mcpLb && mcpLb.key === key) { mcpListboxClose(true); return; }
  mcpListboxClose(false);
  App.closeOverlays("open:overlay");
  const pop = mcpListboxPop({ key, button, options, value, onPick });
  wrap.appendChild(pop);
  mcpLb = { key, wrap, button, pop };
  button.setAttribute("aria-expanded", "true");
  button.setAttribute("aria-controls", pop.id);
  backStack.open("mcp-listbox", () => mcpListboxClose(false));
  addEventListener("pointerdown", mcpListboxOutside, true);
  const on = pop.querySelector('[aria-selected="true"]') || pop.querySelector('[role="option"]');
  if (on) on.focus();
}
/** The listbox's popup for a trigger: its option rows and its keys (a pick closes it, then calls onPick). */
function mcpListboxPop({ key, button, options, value, onPick }) {
  const pop = el("div", "menu smc-listbox");
  pop.id = `smc-lb-${key}`;
  pop.setAttribute("role", "listbox");
  if (button.getAttribute("aria-label")) pop.setAttribute("aria-label", button.getAttribute("aria-label"));
  // (a listbox holds options and groups only: the separator is hidden from assistive tech, a caption names a group)
  let parent = pop, groups = 0;
  for (const o of options) {
    if (o.sep) { const sep = el("div", "menu-sep"); sep.setAttribute("aria-hidden", "true"); pop.appendChild(sep); continue; }
    if (o.caption) {
      const g = el("div", "smc-lb-group");
      g.setAttribute("role", "group");
      const cap = el("span", "smc-lb-caption", o.caption);
      cap.id = `${pop.id}-g${groups++}`;
      cap.setAttribute("role", "presentation");
      g.setAttribute("aria-labelledby", cap.id);
      g.appendChild(cap);
      pop.appendChild(g);
      parent = g;
      continue;
    }
    const r = el("button", "smc-option");
    r.type = "button";
    r.tabIndex = -1;
    r.setAttribute("role", "option");
    r.setAttribute("aria-selected", String(o.value === value));
    r.dataset.value = o.value;
    r.append(icon(o.icon || "globe"), el("span", "smc-option-label", o.label));
    if (o.hint) r.appendChild(el("span", "smc-option-hint", o.hint));
    r.title = o.hint ? `${o.label} · ${o.hint}` : o.label; // (Stage 3.7r: the whole name and path, when a row cuts them)
    r.appendChild(icon("check", "smc-option-check"));
    parent.appendChild(r);
  }
  const pick = (r) => { const v = r.dataset.value; mcpListboxClose(true); if (v !== value) onPick(v); };
  pop.addEventListener("click", (e) => { const r = e.target.closest && e.target.closest('[role="option"]'); if (r) pick(r); });
  pop.addEventListener("keydown", (e) => {
    const rows = [...pop.querySelectorAll('[role="option"]')];
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); mcpListboxClose(true); return; }
    if (e.key === "Tab") { mcpListboxClose(false); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (rows.includes(document.activeElement)) pick(document.activeElement); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const j = stepIndex(rows.length, rows.indexOf(document.activeElement), e.key);
    if (rows[j]) rows[j].focus();
  });
  return pop;
}
/** A render that rebuilds an open listbox's trigger: the listbox taken out first ({lb, focus}: the option that had
    the focus), or null when none is open under `root`. Put back with mcpListboxKeep after the render. */
function mcpListboxTake(root) {
  const lb = mcpLb;
  if (!lb || !root || !root.contains(lb.wrap)) return null;
  const a = document.activeElement;
  const focus = a && lb.pop.contains(a) && a.dataset ? a.dataset.value ?? null : null;
  mcpLb = null;
  lb.pop.remove();
  return { lb, focus };
}
function mcpListboxClose(refocus) {
  if (!mcpLb) return;
  const { button, pop } = mcpLb;
  mcpLb = null;
  pop.remove();
  button.setAttribute("aria-expanded", "false");
  backStack.close("mcp-listbox");
  removeEventListener("pointerdown", mcpListboxOutside, true);
  if (refocus && button.isConnected) button.focus();
}
App.overlay("mcp-listbox", { close: () => { mcpListboxClose(false); bridgeCall("mcpListboxClose"); }, closeOn: { login: 77, hashchange: 37, "open:overlay": 27, settings: 47, "open:settings": 57 } });
function mcpListboxOutside(e) { if (mcpLb && !mcpLb.wrap.contains(e.target)) mcpListboxClose(false); }
/** After a render: the listbox mcpListboxTake took out, on its rebuilt trigger under `root` (same key; its rows made
    again from that trigger's options, so they follow the render), or closed when that trigger is gone. */
function mcpListboxKeep(taken, root) {
  if (!taken) return;
  const { lb, focus: focusValue } = taken;
  const b = root.querySelector(`[data-ui-key="${CSS.escape(lb.key)}"]`);
  if (!b || b.disabled || !b.parentNode) {
    backStack.close("mcp-listbox");
    removeEventListener("pointerdown", mcpListboxOutside, true);
    return;
  }
  const pop = b.__lb ? mcpListboxPop({ key: lb.key, button: b, ...b.__lb }) : lb.pop;
  b.parentNode.appendChild(pop);
  mcpLb = { ...lb, button: b, wrap: b.parentNode, pop };
  b.setAttribute("aria-expanded", "true");
  b.setAttribute("aria-controls", pop.id);
  if (focusValue !== null) {
    const o = [...pop.querySelectorAll('[role="option"]')].find((r) => r.dataset.value === focusValue) || pop.querySelector('[aria-selected="true"]') || pop.querySelector('[role="option"]');
    if (o) o.focus();
  }
}
