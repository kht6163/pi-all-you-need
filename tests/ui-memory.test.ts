// Settings > Memory in the UI (Stage 3.1b): lib.d/memory.js (the tab before general, its error codes, memoryView /
// memoryChip / memoryProjectText / memoryNoteMeta / memoryPick), the texts in every language (also the "memory" switch's
// in Settings > Extensions), and source checks of index.html (the tab, its panel, the icon), app.d/memory.js (its
// registrations: the pane, the state / relocalize / session hooks, the project menu item; the header pill built after
// #sched-chip; the requests) and css.d/memory.css. Browser-less; tests/e2e.test.ts approves a proposal in a real page.
// Run: bun test tests/ui-memory.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hooks, htmlSource, loadLib, menuEntry, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();

describe("lib.d/memory.js", () => {
  test("the tab comes before general (and opens by its URL); its error codes have texts", () => {
    const tabs: string[] = UI.SETTINGS_TABS;
    expect(tabs.indexOf("memory")).toBeGreaterThan(-1);
    expect(tabs.indexOf("memory")).toBeLessThan(tabs.indexOf("general"));
    expect(UI.settingsRoute("settings/memory")).toBe("memory");
    withLocale("en", () => {
      for (const code of ["bad_memory", "memory_too_long", "no_such_memory", "too_many_memories", "too_many_proposals", "memory_exists"]) {
        expect([code, UI.requestErrorText(code, "server text", { max: 7 })]).toEqual([code, I18N.t(`err.${code}`, { max: 7 })]);
      }
      expect(UI.requestErrorText("memory_too_long", "x", { max: 300 })).toBe("A note is 300 characters at most.");
    });
  });

  test("memoryView: notes split by status, malformed ones out, limits defaulted; memoryChip: only while proposals wait", () => {
    const v = UI.memoryView({ projectId: "pabc0000001", enabled: false, limits: { text: 300, approved: 40, pending: "x" }, notes: [
      { id: 1, text: "a", status: "approved", by: "user", createdAt: 5 },
      { id: 2, text: "b", status: "pending", by: "agent", createdAt: 6, session: "12" },
      { id: 3, text: "c", status: "maybe" }, { id: 0, text: "d", status: "pending" }, { id: 4, status: "pending" }, null,
    ] });
    expect(v).toEqual({
      projectId: "pabc0000001", enabled: false, limits: { text: 300, approved: 40, pending: 20 },
      pending: [{ id: 2, text: "b", status: "pending", by: "agent", createdAt: 6, updatedAt: 0, session: "12" }],
      approved: [{ id: 1, text: "a", status: "approved", by: "user", createdAt: 5, updatedAt: 0, session: "" }],
    });
    for (const b of [null, {}, { notes: "x" }]) expect(UI.memoryView(b)).toMatchObject({ projectId: "", enabled: true, pending: [], approved: [] });
    expect(UI.memoryChip({ memory: { projectId: "pabc0000001", pending: 2, approved: 1 } })).toEqual({ projectId: "pabc0000001", pending: 2 });
    for (const s of [null, {}, { memory: { projectId: "p", pending: 0, approved: 3 } }, { memory: { pending: 2 } }]) expect(UI.memoryChip(s)).toBeNull();
  });

  test("memoryPick: asked for > the session's > the last > the first with proposals > the first; memory texts", () => {
    const ids = ["p1", "p2", "p3"], counts = { p3: { pending: 1, approved: 0 } };
    expect(UI.memoryPick(ids, { want: "p2", session: "p1", last: "p3", counts })).toBe("p2");
    expect(UI.memoryPick(ids, { want: "gone", session: "p1", counts })).toBe("p1");
    expect(UI.memoryPick(ids, { last: "p2", counts })).toBe("p2");
    expect(UI.memoryPick(ids, { counts })).toBe("p3");
    expect(UI.memoryPick(ids, {})).toBe("p1");
    expect(UI.memoryPick([], { want: "p1" })).toBe("");
    withLocale("en", () => {
      expect([UI.memoryProjectText("web", 0), UI.memoryProjectText("web", 2)]).toEqual(["web", "web (2 waiting)"]);
      expect([UI.memoryNoteMeta({ by: "agent" }, "Oct 20"), UI.memoryNoteMeta({ by: "user" }, "Oct 20")]).toEqual(["Proposed by the agent · Oct 20", "Added by you · Oct 20"]);
      expect(I18N.t("mem.chipTitle", { count: 1 })).toBe("1 memory note waits for your approval. Click to review.");
      withLocale("ko", () => {
        expect(UI.memoryProjectText("web", 3)).toBe("web (3개 대기)");
      });
    });
  });
});

describe("Settings > Memory in the page", () => {
  test("every language has the texts, with the same placeholders as English", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("mem.") || k.startsWith("settings.memory") || k.startsWith("ext.memory.") || /^err\.(bad_memory|memory_|no_such_memory|too_many_memories|too_many_proposals)/.test(k));
    expect(keys.length).toBe(65); // (Stage 3.2f: 22 for changes and the card under the call)
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    for (const loc of Object.keys(dicts)) {
      for (const k of keys) {
        expect([loc, k, k in dicts[loc]!]).toEqual([loc, k, true]); // present (a text without placeholders would pass the next check)
        expect([loc, k, holes(dicts[loc]![k]!)]).toEqual([loc, k, holes(dicts.en![k]!)]);
      }
    }
  });

  test("index.html: the tab before general, its panel (chooser, off banner, list, add form, status line), the icon", () => {
    const html = htmlSource();
    expect(html).toContain('<button id="st-tab-memory" class="st-tab" type="button" role="tab" data-tab="memory" aria-controls="st-memory" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-lightbulb"/></svg><span data-i18n="settings.memory"></span></button>');
    expect(html.indexOf('id="st-tab-memory"')).toBeLessThan(html.indexOf('id="st-tab-general"'));
    const pane = html.slice(html.indexOf('<section id="st-memory"'), html.indexOf('<section id="st-general"'));
    expect(pane).toContain('role="tabpanel" aria-labelledby="st-tab-memory" tabindex="-1" hidden');
    for (const s of ['data-i18n="settings.memory.lede"', '<select id="sme-project" class="input">', 'id="sme-off" class="pv-banner" data-i18n="mem.off" hidden', 'id="sme-list"',
      '<form id="sme-add"', 'id="sme-add-text"', 'maxlength="300"', 'id="sme-add-ok" type="submit"', 'id="sme-msg" class="pv-meta" role="status" hidden']) expect([s, pane.includes(s)]).toEqual([s, true]);
    expect((html.match(/id="i-lightbulb"/g) ?? []).length).toBe(1);
    // the header pill is not in the markup: app.d/memory.js builds it after #sched-chip
    expect(html).not.toContain('id="mem-chip"');
  });

  test("app.d/memory.js: its registrations, one line each", () => {
    const app = appSource();
    expect(app).toMatch(/^App\.settingsPane\("memory", \{ load: loadMemory \}\);$/m);
    const one = (hook: string) => hooks(app, hook).filter((h) => /memchip|rendermemory|openmemory/i.test(h.fn));
    expect(one("state").map((h) => [h.fn, h.order])).toEqual([["syncMemChip", 155]]);
    expect(one("sessionOpen").map((h) => h.order)).toEqual([195]);
    expect(one("sessionClose").map((h) => h.order)).toEqual([157]);
    expect(one("relocalize").map((h) => [h.fn, h.order])).toEqual([['() => { if (page === "settings" && settingsTab === "memory") renderMemory(); syncMemChip(lastState); memCallsRender(); }', 187]]);
    expect(menuEntry(app, "headMenu", "memory")).toContain("run: (p) => openMemory(p.id)");
    // every ordered hook number is still unique in its hook (App.on would throw at load otherwise)
    for (const h of ["state", "sessionOpen", "sessionClose", "relocalize", "headMenu"]) {
      const orders = hooks(app, h).map((x) => x.order);
      expect([h, orders.length]).toEqual([h, new Set(orders).size]);
    }
  });

  test("app.d/memory.js: loads the counts then the project's notes; changes by POST / DELETE; the pill; edit keys", () => {
    const app = appSource();
    const load = fnBody(app, "loadMemory");
    expect(load).toContain('const all = await api("/api/memory");');
    expect(load).toContain("const r = await api(`/api/memory/${encodeURIComponent(memPid)}`);");
    expect(load).toContain("if (seq !== memSeq) return;");
    // not while a note is edited (a catch-up on window focus would rebuild the editor); a cold page waits for the projects
    expect(load.split("\n").find((l) => l.trim().startsWith("if ("))?.trim()).toBe("if (memBusy || memEditId) return;"); // its first statement
    expect(load).toContain("if (!projectsLoaded) await loadProjects().catch(() => {});\n    if (seq !== memSeq) return;");
    expect(load.indexOf("await loadProjects()")).toBeLessThan(load.indexOf("memoryPick("));
    expect(fnBody(app, "memStartEdit")).toContain("memSeq++;"); // a load on its way is dropped
    expect(load).toContain("memPid = memoryPick(projects.map((p) => p.id), { want: memWant, session: currentProjectId(), last: memPid, counts: memCounts });");
    // (Stage 3.2f: approve and discard say what the owner saw)
    expect(fnBody(app, "memAct")).toContain('const body = act === "approve" || act === "discard" ? { action: act, expect: memoryExpect(n) } : null;\n  await memChange(memNotePath(n), body ? "POST" : "DELETE", body,');
    expect(fnBody(app, "memAct")).toContain("await confirmDanger({"); // deleting an approved note asks first
    expect(fnBody(app, "memSaveEdit")).toContain('{ action: "edit", text }');
    expect(fnBody(app, "memChange")).toContain("memBusy = true;");
    expect(fnBody(app, "memChange")).toContain('setMemMsg(memFailed(err), "error");');
    expect(fnBody(app, "openMemory")).toContain('openSettings("memory");');
    const chip = fnBody(app, "memChipNode");
    expect(chip).toContain('$("sched-chip").after(b);');
    expect(chip).toContain('b.append(icon("lightbulb"), el("span", "mem-chip-text"));');
    const sync = fnBody(app, "syncMemChip");
    expect(sync).toContain("const c = current ? memoryChip(state) : null");
    expect(sync).toContain("void loadMemory();");
    expect(sync).toContain("!memEditId"); // never while a note is being edited
    // the project's last note gone elsewhere (no memory key): the project of the last signature reloads
    expect(sync).toContain('const prevPid = memSig.split(":")[0];');
    expect(sync).toContain("(m ? m.projectId : prevPid) === memPid");
    const card = fnBody(app, "memCard");
    expect(card).toContain('if (e.key === "Escape") { e.preventDefault(); e.stopPropagation();'); // Esc cancels the edit, not settings
    expect(card).toContain('else if (e.key === "Enter" && (e.ctrlKey || e.metaKey))');
    expect(publicSource("app.d/memory.js")).toContain("adapted from pi-pocket (MIT)");
    const css = cssSource();
    for (const s of [".sme-text{ margin:0; white-space:pre-wrap; overflow-wrap:anywhere; }", ".sme-actions{ display:flex; flex-wrap:wrap;", "@media (max-width: 599px){ .mem-chip-text{ display:none; }"]) expect([s, css.includes(s)]).toEqual([s, true]);
  });
});
