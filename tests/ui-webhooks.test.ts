// Settings > Webhooks in the UI (Stage 3.2g): lib.d/webhooks.js (the tab before general, its error codes, webhookView /
// webhookSecret / webhookAddress / webhookMeta), the texts in every language (also the "webhooks" switch's in Settings >
// Extensions), and source checks of index.html (the tab, its panel, the icon), app.d/webhooks.js (its registrations, the
// requests, the secret shown once) and css.d/webhooks.css. Browser-less; tests/e2e.d/webhooks.ts makes, rotates and deletes a
// hook in a real page and sends a post to it. Stage 3.4x: the edit form (whEditForm from whDraft, whSaveEdit's POST of
// the changed fields, the session picker shared with the create form: whSessionOptions); e2e.d/webhooks.ts edits a hook.
// Run: bun test tests/ui-webhooks.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hooks, htmlSource, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const ORIGIN = "http://100.64.0.1:8788";

describe("lib.d/webhooks.js", () => {
  test("the tab comes before general (and opens by its URL); its error codes have texts", () => {
    const tabs: string[] = UI.SETTINGS_TABS;
    expect(tabs.indexOf("webhooks")).toBeGreaterThan(-1);
    expect(tabs.indexOf("webhooks")).toBeLessThan(tabs.indexOf("general"));
    expect(UI.settingsRoute("settings/webhooks")).toBe("webhooks");
    withLocale("en", () => {
      for (const code of ["bad_webhook", "bad_webhook_name", "webhook_too_long", "no_such_webhook", "too_many_webhooks", "webhook_no_session"]) {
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
    ] });
    expect(v).toEqual({ enabled: true, limits: { hooks: 20, name: 60, instructions: 2000, perHour: 30, payload: 8000 }, hooks: [
      { id: "abcdefgh", name: "CI", kind: "github", session: "3", sessionTitle: "Build", sessionGone: false, instructions: "", createdAt: 5, count: 2, lastAt: 9 },
      { id: "abcdefgj", name: "z", kind: "generic", session: "4", sessionTitle: "", sessionGone: true, instructions: "", createdAt: 0, count: 0, lastAt: 0 },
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
      expect(UI.webhookMeta(h, "Oct 20")).toBe("GitHub (signed) · Session: Build · 2 posts, last Oct 20");
      expect([UI.webhookSessionName("(untitled)", "2"), UI.webhookSessionName("", "2"), UI.webhookSessionName("  Fix\n the  build ", "2")]).toEqual(["New session #2", "New session #2", "Fix the build"]);
      expect(UI.webhookMeta({ ...h, kind: "generic", sessionTitle: "", count: 0 }, "")).toBe("Generic (secret in the address) · Session: New session #3 · No posts yet");
      expect(UI.webhookMeta({ ...h, sessionTitle: "(untitled)" }, "x")).toBe("GitHub (signed) · Session: New session #3 · 2 posts, last x");
      expect(UI.webhookMeta({ ...h, sessionGone: true, count: 1 }, "x")).toBe("GitHub (signed) · Its session is gone · 1 post, last x");
      withLocale("ko", () => {
        expect(UI.webhookMeta(h, "10월 20일")).toBe("GitHub (서명) · 세션: Build · 2번 받음, 마지막 10월 20일");
        expect(UI.webhookSessionName("(untitled)", "2")).toBe("새 세션 #2");
      });
    });
  });
});

describe("Settings > Webhooks in the page", () => {
  test("every language has the texts, with the same placeholders as English", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("hook.") || k.startsWith("settings.webhooks") || k.startsWith("ext.webhooks.") || /^err\.(bad_webhook|webhook_|no_such_webhook|too_many_webhooks)/.test(k));
    expect(keys.length).toBe(55);
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    for (const loc of Object.keys(dicts)) {
      for (const k of keys) {
        expect([loc, k, k in dicts[loc]!]).toEqual([loc, k, true]);
        expect([loc, k, [...new Set(holes(dicts[loc]![k]!))]]).toEqual([loc, k, [...new Set(holes(dicts.en![k]!))]]);
      }
    }
  });

  test("index.html: the tab before general, its panel (off banner, made card, list, form, status line), the icon", () => {
    const html = htmlSource();
    expect(html).toContain('<button id="st-tab-webhooks" class="st-tab" type="button" role="tab" data-tab="webhooks" aria-controls="st-webhooks" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-link"/></svg><span data-i18n="settings.webhooks"></span></button>');
    expect(html.indexOf('id="st-tab-webhooks"')).toBeLessThan(html.indexOf('id="st-tab-general"'));
    const pane = html.slice(html.indexOf('<section id="st-webhooks"'), html.indexOf('<section id="st-general"'));
    expect(pane).toContain('role="tabpanel" aria-labelledby="st-tab-webhooks" tabindex="-1" hidden');
    for (const s of ['data-i18n="settings.webhooks.lede"', 'id="swh-off" class="pv-banner" data-i18n="hook.off" hidden', 'id="swh-made" class="card st-card swh-made" hidden',
      'id="swh-list"', '<form id="swh-add"', 'id="swh-name"', 'maxlength="60"', '<select id="swh-session" class="input">', '<option value="github" data-i18n="hook.kindGithub">',
      '<option value="generic" data-i18n="hook.kindGeneric">', 'id="swh-instr"', 'maxlength="2000"', 'id="swh-add-ok" type="submit"', 'id="swh-msg" class="pv-meta" role="status" hidden']) {
      expect([s, pane.includes(s)]).toEqual([s, true]);
    }
    expect((html.match(/id="i-link"/g) ?? []).length).toBe(1);
  });

  test("app.d/webhooks.js: its registrations; the requests; the secret shown once, never kept in the list", () => {
    const app = appSource();
    expect(app).toMatch(/^App\.settingsPane\("webhooks", \{ load: loadWebhooks \}\);$/m);
    expect(hooks(app, "relocalize").filter((h) => /renderWebhooks/.test(h.fn)).map((h) => h.order)).toEqual([188]);
    const orders = hooks(app, "relocalize").map((x) => x.order);
    expect(orders.length).toBe(new Set(orders).size);
    const load = fnBody(app, "loadWebhooks");
    expect(load).toContain('const [r, s, p] = await Promise.all([api("/api/webhooks"), api("/api/sessions"), api("/api/projects").catch(() => ({}))]);');
    // the picker names a session as the cards do (never the server's raw "(untitled)") and groups by project
    // (one function for the create form's picker and an edit's: whSessionOptions)
    const picker = fnBody(app, "whSessionOptions");
    for (const x of ['el("option", "", webhookSessionName(s.title, s.id))', 'el("optgroup", "")', "g.label = projectLabel(p);"]) expect([x, picker.includes(x)]).toEqual([x, true]);
    expect(picker).not.toContain("s.title ||");
    expect(fnBody(app, "renderWebhooks")).toContain("whSessionOptions(sel, sel.value, current, null);");
    // an edit (Stage 3.4x): Edit on each card, the form drawn from whDraft, only the changed fields POSTed to the hook
    expect(fnBody(app, "whCard")).toContain('["edit", "hook.edit", "btn-outline", () => whStartEdit(h)]');
    expect(fnBody(app, "whCard")).toContain("if (whDraft && whDraft.id === h.id) return whEditForm(h);");
    const form = fnBody(app, "whEditForm");
    for (const x of ["name.value = whDraft.name;", "instr.value = whDraft.instructions;", "whSessionOptions(session, whDraft.session, h.sessionGone ? \"\" : h.session,", "whDraft.session = session.value;", "whDraft.name = name.value;", "form.requestSubmit()"]) expect([x, form.includes(x)]).toEqual([x, true]);
    expect(form).not.toMatch(/renderWebhooks\(/); // typing never re-renders (a render would take the focus away)
    const save = fnBody(app, "whSaveEdit");
    expect(save).toContain('await whChange(`/api/webhooks/${encodeURIComponent(h.id)}`, "POST", patch, () => t("hook.saved"));');
    expect(save).toContain("if (whDraft.session && whDraft.session !== h.session) patch.session = whDraft.session;");
    expect(fnBody(app, "whStartEdit")).toContain("whDraft = { id: h.id, name: h.name, session: h.sessionGone ? \"\" : h.session, instructions: h.instructions };");
    expect(load.split("\n").find((l) => l.trim().startsWith("if ("))?.trim()).toBe("if (whBusy) return;");
    expect(fnBody(app, "whRotate")).toContain("await confirmDanger({");
    expect(fnBody(app, "whRotate")).toContain('"POST", null');
    expect(fnBody(app, "whDelete")).toContain("await confirmDanger({");
    expect(fnBody(app, "whDelete")).toContain('"DELETE", null');
    // the made card: from the answer alone (webhookSecret), with Copy buttons; the cards show webhookAddress (no secret)
    expect(app).toContain("whMade = webhookSecret(r, location.origin);");
    expect(fnBody(app, "renderWhMade")).toContain('whCopyRow("hook.url", whMade.url, "copy-url")');
    expect(fnBody(app, "whCopyRow")).toContain("const ok = await copyText(value);");
    expect(fnBody(app, "whCard")).toContain("webhookAddress(location.origin, h)");
    expect(publicSource("app.d/webhooks.js")).not.toMatch(/localStorage|sessionStorage/); // a secret is never kept in the browser
    expect(publicSource("app.d/webhooks.js")).toContain("adapted from pi-pocket (MIT)");
    const css = cssSource();
    for (const s of [".swh-editing{ border-left:3px solid var(--accent); }", ".swh-edit{ display:flex; flex-direction:column;", ".swh-addr{ display:block;", "overflow-wrap:anywhere; word-break:break-all;", ".swh-copy-row{ display:flex;", ".swh-actions{ display:flex; flex-wrap:wrap;"]) expect([s, css.includes(s)]).toEqual([s, true]);
  });
});
