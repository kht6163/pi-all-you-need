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
import { FakeEl } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, htmlSource, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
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

  test("index.html: the tab before general, its panel (off banner, made card, list, form, status line), the icon", () => {
    const html = htmlSource();
    expect(html).toContain('<button id="st-tab-webhooks" class="st-tab" type="button" role="tab" data-tab="webhooks" aria-controls="st-webhooks" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-link"/></svg><span data-i18n="settings.webhooks"></span></button>');
    expect(html.indexOf('id="st-tab-webhooks"')).toBeLessThan(html.indexOf('id="st-tab-general"'));
    const pane = html.slice(html.indexOf('<section id="st-webhooks"'), html.indexOf('<section id="st-general"'));
    expect(pane).toContain('role="tabpanel" aria-labelledby="st-tab-webhooks" tabindex="-1" hidden');
    for (const s of ['data-i18n="settings.webhooks.lede"', 'id="swh-off" class="pv-banner" data-i18n="hook.off" hidden', 'id="swh-made" class="card st-card swh-made" hidden',
      'id="swh-list"', '<form id="swh-add"', 'id="swh-name"', 'maxlength="60"', '<select id="swh-session" class="input">', '<option value="github" data-i18n="hook.kindGithub">',
      '<option value="generic" data-i18n="hook.kindGeneric">', '<label id="swh-events-field" class="field">', '<input id="swh-events" class="input" type="text" aria-describedby="swh-events-hint"',
      'data-i18n-placeholder="hook.eventsPlaceholder"', '<p id="swh-events-hint" class="field-hint" data-i18n="hook.eventsHint">', 'id="swh-instr"', 'maxlength="2000"', 'id="swh-add-ok" type="submit"', 'id="swh-msg" class="pv-meta" role="status" hidden']) {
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
    expect(fnBody(app, "whStartEdit")).toContain("whDraft = { id: h.id, name: h.name, session: h.sessionGone ? \"\" : h.session, instructions: h.instructions, events: webhookEventsText(h.events) };");
    // events (Stage 3.4y): the edit form's field only for a GitHub hook, from the draft; Save sends the list when it changed;
    // the create form sends them for GitHub only and shows its field only then
    for (const x of ['if (h.kind === "github") {', "events.value = whDraft.events;", "whDraft.events = events.value;", 'events.id = "swh-e-events";']) expect([x, form.includes(x)]).toEqual([x, true]);
    expect(save).toContain('if (h.kind === "github" && webhookEventsText(webhookEvents(whDraft.events)) !== webhookEventsText(h.events)) patch.events = webhookEvents(whDraft.events);');
    expect(app).toContain('events: kind === "github" ? webhookEvents($("swh-events").value) : [] }');
    expect(fnBody(app, "whKindShown")).toContain('const generic = $("swh-kind").value !== "github";');
    expect(fnBody(app, "renderWebhooks")).toContain("whKindShown();");
    expect(app).toMatch(/^\$\("swh-kind"\)\.addEventListener\("change", whKindShown\);$/m);
    // a refused filter keeps the focus on the events field (edit and create); whChange keeps the refusal's code
    expect(save).toContain('(whFailCode === "bad_webhook_events" && $("swh-e-events")) ||');
    expect(app).toContain('} else $(whFailCode === "bad_webhook_events" && kind === "github" ? "swh-events" : "swh-name").focus();');
    expect(fnBody(app, "whChange")).toContain('whFailCode = err.code || "";');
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

  test("Stage 3.5j: a change refused with no_such_webhook (the hook deleted in another tab) closes its form, drops the card and loads the list again", async () => {
    const app = appSource();
    // whChange, whSaveEdit, whRotate, whDelete, loadWebhooks and setWhMsg (with app.js msgLine) as the page has them (multi-line functions), on a
    // fake DOM and a stubbed api; loadWebhooks is the real one under another name, counted
    const fns = [fnBody(app, "msgLine"), fnBody(app, "loggedOut"), fnBody(app, "setWhMsg"), fnBody(app, "whChange"), fnBody(app, "whSaveEdit"), fnBody(app, "whRotate"), fnBody(app, "whDelete"), fnBody(app, "loadWebhooks").replace("async function loadWebhooks(", "async function loadWebhooksReal(")].join("\n}\n") + "\n}\n";
    const make = (answer: (path: string, opts?: { method?: string }) => unknown) => {
      const els = new Map<string, any>();
      const focused: string[] = [];
      const $ = (id: string) => {
        if (!els.has(id)) {
          const e: any = new FakeEl("DIV");
          e.id = id;
          e.focus = () => focused.push(id);
          // the list's card buttons (what Rotate / Delete focus after a change that worked); no secret shown
          e.querySelector = () => (id === "swh-list" ? { focus: () => focused.push("swh-list button") } : null);
          els.set(id, e);
        }
        return els.get(id);
      };
      const env: Record<string, unknown> = {
        $, focused, document: { activeElement: null }, t: (k: string) => k, webhookView: (r: any) => ({ ...r, hooks: [...r.hooks] }),
        webhookEvents: UI.webhookEvents, webhookEventsText: UI.webhookEventsText, encodeURIComponent,
        whFailed: (err: any) => () => `E:${err.code}`, whFocusEdit: (id: string) => focused.push(`edit:${id}`),
        whCancelEdit: () => { throw new Error("whCancelEdit: not expected"); },
        confirmDanger: async () => true, webhookSecret: () => { throw new Error("webhookSecret: not expected"); }, location: { origin: "http://x" },
        api: async (path: string, opts?: { method?: string }) => answer(path, opts),
      };
      const keys = Object.keys(env);
      return new Function(...keys, `"use strict";
let whData = null, whSessions = [], whProjects = [], whBusy = false, whMsg = null, whLoadFailed = false, whSeq = 0, whFailCode = "", whDraft = null, whMade = null;
const rendered = [];
let loads = 0;
function renderWebhooks() { rendered.push({ ids: whData ? whData.hooks.map((h) => h.id) : null, draft: whDraft && whDraft.id }); }
function loadWebhooks() { loads++; return loadWebhooksReal(); }
${fns}return {
  whChange, whSaveEdit, whRotate, whDelete, rendered, focused,
  get loads() { return loads; }, get whDraft() { return whDraft; }, get whData() { return whData; }, get whMsg() { return whMsg; },
  set whData(v) { whData = v; }, set whDraft(v) { whDraft = v; },
};`)(...keys.map((k) => env[k]));
    };
    const hook = (id: string, name: string) => ({ id, name, kind: "generic", session: "s1", instructions: "", events: [] });
    const a = hook("wa", "alpha"), b = hook("wb", "beta");
    const listed = { hooks: [b], enabled: true, limits: { name: 60, instructions: 2000, hooks: 20 } }; // the server's list: wa is gone
    const gone = Object.assign(new Error("no such webhook"), { code: "no_such_webhook" });
    const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
    const answer = (fail: Error | null) => (path: string, opts?: { method?: string }) => {
      if (opts?.method) { if (fail) throw fail; return { ...listed, hooks: [a, b] }; }
      return path === "/api/webhooks" ? listed : path === "/api/sessions" ? { sessions: [{ id: "s1", title: "S" }] } : { projects: [] };
    };
    // Save on a hook deleted meanwhile: the form closes at once (no second Save, no second 404), its card goes, the focus
    // goes to the create form's name, the list is loaded again once, and the reason stays on the status line
    const save = make(answer(gone));
    save.whData = { ...listed, hooks: [a, b] };
    save.whDraft = { id: "wa", name: "alpha 2", session: "s1", instructions: "", events: "" };
    await save.whSaveEdit(a);
    expect([save.whDraft, save.whData.hooks.map((h: any) => h.id), save.rendered.at(-1), save.focused]).toEqual([null, ["wb"], { ids: ["wb"], draft: null }, ["swh-name"]]);
    expect(save.loads).toBe(1);
    await flush();
    expect([save.loads, save.whDraft, save.whData.hooks.map((h: any) => h.id), save.whMsg.kind, save.whMsg.fn()]).toEqual([1, null, ["wb"], "error", "E:no_such_webhook"]);
    // Rotate / Delete refused the same way (no draft): the list is loaded again, which drops the gone card, and the focus
    // goes to the create form's name (not a button of the list the reload redraws)
    for (const act of ["whRotate", "whDelete"] as const) {
      const rot = make(answer(gone));
      rot.whData = { ...listed, hooks: [a, b] };
      await rot[act](a);
      await flush();
      expect([act, rot.loads, rot.whData.hooks.map((h: any) => h.id), rot.rendered.at(-1)?.ids, rot.whMsg.fn(), rot.focused]).toEqual([act, 1, ["wb"], ["wb"], "E:no_such_webhook", ["swh-name"]]);
    }
    // another refusal keeps the draft and loads nothing; a success closes the form and loads nothing either
    const bad = make(answer(Object.assign(new Error("bad name"), { code: "bad_webhook_name" })));
    bad.whData = { ...listed, hooks: [a, b] };
    bad.whDraft = { id: "wa", name: "x", session: "s1", instructions: "", events: "" };
    await bad.whSaveEdit(a);
    await flush();
    expect([bad.loads, bad.whDraft?.id, bad.whData.hooks.map((h: any) => h.id), bad.focused]).toEqual([0, "wa", ["wa", "wb"], ["swh-e-name"]]);
    const ok = make(answer(null));
    ok.whData = { ...listed, hooks: [a, b] };
    ok.whDraft = { id: "wa", name: "alpha 2", session: "s1", instructions: "", events: "" };
    await ok.whSaveEdit(a);
    await flush();
    expect([ok.loads, ok.whDraft, ok.focused, ok.whMsg.fn()]).toEqual([0, null, ["edit:wa"], "hook.saved"]);
  });

  // (Stage 5.6l, D295) a session's incoming sheet links here: a hook's card in view with its Edit button focused, or the
  // create form set to that session (its name focused); done at the next render with the list, once
  test("openWebhook / openWebhookNew: Settings > Webhooks at a hook's card, or the create form set to a session", () => {
    const app = appSource();
    expect(fnBody(app, "renderWebhooks")).toEndWith("whTakeWant();");
    const did: string[] = [];
    const card = { scrollIntoView: () => did.push("card in view"), querySelector: (q: string) => (q === "button:not([disabled])" ? { focus: () => did.push("edit focused") } : null) };
    const sel = { value: "1", options: [{ value: "1" }, { value: "5" }] };
    const name = { scrollIntoView: () => did.push("name in view"), focus: () => did.push("name focused") };
    const list = { querySelector: (q: string) => (q === '[data-hook="aaaaaaaa"]' ? card : null) };
    const $ = (id: string) => ({ "swh-list": list, "swh-session": sel, "swh-name": name } as Record<string, unknown>)[id];
    const fns = ["openWebhook", "openWebhookNew", "whTakeWant"].map((n) => `${fnBody(app, n)}\n}\n`).join("");
    const h = new Function("$", "CSS", "openSettings", `let whData = null, whWant = null;\n${fns}return { openWebhook, openWebhookNew, whTakeWant, data: (d) => { whData = d; }, want: () => whWant };`)($, { escape: (x: string) => x }, (tab: string) => did.push(`settings:${tab}`));
    h.openWebhook("aaaaaaaa");
    h.whTakeWant(); // (no list yet: kept for the render that has it)
    expect([did, h.want()]).toEqual([["settings:webhooks"], { hook: "aaaaaaaa" }]);
    h.data({ hooks: [] });
    h.whTakeWant();
    h.whTakeWant(); // (once)
    expect([did, h.want()]).toEqual([["settings:webhooks", "card in view", "edit focused"], null]);
    did.length = 0;
    h.openWebhookNew("5");
    h.whTakeWant();
    expect([did, sel.value]).toEqual([["settings:webhooks", "name in view", "name focused"], "5"]);
    // a session the picker does not list: the picker as it was, the form still focused
    did.length = 0;
    h.openWebhookNew("9");
    h.whTakeWant();
    expect([did, sel.value]).toEqual([["settings:webhooks", "name in view", "name focused"], "5"]);
  });
});
