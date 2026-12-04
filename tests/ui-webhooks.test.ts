// Settings > Webhooks in the UI (Stage 3.2g): lib.d/webhooks.js (the tab before general, its error codes, webhookView /
// webhookSecret / webhookAddress / webhookMeta), the texts in every language (also the "webhooks" switch's in Settings >
// Extensions), and source checks of index.html (the tab, its panel, the icon), app.d/webhooks.js (its registrations, the
// requests, the secret shown once) and css.d/webhooks.css. Browser-less; tests/e2e.d/webhooks.ts makes, rotates and deletes a
// hook in a real page and sends a post to it. Stage 3.4x: the edit form (whEditForm from whDraft, whSaveEdit's POST of
// the changed fields, the session picker shared with the create form: whSessionOptions); e2e.d/webhooks.ts edits a hook.
// Stage 3.4y: a GitHub hook's events (webhookEvents / webhookEventsText, the card's line with its events and ignored
// count, the create form's #swh-events shown only for GitHub, the edit form's #swh-e-events, the events sent).
// Stage 3.5j: a change refused with no_such_webhook (whChange, whSaveEdit, loadWebhooks run on a fake DOM): the edit form
// closes and the card goes at once, the list is loaded again, the reason stays; a Rotate or Delete so refused focuses the
// create form's name.
// Run: bun test tests/ui-webhooks.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const ORIGIN = "http://100.64.0.1:18788";

describe("lib.d/webhooks.js", () => {
  test("the tab comes before general (and opens by its URL); its error codes have texts", () => {
    const tabs: string[] = UI.SETTINGS_TABS;
    expect(tabs.indexOf("webhooks")).toBeGreaterThan(-1);
    expect(tabs.indexOf("webhooks")).toBeLessThan(tabs.indexOf("general"));
    expect(UI.settingsRoute("settings/webhooks")).toBe("webhooks");
    withLocale("en", () => {
      for (const code of ["bad_webhook", "bad_webhook_name", "webhook_too_long", "no_such_webhook", "too_many_webhooks", "webhook_no_session", "bad_webhook_events"]) {
        expect([code, UI.requestErrorText(code, "server text", { max: 7 })]).toEqual([code, I18N.t(`err.${code}`, { max: 7 })]);
      }
      expect(UI.requestErrorText("too_many_webhooks", "x", { max: 20 })).toBe("You can have 20 webhooks at most. Delete one first.");
    });
  });

  test("webhookView: malformed hooks out, limits defaulted, off unless the server says on; webhookSecret: only from a create / rotate answer", () => {
    const v = UI.webhookView({ enabled: true, limits: { hooks: 20, name: "x" }, hooks: [
      { id: "abcdefgh", name: "CI", kind: "github", session: "3", sessionTitle: "Build", createdAt: 5, count: 2, lastAt: 9 },
      { id: "short", name: "x", kind: "github" }, { id: "abcdefgi", name: "y", kind: "svn" }, null,
      { id: "abcdefgj", name: "z", kind: "generic", session: "4", sessionGone: true },
      { id: "abcdefgk", name: "f", kind: "github", events: ["push", "issues.opened"], ignored: 3 }, { id: "abcdefgl", name: "g", kind: "github", events: ["push", 5], ignored: -1 },
      { id: "abcdefgm", name: "h", kind: "github", events: "push", ignored: "2" },
    ] });
    const none = { session: "", sessionTitle: "", sessionGone: false, instructions: "", createdAt: 0, count: 0, lastAt: 0 };
    expect(v).toEqual({ enabled: true, limits: { hooks: 20, name: 60, instructions: 2000, perHour: 30, payload: 8000, events: 30 }, hooks: [
      { id: "abcdefgh", name: "CI", kind: "github", session: "3", sessionTitle: "Build", sessionGone: false, instructions: "", events: [], createdAt: 5, count: 2, lastAt: 9, ignored: 0 },
      { id: "abcdefgj", name: "z", kind: "generic", session: "4", sessionTitle: "", sessionGone: true, instructions: "", events: [], createdAt: 0, count: 0, lastAt: 0, ignored: 0 },
      { id: "abcdefgk", name: "f", kind: "github", ...none, events: ["push", "issues.opened"], ignored: 3 },
      { id: "abcdefgl", name: "g", kind: "github", ...none, events: [], ignored: 0 },
      { id: "abcdefgm", name: "h", kind: "github", ...none, events: [], ignored: 0 },
    ] });
    for (const b of [null, {}, { hooks: "x" }]) expect(UI.webhookView(b)).toMatchObject({ enabled: false, hooks: [] });
    const secret = "S".repeat(32);
    expect(UI.webhookSecret({ hook: { id: "abcdefgh", name: "CI", kind: "github" }, secret, path: "/hook/abcdefgh" }, ORIGIN))
      .toEqual({ id: "abcdefgh", kind: "github", url: `${ORIGIN}/hook/abcdefgh`, secret });
    // a generic hook: the address holds the secret, no separate secret field
    expect(UI.webhookSecret({ hook: { id: "abcdefgh", name: "d", kind: "generic" }, secret, path: `/hook/abcdefgh/${secret}` }, ORIGIN))
      .toEqual({ id: "abcdefgh", kind: "generic", url: `${ORIGIN}/hook/abcdefgh/${secret}`, secret: "" });
    for (const b of [null, { hook: { id: "abcdefgh", name: "d", kind: "generic" }, secret }, { hook: { id: "abcdefgh", name: "d", kind: "generic" }, secret, path: "/hook/other" }]) {
      expect(UI.webhookSecret(b, ORIGIN)).toBeNull();
    }
  });

  test("webhookAddress: never a generic hook's secret; webhookSessionName: the server's \"(untitled)\" is no title; webhookMeta: kind, session, posts", () => {
    expect(UI.webhookAddress(ORIGIN, { id: "abcdefgh", kind: "github" })).toBe(`${ORIGIN}/hook/abcdefgh`);
    expect(UI.webhookAddress(ORIGIN, { id: "abcdefgh", kind: "generic" })).toBe(`${ORIGIN}/hook/abcdefgh/…`);
    withLocale("en", () => {
      const h = { kind: "github", session: "3", sessionTitle: "Build", sessionGone: false, count: 2 };
      expect(UI.webhookMeta(h, "Oct 20")).toBe("GitHub (signed) · Session: Build · 2 posts, last Oct 20 · all events");
      // Stage 3.4y: a GitHub hook's events and the posts its filter left out (a generic hook: neither)
      expect(UI.webhookMeta({ ...h, events: ["push", "issues.opened"], ignored: 2 }, "Oct 20")).toBe("GitHub (signed) · Session: Build · 2 posts, last Oct 20 · only push, issues.opened · 2 ignored");
      expect(UI.webhookMeta({ ...h, events: ["push"], ignored: 1, count: 0 }, "")).toBe("GitHub (signed) · Session: Build · No posts yet · only push · 1 ignored");
      expect(UI.webhookMeta({ ...h, kind: "generic", events: ["push"], ignored: 4 }, "x")).toBe("Generic (secret in the address) · Session: Build · 2 posts, last x");
      expect([UI.webhookSessionName("(untitled)", "2"), UI.webhookSessionName("", "2"), UI.webhookSessionName("  Fix\n the  build ", "2")]).toEqual(["New session #2", "New session #2", "Fix the build"]);
      expect(UI.webhookMeta({ ...h, kind: "generic", sessionTitle: "", count: 0 }, "")).toBe("Generic (secret in the address) · Session: New session #3 · No posts yet");
      expect(UI.webhookMeta({ ...h, sessionTitle: "(untitled)" }, "x")).toBe("GitHub (signed) · Session: New session #3 · 2 posts, last x · all events");
      expect(UI.webhookMeta({ ...h, sessionGone: true, count: 1 }, "x")).toBe("GitHub (signed) · Its session is gone · 1 post, last x · all events");
      withLocale("ko", () => {
        expect(UI.webhookMeta(h, "10월 20일")).toBe("GitHub (서명) · 세션: Build · 2번 받음, 마지막 10월 20일 · 모든 이벤트");
        expect(UI.webhookMeta({ ...h, events: ["push", "issues.opened"], ignored: 2 }, "10월 20일")).toBe("GitHub (서명) · 세션: Build · 2번 받음, 마지막 10월 20일 · push, issues.opened만 · 2개 무시");
        expect(UI.webhookSessionName("(untitled)", "2")).toBe("새 세션 #2");
      });
    });
  });

  test("webhookEvents: the typed filter as a list (lower-cased, no blanks or repeats, in order); webhookEventsText: the list as the form shows it", () => {
    expect(UI.webhookEvents(" Push, pull_request.opened\nissues  push,,workflow_run.completed ")).toEqual(["push", "pull_request.opened", "issues", "workflow_run.completed"]);
    expect([UI.webhookEvents(""), UI.webhookEvents(" , \n "), UI.webhookEvents(null), UI.webhookEvents(undefined)]).toEqual([[], [], [], []]);
    expect(UI.webhookEvents("Push!")).toEqual(["push!"]); // (the form is the server's to check: 400 bad_webhook_events)
    expect([UI.webhookEventsText(["push", "issues.opened"]), UI.webhookEventsText([]), UI.webhookEventsText(undefined)]).toEqual(["push, issues.opened", "", ""]);
    expect(UI.webhookEvents(UI.webhookEventsText(["push", "issues.opened"]))).toEqual(["push", "issues.opened"]);
  });
});

describe("Settings > Webhooks in the page", () => {
  test("the texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("hook.") || k.startsWith("settings.webhooks") || k.startsWith("ext.webhooks.") || /^err\.(bad_webhook|webhook_|no_such_webhook|too_many_webhooks)/.test(k));
    expect(keys.length).toBe(62);
  });
  // (Stage 8.2d) the tab's markup, its code and its behaviour: tests/web-webhooks.test.tsx (React)
});
