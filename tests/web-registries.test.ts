// The page's registries as the page fills them (Stage 8.8k, D431; design 8.8 §2.3 R2a, was tests/hooks.test.ts's
// source lines: HOOK_LINE, webEntries). tests/helpers/web-registries.ts loads the page in happy-dom - lib.js, the served
// app.js (its app.d fragments too: vanilla App.on lines are in the same hub list) and `virtual:features` (src/web-build.ts
// webPlugin) - and reads the runtime lists: the hub's hooks, the overlays, the SSE hub's streams, the slots, the
// pipelines, the slash commands, the log's row views. What is checked: everything registers (an unknown hook name, a bad
// order throws there), no number is held twice in one registry, and the menus' and the launcher's entries keep their old
// relative order (an ordered subsequence: a new entry at a free number does not touch this file).
// Run: bun test tests/web-registries.test.ts
import { describe, expect, test } from "bun:test";
import { missingFrom } from "./helpers/source.ts";
import { callSites } from "./helpers/ts-calls.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

const reg = pageRegistries();
const orders = (held: readonly { order: number }[]) => held.map((h) => h.order);
/** The orders `held` takes more than once. */
const twice = (held: readonly { order: number }[]) => orders(held).filter((n, i, a) => a.indexOf(n) !== i);

describe("the page's registries at runtime (Stage 8.8k)", () => {
  test("the page loads: the page (web/core/page/app.ts) and every feature folder register without throwing; every hook called is declared", () => {
    expect(reg.error).toBeNull(); // (lib hookRegistry throws "unknown hook: <name>", a bad order, a command twice...)
    expect(reg.declared.length).toBeGreaterThan(20);
    expect([...new Set(reg.called)].filter((h) => !reg.declared.includes(h))).toEqual([]);
    expect(Object.keys(reg.hooks).sort()).toEqual([...reg.declared].sort());
    // (Stage 11.7q from tests/hooks.test.ts, as the parser reads it) the hooks' list is declared once, in the page head
    expect(callSites("web/core/page-head.ts").filter((c) => c.callee === "hookRegistry").length).toBe(1);
    // (both kinds are in the hub's one list: the page's App.on lines and React's hook / entry / onForget)
    const who = reg.hooks.sessionForget!.map((h) => h.who);
    expect([who.some((w) => w.startsWith("web/features/")), who.includes("(id) => LIST.forget(id)")]).toEqual([true, true]);
    expect(reg.hooks.sessionMenu!.length).toBeGreaterThanOrEqual(20);
    expect(Object.keys(reg.overlays)).toEqual(expect.arrayContaining(["login", "hashchange", "open:overlay"]));
    expect(reg.sse.session.length).toBeGreaterThan(10);
    expect(reg.slots.sessionRow!.length).toBeGreaterThan(3);
    expect(reg.commands).toEqual(expect.arrayContaining(["help", "spend", "compact"]));
    expect(reg.views).toEqual(expect.arrayContaining(["shell", "subagent", "background"]));
  });

  test("no number is held twice in one registry (two tracks given the same one)", () => {
    const dup: string[] = [];
    // a hub hook and the slot of the same name (sessionRow, quoteOffer, quoteStrips) are one numbering
    for (const h of reg.declared) if (twice([...reg.hooks[h]!, ...(reg.slots[h] ?? [])]).length) dup.push(`hook ${h}: ${twice([...reg.hooks[h]!, ...(reg.slots[h] ?? [])])}`);
    for (const [occ, held] of Object.entries(reg.overlays)) if (twice(held).length) dup.push(`overlay ${occ}: ${twice(held)}`);
    for (const [stream, held] of Object.entries(reg.sse)) if (twice(held).length) dup.push(`sse ${stream}: ${twice(held)}`);
    for (const [slot, held] of Object.entries(reg.slots)) if (twice(held).length) dup.push(`slot ${slot}: ${twice(held)}`);
    for (const [p, ns] of Object.entries(reg.pipelines)) if (twice(ns.map((order) => ({ order }))).length) dup.push(`pipeline ${p}`);
    expect(dup).toEqual([]);
    // the overlay names are one each, and each list runs ascending
    for (const held of Object.values(reg.overlays)) expect(new Set(held.map((h) => h.who)).size).toBe(held.length);
    for (const held of [...Object.values(reg.hooks), ...Object.values(reg.overlays), ...Object.values(reg.sse), ...Object.values(reg.slots)]) expect(orders(held)).toEqual([...orders(held)].sort((a, b) => a - b));
  });

  test("sessionMenu / headMenu: the entries in index.html's old order, as the hub collects them (Stage 3.0o, 8.5g)", () => {
    const acts = reg.menus.sessionMenu;
    expect(missingFrom(acts, ["rename", "archive", "find", "export", "worktree", "-", "instructions", "plan", "goal", "compact", "reset", "-", "delete"])).toEqual([]); // (Stage 8.2k: "schedules" (110) is web/features/schedules'; 8.3e: "changes" (50) web/features/changes')
    const items = acts.filter((a) => a !== "-");
    expect(items).not.toContain("?"); // (every handler ran on the stand-in session)
    expect([items.at(-1), new Set(items).size]).toEqual(["delete", items.length]); // delete stays last; no act twice
    const head = reg.menus.headMenu;
    expect(missingFrom(head, ["model", "settings", "delete"])).toEqual([]);
    expect([head.at(-1), new Set(head).size]).toEqual(["delete", head.length]);
    // rename keeps the focus it places (refocus: false; the click runs the entry after the menu closed: web-menus)
    expect(reg.menus.keepFocus).toContain("sessionMenu rename");
  });

  test("launcher (Stage 3.0o, 8.5h): the entries run in the old list's order", () => {
    const fns = reg.menus.launcher.map((l) => l.src);
    const want = ["launcherSessions", 't("session.new")', 't("find.open")', 'Lr.act(t("menu.instructions")', 't("project.newSession"', 't("project.add")', 't("settings.appearance")', "SETTINGS_TABS", 't("keys.title")', 'kind: "project"'];
    expect(missingFrom(fns, want, (f, w) => f.includes(w))).toEqual([]);
    // (those that need no session: drawn on the stand-in page in the page's language)
    expect(missingFrom(reg.menus.launcher.flatMap((l) => l.labels), ["New session", "Add project…", "Appearance", "Settings: Providers", "Keyboard shortcuts"])).toEqual([]);
  });
});
