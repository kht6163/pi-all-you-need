// Settings > Memory in the UI (Stage 3.1b): lib.d/memory.js (the tab before general, its error codes, memoryView /
// memoryChip / memoryProjectText / memoryNoteMeta / memoryPick), the texts in every language (also the "memory" switch's
// in Settings > Extensions), and source checks of index.html (the tab, its panel, the icon), app.d/memory.js (its
// registrations: the pane, the state / relocalize / session hooks, the project menu item; the header pill built after
// #sched-chip; the requests) and css.d/memory.css. Browser-less; tests/e2e.test.ts approves a proposal in a real page.
// Run: bun test tests/ui-memory.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";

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
  test("the texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("mem.") || k.startsWith("settings.memory") || k.startsWith("ext.memory.") || /^err\.(bad_memory|memory_|no_such_memory|too_many_memories|too_many_proposals)/.test(k));
    expect(keys.length).toBe(65); // (Stage 3.2f: 22 for changes and the card under the call)
  });
  // (Stage 8.2e) the tab's markup, its code, the pill: tests/web-memory.test.tsx (React)
});
