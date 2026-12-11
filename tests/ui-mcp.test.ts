// related: whole-tree web/core/ web/lib/
// Settings > MCP in the UI (Stage 3.7h, D142; docs/mcp-design.md §6, §7.3): lib.d/mcp.js (the tab between extensions and
// memory, every MCP error code with a text, the pure helpers: mcpView's whitelist, mcpStatus's order, mcpMerge on rev /
// boot, the approve dialog's rows for every leaf of the spec, the ack dialog, an edit's body by the three secret rules
// and whether it needs a new approval, the paste's secret move, the tool filters, the limits), the texts in every
// language (plurals too), index.html (the tab, its empty panel, the server icon), the vanilla parts that stay
// (app.d/mcp.js: headMenu 27, SSE mcp 77 / extensions 87 / open 97 forwarded to the React store, a session's MCP tool
// card — toolCard 57: the server icon, the server's own tool name, the badge "MCP · <server> · host" / "MCP · <server>"
// from item.mcp only; app.d/mcp-listbox.js's overlay) and the CSS. The tab itself is React since Stage 8.2c:
// tests/web-mcp.test.tsx (what this file ran on a fake DOM until then); tests/e2e.d/mcp.ts adds, approves, edits and
// deletes a server in a real page, tests a running one, calls its tool and installs a pinned package.
// Run: bun test tests/ui-mcp.test.ts
import { describe, expect, test } from "bun:test";
import { MCP_ERRORS, MCP_LIMIT_RANGES } from "../src/mcp/types.ts";
import { NPM_EXACT, PEP440_EXACT } from "../src/mcp/config.ts";
import { launchDisplay } from "../src/mcp/import.ts";
import type { LaunchSpec } from "../src/mcp/types.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadLib, missingFrom, settingsTabIcon, settingsTabs, withLocale } from "./helpers/source.ts";
import ts from "typescript";
import { names, pageFiles, tsFiles } from "./helpers/ast-names.ts";
import { pageRegistries } from "./helpers/web-registries.ts";
import { code } from "./helpers/code-ast.ts";
import { cssMentions, cssRules, decls, pageDoc, rulesFor, spriteIds, type Where } from "./helpers/sheet.ts";
import * as controls from "../web/ui/controls.tsx";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const SECRET = "SENTINELsecret-37h-" + "q".repeat(20);
const HASH = "ab12cd34ef56" + "0".repeat(52);
const ID = "mabcdefghij", PID = "pabcdefghij";

/** A McpView as the server sends it (src/features/mcp.ts view), with overrides. */
const view = (o: Record<string, any> = {}) => ({
  id: ID, name: "e2e", scope: "global", projectId: null, projectName: null, transport: "stdio", enabled: false,
  launch: { kind: "command", display: "/opt/fake-mcp.ts --name e2e", package: null, version: null, image: null, args: ["--name", "e2e"], cwd: "neutral", flags: [] },
  secrets: { env: [{ name: "API_TOKEN", set: true, short: false }], headers: [] }, env: [{ name: "DEBUG", value: "1" }], passEnv: [],
  opts: { allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false }, warnings: ["shared_global"],
  approval: { state: "needed", hash12: HASH.slice(0, 12) }, status: { config: "needs_approval" },
  install: { state: "none", version: null, digest12: null, at: null, error: null, check: null }, projectsOff: [], instances: [],
  tools: { list: [], at: null }, unattended: false, instructions: true, maskPatterns: true, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 }, rev: 3,
  ...o,
});
const list = (servers: any[], o: Record<string, any> = {}) => UI.mcpView({ enabled: true, auth: "off", rev: 5, boot: "b1", runtimes: {}, servers, ...o });

describe("lib.d/mcp.js: the tab, the error codes, the texts", () => {
  test("the tab sits between extensions and memory, before general, and opens by its URL", () => {
    expect(missingFrom(UI.SETTINGS_TABS, ["extensions", "mcp", "memory", "general"])).toEqual([]);
    expect(UI.settingsRoute("settings/mcp")).toBe("mcp");
  });

  test("every MCP_ERRORS code (but the server's too_large) has a text of its own in every language, params kept", () => {
    const codes = Object.keys(MCP_ERRORS).filter((c) => c !== "too_large").sort();
    expect([...UI.MCP_ERROR_CODES].sort()).toEqual(codes);
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const c of [...codes, "secret_in_args", "client_install_line"]) {
        const text = UI.requestErrorText(c, "server words", { name: "X_NAME", names: ["A", "B"], max: 7, index: 2, field: "f", min: 1, status: 503, retryInSec: 9, runtime: "node", what: "w", project: "P1", reason: "ssh_off" });
        expect([l, c, text === "server words" || text.startsWith("err.")]).toEqual([l, c, false]);
        for (const p of (MCP_ERRORS as any)[c]?.params ?? []) if (p !== "signal" && p !== "code") expect([l, c, p, /\{\w+\}/.test(text)]).toEqual([l, c, p, false]);
      }
    });
    // the server's too_large keeps the message text it had (registering it would change every other request's)
    withLocale("en", () => expect(UI.requestErrorText("too_large", "x")).toBe(I18N.t("send.err.message_too_large")));
  });

  test("plurals in every language: tools, changed tools, the parse, the add", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const k of ["mcp.tools", "mcp.toolsChanged", "mcp.parsedN", "mcp.resultN", "mcp.addedN", "mcp.parsedBlocked", "mcp.addedNOff", "mcp.rt.changed"]) {
        expect([l, k, I18N.t(k, { count: 1 }).includes("1"), I18N.t(k, { count: 21 }).includes("21")]).toEqual([l, k, true, true]);
      }
    });
    withLocale("en", () => expect([I18N.t("mcp.tools", { count: 1 }), I18N.t("mcp.tools", { count: 2 })]).toEqual(["1 tool", "2 tools"]));
    withLocale("ko", () => expect(I18N.t("mcp.tools", { count: 21 })).toBe("도구 21개"));
  });
});

describe("lib.d/mcp.js: pure helpers", () => {
  test("mcpView: only known fields — a value, secret, token or URL the server should never send is dropped; malformed servers out", () => {
    const leak = { value: SECRET, secret: SECRET, token: SECRET, url: `https://x/${SECRET}` };
    const v = list([
      view({ ...leak, secrets: { env: [{ name: "API_TOKEN", set: true, short: false, ...leak }], headers: [{ name: "X-Key", set: false, short: false, value: SECRET }], bearer: { name: "bearer", set: true, short: true, value: SECRET } },
        http: { origin: "https://h", net: "public", cleartext: false, auth: "bearer", url: `https://h/${SECRET}` }, launch: { ...view().launch, url: SECRET }, tools: { list: [{ name: "echo", description: "d", token: SECRET }], at: 1 } }),
      { id: "bad", name: "x" }, null, { id: ID },
    ], { ...leak });
    expect(JSON.stringify(v)).not.toContain(SECRET);
    expect(v.servers.length).toBe(1);
    expect(v.servers[0].secrets).toEqual({ env: [{ name: "API_TOKEN", set: true, short: false }], headers: [{ name: "X-Key", set: false, short: false }], bearer: { name: "bearer", set: true, short: true } });
    expect(v.servers[0].env).toEqual([{ name: "DEBUG", value: "1" }]); // plain values stay (they are in mcp.json and the hash)
    for (const b of [null, {}, { servers: "x" }]) expect(UI.mcpView(b)).toMatchObject({ enabled: false, servers: [], configChanged: null });
    expect(UI.mcpView({ configChanged: { at: 7 }, fileProblem: "newer", unsafe: { project: "p", what: "home" } })).toMatchObject({ configChanged: { at: 7 }, fileProblem: "newer" });
    expect("unsafe" in UI.mcpView({ unsafe: { project: "p", what: "home" } })).toBe(false); // (Stage 6.6q: no server sends it since 6.5k)
  });

  test("mcpStatus: design §6.2's order — switch, off, off here, shadowed, config states, install, then the instance", () => {
    withLocale("en", () => {
      const s = (o: Record<string, any>) => list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 }, ...o })]).servers[0];
      const st = (o: Record<string, any>, inst: any = null, on = true) => UI.mcpStatus(s(o), inst, on).id;
      expect(st({}, null, false)).toBe("switch_off");
      expect(st({ enabled: false, effective: "shadowed" })).toBe("off");
      expect(st({ effective: "off-here", status: { config: "needs_approval" } })).toBe("off_here");
      expect(st({ effective: "shadowed", status: { config: "needs_approval" } })).toBe("shadowed");
      const order = ["file_unusable", "config_changed", "needs_value", "needs_approval", "unsafe_arg", "command_moved", "needs_install", "pin_changed"];
      for (const c of order) expect(st({ status: { config: c, params: { names: ["A"], project: "P", index: 0, what: "x" } } })).toBe(c);
      // installing / failed come before "needs install" and the pin
      expect(st({ status: { config: "needs_install" }, install: { state: "installing" } })).toBe("installing");
      expect(st({ status: { config: "needs_install" }, install: { state: "failed", error: "boom" } })).toBe("install_failed");
      // config ok: the instance
      const i = (state: string, o: Record<string, any> = {}) => ({ project: null, state, since: 1, ...o });
      expect([st({}), st({ transport: "http", http: { origin: "https://h", net: "public" } })]).toEqual(["stopped", "idle"]);
      // (Stage 3.7r) never listed (no tools, no list time): "not reached yet · Test", warn — until an instance runs or fails
      const never = { tools: { list: [], at: null } };
      expect([st(never), st({ ...never, transport: "http", http: { origin: "https://h" } }), st(never, i("ready")), st(never, i("error", { error: { code: "mcp_exited", text: "", at: 1 } })), st({ ...never, status: { config: "needs_approval" } }), st({ ...never, enabled: false })])
        .toEqual(["not_listed", "not_listed", "running", "error", "needs_approval", "off"]);
      expect(UI.mcpStatus(s(never), null, true)).toMatchObject({ tone: "warn", text: I18N.t("mcp.st.not_listed") });
      expect(["broken", "error", "backoff", "starting", "stopping"].map((x) => st({}, i(x, { error: { code: "mcp_exited", text: "", at: 1 }, retryInSec: 5 })))).toEqual(["broken", "error", "backoff", "starting", "stopping"]);
      expect([st({}, i("ready")), st({}, i("ready", { idleStopAt: Date.UTC(2026, 9, 22, 5, 32) })), st({ transport: "http", http: { origin: "https://h" } }, i("ready"))]).toEqual(["running", "running_idle", "connected"]);
      expect(UI.mcpStatus(s({ status: { config: "needs_value", params: { names: ["A", "B"] } } }), null, true).text).toBe("values needed: A, B");
      expect(UI.mcpStatus(s({}), i("backoff", { retryInSec: 7 }), true)).toMatchObject({ tone: "warn", text: "restarts in 7 s" });
      expect(UI.mcpStatus(s({}), i("error", { error: { code: "mcp_start_timeout" } }), true).text).toBe(`error: ${I18N.t("err.mcp_start_timeout")}`);
      expect(UI.mcpStatus(s({}), i("ready", { stale: true }), true).stale).toBe(true);
    });
    // an instance's error carries only its code: no "{status}", "{runtime}" or "{retryInSec}" shows, in any language
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const srv = list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, launch: { ...view().launch, kind: "npm" } })]).servers[0];
      for (const code of ["mcp_http_error", "mcp_runtime_missing", "mcp_backoff", "mcp_exited"]) {
        const inst = { project: null, state: "error", since: 1, error: { code, text: "", at: 1 } };
        const text = UI.mcpStatus(srv, inst, true).text;
        expect([l, code, text.includes("{"), UI.mcpErrorText(code, srv, inst).includes("{")]).toEqual([l, code, false, false]);
      }
      expect(UI.mcpErrorText("mcp_runtime_missing", srv, null)).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "node" }));
      expect(UI.mcpErrorText("mcp_backoff", srv, { retryInSec: 4 })).toBe(I18N.t("err.mcp_backoff", { retryInSec: 4 }));
    });
  });

  test("Stage 3.7k: the stored tool filters, the approval's \"changed\" and an instance error's params pass the whitelist; the params win over the guesses", () => {
    const v = list([view({
      approval: { state: "changed", hash12: HASH.slice(0, 12) },
      tools: { list: [], at: null, disabled: ["a", "x*", 7, null], readOnly: "b" },
      instances: [{ project: null, state: "error", since: 1, error: { code: "mcp_exited", text: "", at: 1, params: { code: 2, signal: { evil: SECRET }, "bad key": 1, long: "s".repeat(300) } } }],
    }), view({ id: "mzzzzzzzzzz", approval: { state: "bogus", hash12: "x" } })]);
    const [a, b] = v.servers;
    expect([a.approval.state, b.approval.state]).toEqual(["changed", "needed"]);
    expect([a.tools.disabled, a.tools.readOnly, b.tools.disabled, b.tools.readOnly]).toEqual([["a", "x*"], [], [], []]);
    expect(a.instances[0].error.params).toEqual({ code: 2, long: "s".repeat(100) });
    expect(JSON.stringify(v)).not.toContain(SECRET);
    // the pattern that covers a tool (as src/mcp/tools.ts matchesTool), and the raw list a toggle sends
    expect([UI.mcpToolPattern(["a", "x*"], "xy"), UI.mcpToolPattern(["a", "x*"], "a"), UI.mcpToolPattern(["*"], "any"), UI.mcpToolPattern([], "a")]).toEqual(["x*", null, "*", null]);
    expect([UI.mcpToolList(["gone", "x*"], "b", true), UI.mcpToolList(["gone", "x*", "b"], "b", false), UI.mcpToolList(["b"], "b", true), UI.mcpToolList(["x*"], "xy", false)]).toEqual([["gone", "x*", "b"], ["gone", "x*"], ["b"], ["x*"]]);
    for (const l of I18N_LOCALES) withLocale(l, () => {
      // the approval line: "changed" says approve again, with the Approve state ("needed": the icon, the button)
      expect(UI.mcpApprovalLine(a)).toEqual({ state: "needed", text: I18N.t("mcp.ap.again"), hash: HASH.slice(0, 12) });
      expect(UI.mcpApprovalLine(b).text).toBe(I18N.t("mcp.ap.needed"));
      expect([UI.mcpApprovalPending(a), UI.mcpApprovalPending(b), UI.mcpApprovalPending({ approval: { state: "approved" } })]).toEqual([true, true, false]);
      // the instance's own params win over the launch kind's guess; a command server's "command" is its program
      const npm = list([view({ launch: { ...view().launch, kind: "npm" } })]).servers[0];
      const cmd = list([view({ launch: { ...view().launch, kind: "command", display: "'/opt/my tool/srv'\\''s' --x" } })]).servers[0];
      const err = (code: string, params?: Record<string, unknown>) => ({ project: null, state: "error", since: 1, error: { code, text: "", at: 1, ...(params ? { params } : {}) } });
      expect(UI.mcpErrorText("mcp_runtime_missing", npm, err("mcp_runtime_missing", { runtime: "uv" }))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "uv" }));
      expect(UI.mcpErrorText("mcp_runtime_missing", npm, err("mcp_runtime_missing"))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "node" }));
      // stdio.ts's "command" for an npm server's spawn ENOENT: the launch kind's runtime, never an unfilled placeholder
      expect(UI.mcpErrorText("mcp_runtime_missing", npm, err("mcp_runtime_missing", { runtime: "command" }))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "node" }));
      expect(UI.mcpErrorText("mcp_runtime_missing", cmd, err("mcp_runtime_missing", { runtime: "command" }))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "/opt/my tool/srv's" }));
      expect(UI.mcpErrorText("mcp_exited", cmd, err("mcp_exited", { code: 1 }))).toBe(I18N.t("mcp.exit.code", { code: 1 }));
      expect(UI.mcpErrorText("mcp_exited", cmd, err("mcp_exited", { signal: "SIGKILL" }))).toBe(I18N.t("mcp.exit.signal", { signal: "SIGKILL" }));
      expect(UI.mcpErrorText("mcp_exited", cmd, err("mcp_exited"))).toBe(I18N.t("err.mcp_exited"));
      expect(UI.mcpErrorText("mcp_http_error", cmd, err("mcp_http_error", { status: 502 }))).toBe(I18N.t("err.mcp_http_error", { status: 502 }));
      // another code's params are not this code's (an event changed the code: no stale params)
      expect(UI.mcpErrorText("mcp_http_error", cmd, err("mcp_exited", { status: 502 })).includes("502")).toBe(false);
    });
    // an event of the same revision with the same code keeps the params GET gave (a new code drops them)
    const base = list([view({ instances: [{ project: null, state: "error", since: 1, error: { code: "mcp_exited", text: "t", at: 1, params: { code: 1 } } }] })]);
    const ev = (code: string) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "error", tools: 0, error: code }], install: [] });
    expect(UI.mcpMerge(base, ev("mcp_exited")).view.servers[0].instances[0].error).toMatchObject({ code: "mcp_exited", params: { code: 1 } });
    expect(UI.mcpMerge(base, ev("mcp_protocol")).view.servers[0].instances[0].error.params).toBeUndefined();
  });

  test("Stage 3.7m: a closed row (GET and event: mcp) says it reconnects on the next use; a docker image no registry served says why", () => {
    // (Stage 3.7u: listed servers — a never-listed one's event with tools loads the list, tested below)
    const ok = { enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 } };
    const closedRow = { project: null, state: "error", since: 1, closed: true, error: { code: "mcp_reconnect_budget", text: "", at: 1 } };
    const v = list([view({ ...ok, instances: [closedRow] }), view({ ...ok, id: "mzzzzzzzzzz", instances: [{ ...closedRow, state: "ready" }] })]);
    const [a, b] = v.servers;
    expect([a.instances[0].closed, Object.hasOwn(b.instances[0], "closed")]).toEqual([true, false]); // (an "error" row only)
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const st = UI.mcpStatus(a, a.instances[0], true);
      expect([l, st.id, st.tone, st.text]).toEqual([l, "closed", "warn", I18N.t("mcp.st.closed", { error: I18N.t("err.mcp_reconnect_budget") })]);
      expect([l, st.text.includes("{")]).toEqual([l, false]);
      const plain = UI.mcpStatus(a, { ...a.instances[0], closed: undefined }, true);
      expect([l, plain.id, plain.tone]).toEqual([l, "error", "danger"]);
      // no error code: the sentence without its "(…)" part
      const bare = UI.mcpStatus(a, { ...a.instances[0], error: null }, true);
      expect([l, bare.id, bare.tone, bare.text]).toEqual([l, "closed", "warn", I18N.t("mcp.st.closedPlain")]);
      expect([l, /[()（）{]/.test(bare.text)]).toEqual([l, false]);
    });
    // the event carries closed: an error row's closed comes and goes with it (a later ready, or a plain error, has none)
    const ready = list([view({ ...ok, instances: [{ project: null, state: "ready", since: 1, error: null }] })]);
    const ev = (state: string, closed?: boolean) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state, tools: 1, error: state === "error" ? "mcp_session_expired" : null, ...(closed ? { closed: true } : {}) }], install: [] });
    const closed = UI.mcpMerge(ready, ev("error", true));
    expect([closed.reload, closed.view.servers[0].instances[0].closed]).toEqual([false, true]);
    withLocale("en", () => expect(UI.mcpStatus(closed.view.servers[0], closed.view.servers[0].instances[0], true).text).toContain("reconnects on next use"));
    expect(Object.hasOwn(UI.mcpMerge(closed.view, ev("ready")).view.servers[0].instances[0], "closed")).toBe(false);
    expect(Object.hasOwn(UI.mcpMerge(closed.view, ev("error")).view.servers[0].instances[0], "closed")).toBe(false);
    // (user decision 2026-10-22) a docker install whose image no registry served: the install line and the error text
    // say it must be pullable from a registry, in the reader's language; the image shown as text (control characters too)
    const dk = (params?: Record<string, unknown>) => list([view({ launch: { ...view().launch, kind: "docker", image: "local/x" }, install: { state: "failed", version: null, digest12: null, at: null, error: "docker could not pull local/x:1: …", check: null, ...(params ? { params } : {}) } })]).servers[0];
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const pulled = I18N.t("mcp.inst.notPullable", { image: "local/x:1" });
      expect([l, UI.mcpInstallLine(dk({ pull: "local/x:1" })).text]).toEqual([l, I18N.t("mcp.inst.failed", { error: pulled })]);
      expect([l, pulled.includes("local/x:1"), pulled.includes("{")]).toEqual([l, true, false]);
      expect([l, UI.mcpInstallLine(dk()).text]).toEqual([l, I18N.t("mcp.inst.failed", { error: "docker could not pull local/x:1: …" })]);
      const inst = { project: null, state: "install_failed", since: 1, error: { code: "mcp_install_failed", text: "", at: 1, params: { pull: "local/x:1" } } };
      expect([l, UI.mcpErrorText("mcp_install_failed", dk(), inst)]).toEqual([l, pulled]);
      expect([l, UI.mcpErrorText("mcp_install_failed", dk(), { ...inst, error: { ...inst.error, params: undefined } })]).toEqual([l, I18N.t("err.mcp_install_failed")]);
    });
    withLocale("en", () => expect(UI.mcpInstallLine(dk({ pull: "evil\u202e/x:1" })).text).toContain("evil\\u{202e}/x:1"));
  });

  test("MUST_BE_PLAIN in lib.d/mcp.js is src/mcp/config.ts's list, entry for entry (the paste never moves a plain-only name into a secret field)", () => {
    // (Stage 8.9c: the two lists' regular expressions as the parser reads them, not the text between two marks)
    const regexes = (file: string): string[] => {
      const sf = ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true);
      const out: string[] = [];
      const visit = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && n.name.getText(sf) === "MUST_BE_PLAIN" && n.initializer && ts.isArrayLiteralExpression(n.initializer)) for (const e of n.initializer.elements) out.push(ts.isRegularExpressionLiteral(e) ? e.text : `not a regex: ${e.getText(sf)}`);
        ts.forEachChild(n, visit);
      };
      visit(sf);
      return out;
    };
    const server = regexes("src/mcp/config.ts");
    // (web/lib's copy: in whichever web/lib module declares it - Stage 8.9a split mcp.ts by topic)
    const lib = tsFiles("web/lib").flatMap(regexes);
    expect(server.length).toBeGreaterThan(30);
    expect(lib).toEqual(server);
  });

  test("mcpMerge: another boot or a newer revision reloads; a same-revision instance event updates states with no request", () => {
    const v = list([view({ status: { config: "ok" }, tools: { list: [], at: 1 } })]); // (a listed server: Stage 3.7u)
    const ev = (o: Record<string, any>) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [], install: [], ...o });
    expect(UI.mcpMerge(v, ev({ boot: "b2" })).reload).toBe(true);
    expect(UI.mcpMerge(v, ev({ rev: 6 })).reload).toBe(true);
    expect(UI.mcpMerge(v, ev({ rev: 6, config: true })).reload).toBe(true);
    expect(UI.mcpMerge(v, ev({ config: true }))).toEqual({ view: v, reload: false }); // this tab's own change, seen already
    expect(UI.mcpMerge(v, ev({ rev: 4 }))).toEqual({ view: v, reload: false });
    expect(UI.mcpMerge(v, "not json")).toEqual({ view: v, reload: false });
    expect(UI.mcpMerge(null, ev({})).reload).toBe(true);
    const m = UI.mcpMerge(v, ev({ instances: [{ id: ID, project: null, state: "ready", tools: 4, error: null }, { id: "mzzzzzzzzzz", project: null, state: "ready", tools: 1, error: null }], install: [{ id: ID, state: "installing", version: "1.2.3" }] }));
    expect(m.reload).toBe(false);
    expect(m.view.servers[0].instances).toMatchObject([{ project: null, state: "ready", tools: 4, error: null }]);
    expect(m.view.servers[0].install).toMatchObject({ state: "installing", version: "1.2.3" });
    const e = UI.mcpMerge(m.view, ev({ instances: [{ id: ID, project: null, state: "backoff", tools: 4, error: "mcp_exited", retryInSec: 8 }], install: [{ id: ID, state: "installing", version: "1.2.3" }] })).view.servers[0].instances[0];
    expect(e).toMatchObject({ state: "backoff", retryInSec: 8, error: { code: "mcp_exited" } });
  });

  test("mcpMerge (Stage 3.7i): an install that ended — its pseudo-instance gone or changed, or an end state in the event — loads the list", () => {
    const ev = (o: Record<string, any>) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [], install: [], ...o });
    const npm = { ...view().launch, kind: "npm", package: "@x/y", version: "0.0.1" };
    const installing = list([view({ status: { config: "needs_install" }, launch: npm, install: { ...view().install, state: "installing" }, instances: [{ project: null, state: "installing", since: 1 }] })]);
    const pseudo = (state: string) => ({ id: ID, project: null, state, tools: 0, error: state === "install_failed" ? "mcp_install_failed" : null });
    expect(UI.mcpMerge(installing, ev({ instances: [pseudo("installing")] })).reload).toBe(false); // still installing
    expect(UI.mcpMerge(installing, ev({})).reload).toBe(true); // the job ended well: the pseudo-instance went
    expect(UI.mcpMerge(installing, ev({ instances: [pseudo("install_failed")] })).reload).toBe(true);
    expect(UI.mcpMerge(installing, ev({ instances: [pseudo("installing"), { id: "mzzzzzzzzzz", project: null, state: "ready", tools: 1, error: null }] })).reload).toBe(false); // another server's
    // an update's install while the old version still runs (or after a crash record): the manager shows the real row, not
    // the pseudo-instance (src/mcp/manager.ts views()), so "installing" on the card with none in the event loads the list
    for (const row of [{ state: "ready", stale: true }, { state: "broken", error: { code: "mcp_exited", text: "", at: 1 } }, { state: "backoff", retryInSec: 3, error: { code: "mcp_exited", text: "", at: 1 } }]) {
      const live = list([view({ status: { config: "ok" }, launch: npm, install: { ...view().install, state: "installing" }, instances: [{ project: null, since: 1, ...row }], tools: { list: [], at: 1 } })]);
      const same = { id: ID, project: null, state: row.state, tools: 1, error: row.error ? "mcp_exited" : null };
      expect([row.state, UI.mcpMerge(live, ev({ instances: [same] })).reload]).toEqual([row.state, true]);
      // the install list says it still runs (the server's install list when it sends one): merged, no request
      expect([row.state, UI.mcpMerge(live, ev({ instances: [same], install: [{ id: ID, state: "installing", version: "0.0.2" }] })).reload]).toEqual([row.state, false]);
    }
    // an install list in the event (when the server sends one): an end state the card does not show reloads; "installing" does not
    const needed = list([view({ status: { config: "needs_install" }, launch: npm, install: { ...view().install, state: "needed" } })]);
    expect(UI.mcpMerge(needed, ev({ install: [{ id: ID, state: "installing", version: null }] })).reload).toBe(false);
    for (const state of ["installed", "failed"]) expect([state, UI.mcpMerge(needed, ev({ install: [{ id: ID, state, version: "0.0.1" }] })).reload]).toEqual([state, true]);
    expect(UI.mcpMerge(needed, ev({ install: [{ id: ID, state: "needed", version: null }] })).reload).toBe(false); // what it shows
    // an instance event of a server with no install keeps updating in place (no request)
    expect(UI.mcpMerge(list([view({ status: { config: "ok" }, tools: { list: [], at: 1 } })]), ev({ instances: [{ id: ID, project: null, state: "ready", tools: 2, error: null }] })).reload).toBe(false);
  });

  test("mcpMerge (Stage 3.7u): a server never listed loads the list when a row of it has tools or its running row went; starting, ready and a failure merge", () => {
    const ev = (instances: unknown[]) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances, install: [] });
    const row = (state: string, tools = 0, error: string | null = null) => ({ id: ID, project: null, state, tools, error });
    const never = list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" } })]);
    // the auto-list after on / approve: starting, then ready before its list — merged in place (the card says so)
    const starting = UI.mcpMerge(never, ev([row("starting")]));
    expect([starting.reload, starting.view.servers[0].instances.map((i: any) => i.state)]).toEqual([false, ["starting"]]);
    const ready = UI.mcpMerge(starting.view, ev([row("ready")]));
    expect([ready.reload, ready.view.servers[0].instances.map((i: any) => i.state)]).toEqual([false, ["ready"]]);
    // its list came: the tools (and that it is listed) are GET's
    expect(UI.mcpMerge(ready.view, ev([row("ready", 8)])).reload).toBe(true);
    // a list of no tool, then the idle stop: the running row went — GET says it is listed now
    expect(UI.mcpMerge(ready.view, ev([])).reload).toBe(true);
    // a failure (the auto-list's error row, a backoff) merges: the card shows it with the not-listed hint
    const failed = UI.mcpMerge(ready.view, ev([row("error", 0, "mcp_protocol")]));
    expect([failed.reload, failed.view.servers[0].instances[0].error.code]).toEqual([false, "mcp_protocol"]);
    expect(UI.mcpMerge(starting.view, ev([row("backoff", 0, "mcp_spawn_failed")])).reload).toBe(false);
    // another server's tools do not load this one
    expect(UI.mcpMerge(never, ev([{ ...row("ready", 3), id: "mzzzzzzzzzz" }])).reload).toBe(false);
    // the same events for a server listed once (with no tool): merged
    const listed = list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 }, instances: [{ project: null, state: "ready", since: 1 }] })]);
    expect([UI.mcpMerge(listed, ev([row("ready", 8)])).reload, UI.mcpMerge(listed, ev([])).reload]).toEqual([false, false]);
  });

  test("mcpToolBadge (Stage 3.7i): item.mcp only — host for stdio, none for HTTP; the server's tool name; control characters shown; anything else null", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const host = UI.mcpToolBadge({ type: "tool", name: "mcp__e2e__echo", mcp: { server: "e2e", transport: "stdio", scope: "global", tool: "echo" } });
      expect([l, host.text, host.title, host.tool, host.host]).toEqual([l, I18N.t("mcp.card.host", { server: "e2e" }), I18N.t("mcp.card.hostTitle", { server: "e2e" }), "echo", true]);
      expect([l, host.text.startsWith("MCP · e2e"), host.text === I18N.t("mcp.card.remote", { server: "e2e" }), /\{/.test(host.text + host.title)]).toEqual([l, true, false, false]);
      const remote = UI.mcpToolBadge({ mcp: { server: "github", transport: "http", tool: "search_issues" } });
      expect([l, remote.text, remote.host]).toEqual([l, "MCP · github", false]);
    });
    // no transport (a refusal before the server was known): no "host" claim
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const none = UI.mcpToolBadge({ mcp: { server: "gone" } });
      expect([l, none]).toEqual([l, { text: I18N.t("mcp.card.name", { server: "gone" }), head: I18N.t("mcp.card.name", { server: "gone" }), tail: "", title: I18N.t("mcp.card.title", { server: "gone" }), tool: "", host: false }]);
      expect([l, none.title === I18N.t("mcp.card.remoteTitle", { server: "gone" }), none.title === I18N.t("mcp.card.hostTitle", { server: "gone" })]).toEqual([l, false, false]);
      // stdio: cut after "MCP · <server>" (the card ellipsizes the head, never the "· host" tail); HTTP: no tail
      const h = UI.mcpToolBadge({ mcp: { server: "playwright", transport: "stdio" } });
      expect([l, h.head, h.head + h.tail, h.tail.length > 0]).toEqual([l, I18N.t("mcp.card.name", { server: "playwright" }), h.text, true]);
      expect([l, UI.mcpToolBadge({ mcp: { server: "gh", transport: "http" } }).tail]).toEqual([l, ""]);
    });
    // never from the name; nothing for a non-MCP card or a malformed one
    for (const item of [{ name: "mcp__e2e__echo" }, { mcp: null }, { mcp: "e2e" }, { mcp: { server: "" } }, { mcp: { server: 5 } }, null, undefined]) expect(UI.mcpToolBadge(item)).toBeNull();
    // the server's strings: clipped, a bidi override or line break shown as \u{…}
    const b = UI.mcpToolBadge({ mcp: { server: "s".repeat(60), transport: "stdio", tool: `x\u202Ey\n${"t".repeat(200)}` } });
    expect(b.tool.startsWith("x\\u{202e}y\\u{a}")).toBe(true);
    expect(b.tool.length).toBeLessThan(140);
    expect(b.text).toContain(`${"s".repeat(39)}…`);
    expect(b.text).not.toContain("s".repeat(40));
  });

  test("mcpApprovalBody: every leaf of the spec on a row (each launch kind and http), reachesHome a warning row, the hash's 12 characters last", () => {
    // every leaf's text (the enumerations transport / scope / cwd / net are shown translated, booleans as allowed / blocked)
    const ENUMS = new Set(["transport", "scope", "cwd", "net"]);
    const leaves = (x: unknown): string[] => (Array.isArray(x) ? x.flatMap(leaves) : x && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => (ENUMS.has(k) ? [] : leaves(v))) : x === null || typeof x === "boolean" ? [] : [String(x)]);
    const base = { transport: "stdio", scope: "global", projectId: null, install: { seq: 4 } };
    const std = (launch: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ ...base, stdio: {
      launch, env: [{ name: "API_TOKEN", secret: true }, { name: "DEBUG", secret: false, value: "verbose-1" }], passEnv: ["LANG", "TZ"], cwd: "neutral",
      allowInstallScripts: false, allowBuild: true, allowRepoHooks: false, reachesHome: false, resolved: { node: "/usr/bin/node-22", npm: "/usr/lib/npm-cli.js" }, ...more } });
    const specs = [
      std({ kind: "npm", package: "@scope/pkg", version: "1.2.3", bin: "pkg-bin", args: ["--flag", "a b"] }),
      std({ kind: "pypi", package: "mcp-x", version: "2.0.1", bin: null, with: ["extra==1"], python: "3.12", args: ["--db", "/tmp/x.db"] }),
      std({ kind: "docker", image: "ghcr.io/o/i", tag: "v9", digest: "sha256:abc", flags: ["-i", "--rm", "-e", "API_TOKEN"], args: ["serve"] }),
      std({ kind: "command", command: "/opt/bin/srv", args: ["--port", "0"] }, { reachesHome: true, cwd: "project" }),
      { ...base, scope: "project", projectId: PID, transport: "http", stdio: undefined, http: { origin: "http://10.0.0.5:8080", net: "private" } },
      { ...std({ kind: "command", command: "/x", args: [], futureField: "zz-unknown" }), novel: { deep: ["zz-novel"] } },
      // (Stage 10.7a, D531) a runtime path chosen in Settings, in the hash
      { ...std({ kind: "npm", package: "p", version: "1.0.0", args: [] }), runtimeSet: { node: "/opt/set/node" } },
    ];
    withLocale("en", () => {
      for (const spec of specs) {
        const sent = JSON.parse(JSON.stringify(spec));
        const rows = UI.mcpApprovalBody(sent, { projectName: "Proj", warnings: ["cleartext", "shared_global"], needed: true }, HASH);
        const text = rows.map(([, t]: string[]) => t);
        for (const leaf of leaves(sent)) {
          expect([spec.transport, leaf, text.some((t: string) => t.includes(leaf))]).toEqual([spec.transport, leaf, true]);
        }
        expect(rows.at(-1)).toEqual(["smc-ap-v smc-mono", HASH.slice(0, 12)]);
        expect(rows.at(-2)).toEqual(["smc-ap-k", "Check code"]);
        expect(rows[0][0]).toContain("cf-warn"); // where it runs, first
        expect(text.join("\n")).not.toContain(SECRET);
        if ((spec as any).stdio?.reachesHome) expect(rows.some(([c, t]: string[]) => c.includes("cf-warn") && t === I18N.t("mcp.ap.reachesHomeYes"))).toBe(true);
        if ((spec as any).stdio) expect(text).toContain("API_TOKEN (value not shown)");
        if (spec.scope === "project") expect(text).toContain("project Proj");
        if ((spec as any).runtimeSet) expect(rows.findIndex(([, t]: string[]) => t === I18N.t("mcp.ap.runtimeSet", { name: "node" })) + 1).toBe(rows.findIndex(([, t]: string[]) => t === "/opt/set/node"));
      }
    });
    // an empty or broken spec still ends with the hash
    expect(UI.mcpApprovalBody(null, null, HASH).at(-1)[1]).toBe(HASH.slice(0, 12));
    // control and format characters (a bidi override, a line break, a zero-width space) show as \u{…}: what is seen is what is hashed
    const tricky = std({ kind: "command", command: "/opt/srv", args: ["--allow \u202Eexe.txt", "a\nb", "z\u200Bw"] }, { env: [{ name: "MODE", secret: false, value: "x\u2066y" }] });
    const rows = UI.mcpApprovalBody(tricky, {}, HASH).map((r: string[]) => r[1]).join("|");
    expect(/[\u202E\n\u200B\u2066]/.test(rows)).toBe(false);
    for (const x of ["--allow \\u{202e}exe.txt", "a\\u{a}b", "z\\u{200b}w", "MODE=x\\u{2066}y"]) expect([x, rows.includes(x)]).toEqual([x, true]);
    expect(UI.mcpVisible("plain é 한글")).toBe("plain é 한글");
  });

  test("mcpAckBody: the servers on disk, then that every approval goes", () => {
    withLocale("en", () => {
      const rows = UI.mcpAckBody(list([view(), view({ id: "mzzzzzzzzzz", name: "remote", transport: "http", launch: undefined, http: { origin: "https://r.example", net: "public" } })]));
      expect(rows.map((r: string[]) => r[1])).toEqual([I18N.t("mcp.ack.lede"), "e2e", "Global · stdio · host · /opt/fake-mcp.ts --name e2e", "remote", "Global · HTTP · https://r.example", I18N.t("mcp.ack.clears")]);
      expect(rows.at(-1)[0]).toContain("cf-warn");
      expect(UI.mcpAckBody(list([])).map((r: string[]) => r[1])).toEqual([I18N.t("mcp.ack.lede"), I18N.t("mcp.ack.none"), I18N.t("mcp.ack.clears")]);
    });
  });

  test("mcpDraftBody: only what changed (with rev); secrets by the three rules; mcpNeedsReapproval on hashed fields only", () => {
    const s = list([view({ secrets: { env: [{ name: "API_TOKEN", set: true, short: false }, { name: "OTHER_KEY", set: true, short: false }], headers: [] } })]).servers[0];
    const d = () => UI.mcpDraftOf(s);
    expect(UI.mcpDraftBody(d(), s)).toEqual({ rev: 3 });
    // a name: no new approval; a typed secret: set (the others keep: no value key); a cleared one: null
    const a = d();
    a.name = "e2e-renamed";
    a.env.find((e: any) => e.name === "API_TOKEN").value = SECRET;
    a.env.find((e: any) => e.name === "OTHER_KEY").clear = true;
    expect(UI.mcpDraftBody(a, s)).toEqual({ rev: 3, name: "e2e-renamed", stdio: { env: [{ name: "DEBUG", secret: false, value: "1" }, { name: "API_TOKEN", secret: true, value: SECRET }, { name: "OTHER_KEY", secret: true, value: null }] } });
    expect(UI.mcpNeedsReapproval(s, a)).toBe(false);
    // an empty secret field keeps (no value key), and nothing else changed: no env in the body
    const k = d();
    expect(k.env.filter((e: any) => e.secret).every((e: any) => e.value === "")).toBe(true);
    expect(UI.mcpDraftBody(k, s).stdio).toBeUndefined();
    // the command line, a plain value, passEnv, an opt-in, cwd: a new approval
    for (const f of [(x: any) => { x.line = "/opt/fake-mcp.ts --name other"; }, (x: any) => { x.env[0].value = "2"; }, (x: any) => { x.passEnv = "LANG"; }, (x: any) => { x.opts.allowRepoHooks = true; }, (x: any) => { x.cwd = "project"; }, (x: any) => { x.env.push({ name: "NEW_KEY", secret: true, value: "v", clear: false }); }]) {
      const x = d();
      f(x);
      expect(UI.mcpNeedsReapproval(s, x)).toBe(true);
    }
    // the switches and limits: in the body, no new approval
    const sw = d();
    Object.assign(sw, { unattended: true, maskPatterns: false });
    sw.limits.idleMin = "0";
    expect(UI.mcpDraftBody(sw, s)).toEqual({ rev: 3, unattended: true, maskPatterns: false, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 0, outputKiB: 64 } });
    expect(UI.mcpNeedsReapproval(s, sw)).toBe(false);
    // a limit field left blank (or not a number) keeps its value: never 0 ("never stop" for idleMin)
    for (const v of ["", "  ", "abc"]) {
      const bl = d();
      bl.limits.idleMin = v;
      expect([v, UI.mcpDraftBody(bl, s)]).toEqual([v, { rev: 3 }]);
    }
    // http: a header's value typed sets it, empty keeps, cleared null; an address on another origin needs approval, the same origin does not
    const h = list([view({ transport: "http", launch: undefined, env: [], http: { origin: "https://h.example", net: "public", auth: "bearer" }, secrets: { env: [], headers: [{ name: "X-Key", set: true, short: false }, { name: "X-Org", set: true, short: false }], bearer: { name: "bearer", set: true, short: false } } })]).servers[0];
    const hd = UI.mcpDraftOf(h);
    hd.headers[0].value = SECRET;
    hd.bearer.clear = true;
    // (Stage 3.7r) clearing the bearer turns bearer auth off; typing one on a server without one turns it on
    expect(UI.mcpDraftBody(hd, h)).toEqual({ rev: 3, http: { headers: [{ name: "X-Key", value: SECRET }, { name: "X-Org" }], auth: "none" } });
    const none = list([view({ transport: "http", launch: undefined, env: [], http: { origin: "https://h.example", net: "public", auth: "none" }, secrets: { env: [], headers: [] } })]).servers[0];
    const nd = UI.mcpDraftOf(none);
    expect([nd.bearer, UI.mcpDraftBody(nd, none)]).toEqual([{ value: "", clear: false, set: false, had: false }, { rev: 3 }]);
    nd.bearer.value = SECRET;
    expect(UI.mcpDraftBody(nd, none)).toEqual({ rev: 3, http: { auth: "bearer", bearer: SECRET } });
    expect([UI.mcpNeedsReapproval(none, nd), UI.mcpDraftOf(list([view()]).servers[0]).bearer]).toEqual([false, null]);
    const kept = UI.mcpDraftOf(h);
    kept.bearer.value = `${SECRET}-2`;
    expect(UI.mcpDraftBody(kept, h)).toEqual({ rev: 3, http: { bearer: `${SECRET}-2` } });
    hd.url = "https://h.example/other?k=1";
    expect(UI.mcpNeedsReapproval(h, hd)).toBe(false);
    hd.url = "https://evil.example/mcp";
    expect(UI.mcpNeedsReapproval(h, hd)).toBe(true);
  });

  test("mcpPastedSecrets: credential values move out of the text (JSON env and headers, a line's K=V and docker -e), the rest stays", () => {
    const json = JSON.stringify({ mcpServers: {
      a: { command: "npx", args: ["-y", "@s/a@1.0.0"], env: { GITHUB_TOKEN: SECRET, DEBUG: "1", NODE_OPTIONS: "--x", OTHER_KEY: "<YOUR_KEY>", PLAIN: "ghp_" + "a".repeat(30) } },
      b: { url: "https://h.example/mcp", headers: { Authorization: `Bearer ${SECRET}`, "X-Org": "org-secret-value" } },
    } });
    const r = UI.mcpPastedSecrets(json);
    expect(r.text).not.toContain(SECRET);
    expect(r.text).not.toContain("a".repeat(30));
    expect(r.moved).toEqual([{ env: { GITHUB_TOKEN: SECRET, PLAIN: "ghp_" + "a".repeat(30) }, headers: {} }, { env: {}, headers: { "X-Org": "org-secret-value" }, bearer: SECRET }]);
    const back = JSON.parse(r.text).mcpServers;
    expect(back.a.env).toEqual({ GITHUB_TOKEN: "", DEBUG: "1", NODE_OPTIONS: "--x", OTHER_KEY: "<YOUR_KEY>", PLAIN: "" });
    expect(back.b.headers).toEqual({ Authorization: "Bearer ", "X-Org": "" });
    const line = UI.mcpPastedSecrets(`API_TOKEN=${SECRET} DEBUG=1 /opt/fake-mcp.ts --name e2e`);
    expect(line).toEqual({ text: "API_TOKEN= DEBUG=1 /opt/fake-mcp.ts --name e2e", moved: [{ env: { API_TOKEN: SECRET }, headers: {} }] });
    expect(UI.mcpPastedSecrets(`docker run -i -e API_KEY=${SECRET} -e LEVEL=2 img:1 serve`).text).toBe("docker run -i -e API_KEY= -e LEVEL=2 img:1 serve");
    // nothing to move: the same text; a later K=V (an argument) is not touched
    expect(UI.mcpPastedSecrets("npx @s/a@1.0.0 --token-file x TOKEN=keep").text).toBe("npx @s/a@1.0.0 --token-file x TOKEN=keep");
    expect(UI.mcpPastedSecrets("{ not json").text).toBe("{ not json");
    // names the server keeps plain (src/mcp/config.ts envMustBePlain: UV_*, NODE_*, GIT_*, *_PROXY, ...) never move, whatever they hold
    const plain = UI.mcpPastedSecrets(JSON.stringify({ env: { UV_INDEX_URL: "https://pypi.example/simple", NODE_AUTH_TOKEN: "npm_" + "b".repeat(30), https_proxy: "http://p:8080", API_TOKEN: SECRET } }));
    expect(plain.moved).toEqual([{ env: { API_TOKEN: SECRET }, headers: {} }]);
    expect(JSON.parse(plain.text).env).toEqual({ UV_INDEX_URL: "https://pypi.example/simple", NODE_AUTH_TOKEN: "npm_" + "b".repeat(30), https_proxy: "http://p:8080", API_TOKEN: "" });
    expect(UI.mcpPastedSecrets(`UV_INDEX_URL=https://pypi.example/simple uvx srv==1.0`).moved).toEqual([{ env: {}, headers: {} }]);
    // (Stage 3.7r) a README fragment is read as import reads it (its secrets move; the box gets the braced JSON), and a
    // client line's `-H 'Authorization: Bearer <token>'` gives its token as the bearer (the box keeps `Bearer '`)
    const frag = UI.mcpPastedSecrets(`"stripe": {"command": "npx", "args": ["pkg@1.0.0"], "env": {"FOO_CONFIG": "rk_live_${"c".repeat(24)}", "LEVEL": "2"}},`);
    expect([frag.moved, JSON.parse(frag.text).stripe.env]).toEqual([[{ env: { FOO_CONFIG: `rk_live_${"c".repeat(24)}` }, headers: {} }], { FOO_CONFIG: "", LEVEL: "2" }]);
    const two = UI.mcpPastedSecrets(`"a": {"url": "https://a.example/mcp", "headers": {"Authorization": "Bearer ${SECRET}"}}, "b": {"command": "/bin/x", "env": {"API_KEY": "${SECRET}"}}`);
    expect(two.moved).toEqual([{ env: {}, headers: {}, bearer: SECRET }, { env: { API_KEY: SECRET }, headers: {} }]);
    const hb = UI.mcpPastedSecrets(`claude mcp add --transport http corp https://mcp.example.com/mcp -H 'Authorization: Bearer ${SECRET}' -H 'X-Org: o1'`);
    expect(hb).toEqual({ text: "claude mcp add --transport http corp https://mcp.example.com/mcp -H 'Authorization: Bearer ' -H 'X-Org: o1'", moved: [{ env: {}, headers: {}, bearer: SECRET }] });
    expect(UI.mcpPastedSecrets("claude mcp add x -H 'Authorization: Bearer <YOUR_TOKEN>' https://a.example/").moved).toEqual([{ env: {}, headers: {} }]);
  });

  test("mcpClip, mcpStderrLines, mcpSecretsLine, mcpEffectiveText, mcpInstallLine", () => {
    expect(UI.mcpClip("x".repeat(400)).length).toBe(300);
    expect(UI.mcpStderrLines({ stderr: [...Array(50)].map((_, i) => `l${i}`).concat([5 as any]), install: 7 })).toEqual({ stderr: [...Array(40)].map((_, i) => `l${i + 10}`), install: "" });
    withLocale("en", () => {
      const s = list([view({ secrets: { env: [{ name: "A_KEY", set: true, short: false }, { name: "B_KEY", set: true, short: true }, { name: "C_KEY", set: false, short: false }], headers: [] } })]).servers[0];
      expect(UI.mcpSecretsLine(s)).toMatchObject({ missing: ["C_KEY"], text: "Secrets: A_KEY set, B_KEY set (too short to be masked in output), C_KEY value needed" });
      const all = list([view({ id: "mprojectsrv", scope: "project", projectId: PID, name: "fs" }), view({ effective: "shadowed", shadowedBy: "mprojectsrv" })]).servers;
      expect(UI.mcpEffectiveText(all[1], all)).toBe("shadowed — the project server fs is used");
      expect(UI.mcpEffectiveText({ effective: "off-here" }, [])).toBe("off in this project");
      expect(UI.mcpEffectiveText({ effective: "on" }, [])).toBe("");
      const npm = (o: any) => list([view({ launch: { ...view().launch, kind: "npm", package: "@s/p", version: "1.2.3" }, ...o })]).servers[0];
      expect(UI.mcpInstallLine(npm({ install: { state: "needed" } })).text).toBe("Install needed");
      expect(UI.mcpInstallLine(npm({ install: { state: "installed", version: "1.2.3", check: { latest: "1.3.0", at: 1, error: null } } }))).toEqual({ text: "Pinned to 1.2.3 · latest 1.3.0", latest: "1.3.0", update: true });
      expect(UI.mcpInstallLine(npm({ install: { state: "installed", version: "1.2.3", check: { latest: "1.2.3", at: 1, error: null } } })).text).toBe("Pinned to 1.2.3 · up to date");
      expect(UI.mcpInstallLine(npm({ install: { state: "failed", error: "E404" } })).text).toBe("Install failed: E404");
      // (Stage 10.4c, D500) no exact version: no pin, nothing to update to (a check's answer is not offered)
      const loose = (version: string) => list([view({ launch: { ...view().launch, kind: "npm", package: "@s/p", version }, install: { state: "none", check: { latest: "1.3.0", at: 1, error: null } } })]).servers[0];
      expect([UI.mcpInstallLine(loose("")), UI.mcpInstallLine(loose("^1")).text]).toEqual([{ text: "newest at every start", latest: null, update: false }, "the newest matching ^1 at every start"]);
      const ap = (version: string) => UI.mcpApprovalBody({ transport: "stdio", scope: "global", stdio: { launch: { kind: "pypi", package: "mcp-atlassian", version, with: [], args: [] } } }, {}, "0".repeat(64)).map((r: string[]) => r[1]);
      expect([ap("").includes(I18N.t("mcp.approve.unpinned")), ap("").includes("newest at every start"), ap("1.2.0").includes(I18N.t("mcp.approve.unpinned"))]).toEqual([true, true, false]);
      // (Stage 10.5x, SR5b S1) the runtime as a start finds it now and where from (notes.runtime; never in the spec): the
      // settings' runtime, the PATH's (found again at every start), an environment variable's, none; without the note
      // (an older server, an SSH host's server) the PATH line as before
      const dk = (notes: any) => UI.mcpApprovalBody({ transport: "stdio", scope: "global", stdio: { launch: { kind: "docker", image: "mcp/fake", tag: "1", flags: [], args: [] }, resolved: {} } }, notes, "0".repeat(64)).map((r: string[]) => r[1]);
      const row = (notes: any) => dk(notes)[dk(notes).indexOf("Path (docker)") + 1];
      expect([
        row({ runtime: { name: "docker", path: "/opt/docker/bin/docker", source: "doc" } }),
        row({ runtime: { name: "docker", path: "/usr/bin/docker", source: "path" } }),
        row({ runtime: { name: "docker", path: "/x/docker", source: "env" } }),
        row({ runtime: { name: "docker", path: null, source: null } }),
        row({}),
      ]).toEqual([
        "the runtime in Settings: /opt/docker/bin/docker", "on the PATH: /usr/bin/docker (found again at every start)",
        "the path in an environment variable: /x/docker", "not found now (looked for again at every start)", "found on the PATH (at every start)",
      ]);
    });
  });
});

describe("index.html, CSS and the vanilla parts (Stage 8.2c: the tab is React's, tests/web-mcp.test.tsx)", () => {
  const page = names(pageFiles()); // (Stage 8.9c: the page's names, parsed)
  // (Stage 11.7e, D585) the page, the sprite and the stylesheet parsed (tests/helpers/sheet.ts), the web code parsed
  // (tests/helpers/code-ast.ts) - not their text
  /** [sel, what its rules declare of `want`'s properties], to compare with [sel, want]. */
  const has = (sel: string, want: Record<string, string>, w: Where = {}) => { const d = decls(sel, w) ?? {}; return [sel, Object.fromEntries(Object.keys(want).map((k) => [k, d[k]]))]; };
  test("the tab button between extensions and memory, its empty panel (React draws it), the sprite's server icon; no native select, no markup from text", () => {
    expect(settingsTabIcon("mcp")).toBe("server"); // (Stage 8.7g, D426: the settings dialog draws the tab)
    expect(settingsTabs().indexOf("extensions")).toBeLessThan(settingsTabs().indexOf("mcp"));
    expect(settingsTabs().indexOf("mcp")).toBeLessThan(settingsTabs().indexOf("memory"));
    expect(pageDoc().getElementById("st-mcp")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    expect(spriteIds().filter((i) => i === "i-server").length).toBe(1);
    for (const f of ["features/mcp/McpPane.tsx", "features/mcp/Card.tsx", "features/mcp/AddCard.tsx", "ui/listbox.tsx", "features/mcp/parts.tsx", "features/mcp/actions.ts", "features/mcp/store.ts"]) {
      // no native <select>, no markup from text, no style prop; nothing kept in the browser but the scope's key
      const c = code([`web/${f}`]);
      const stores = c.calls.filter((x) => /(^|\.)localStorage\.setItem$/.test(x.callee) && x.args[0] !== "piayn.mcp.scope").length;
      expect([f, ["select", "innerHTML", "insertAdjacentHTML", "dangerouslySetInnerHTML", "style"].filter((n) => c.names.has(n)), c.names.has("sessionStorage") || stores > 0]).toEqual([f, [], false]);
    }
  });

  test("registrations: headMenu 27, SSE mcp 77 / extensions 87 / open 97 on both streams (forwarded to the React store), the listbox overlay; no relocalize, no settingsPane", () => {
    // (a session's MCP tool card, toolCard 57: web/features/mcp/tool-card.tsx since Stage 8.6h, tests/web-cards.test.tsx)
    for (const n of ["mcpToolCard", "mcpRelocalized", "settingsPane"]) expect([n, page.ids.has(n)]).toEqual([n, false]);
    // (Stage 8.8j, D429: app.d/mcp.js is gone, its registrations are web/features/mcp/index.ts's; run in tests/web-mcp.test.tsx)
    // (Stage 8.9c) the entry in the menu the page builds; its click opening the tab: tests/e2e.d/mcp.ts
    expect(pageRegistries().menus.headMenu).toContain("mcp");
    // (Stage 11.7e, D585) who holds the numbers, as the page registers them (tests/helpers/web-registries.ts)
    const reg = pageRegistries(), MCP = "web/features/mcp/index.ts";
    expect(reg.hooks.headMenu!.filter((h) => h.who === MCP).map((h) => h.order)).toEqual([27]);
    // (Stage 8.8w3) through state.ts's doors to the lazy store.ts's onEvent / onSwitch (their runs: tests/web-mcp.test.tsx)
    for (const s of ["session", "list"] as const) expect([s, reg.sse[s].filter((h) => h.who.endsWith(`${MCP} (both)`)).map((h) => `${h.who.split(" ")[0]} ${h.order}`)]).toEqual([s, ["mcp 77", "extensions 87", "open 97"]]);
    expect([...page.ids].filter((n) => /^onMcp/.test(n))).toEqual([]);
    // (Stage 8.7g) the vanilla listbox (app.d/mcp-listbox.js) is gone: the shared React one (web/ui/listbox.tsx) has the
    // overlay "mcp-listbox" at its numbers, registered by web/features/settings/index.ts (tests/web-settings.test.tsx)
    expect(page.strings.has("mcp-listbox")).toBe(false);
    for (const n of ["mcpSelect", "mcpListboxTake", "mcpListboxKeep"]) expect([n, page.ids.has(n)]).toEqual([n, false]);
    for (const [sel, want] of [[".tool summary .smc-tc", { "font-size": "11px" }], [".menu.smc-listbox", { position: "absolute" }], [".ui-check-input", { position: "absolute", width: "1px", height: "1px", opacity: "0" }], [".cf-body:has(> .smc-ap-k)", { display: "grid" }]] as const) expect(has(sel, want)).toEqual([sel, want]);
  });

  test("the shared form controls (Stage 3.7s): web/ui/controls.tsx's UiSeg / UiCheck / UiInput (app.js's gone with their last vanilla user, Stage 8.7h); their styles are app.css's, none left in mcp.css; CSS for MCP's touch and listbox", () => {
    for (const n of ["uiSeg", "uiCheck", "uiInput"]) expect([n, names(pageFiles()).ids.has(n)]).toEqual([n, false]);
    for (const n of ["UiSeg", "UiCheck", "UiInput"]) expect([n, typeof (controls as Record<string, unknown>)[n]]).toEqual([n, "function"]);
    // (Stage 11.7e, D585) the stylesheet parsed (tests/helpers/sheet.ts): which file, which selector, under which condition
    expect(cssRules("features/mcp/mcp.css").flatMap((r) => r.sels).filter((s) => /\.smc-(input|check|eye|seg)\b/.test(s))).toEqual([]);
    const APP = ["tokens", "base", "shell", "parts"].map((n) => `styles/${n}.css`), TOUCH = "@media (hover: none), (pointer: coarse)";
    const inApp = (sel: string, wrap?: string) => { const file = APP.find((f) => rulesFor(sel, { file: f, wrap }).length); return file ? decls(sel, { file, wrap }) : undefined; };
    expect([inApp(".ui-input")?.display, inApp(".ui-input-mono")?.["font-family"], inApp(".ui-input-mono .ui-input-field")?.["font-family"], inApp(".ui-check-box")?.flex, inApp(".ui-eye")?.flex])
      .toEqual(["flex", "var(--font-mono)", "var(--font-mono)", "none", "none"]);
    expect([inApp(".ui-eye", TOUCH)?.width, inApp(".ui-eye", TOUCH)?.height, inApp(".ui-check", TOUCH)?.["min-height"]]).toEqual(["44px", "44px", "44px"]);
    expect(cssMentions("#st-mcp")).toBe(false);
    // a settings segment's button: 40 px on a phone, 44 px on touch (that rule later, so it wins)
    const all = cssRules(), seg = (wrap: string) => all.findIndex((r) => r.wrap.join(" ") === wrap && r.sels.includes(".st-seg .seg-btn"));
    const phone = seg("@media (max-width: 899px)"), coarse = seg("@media (pointer: coarse)");
    expect([all[phone]?.decls["min-height"], all[coarse]?.decls["min-height"], phone < coarse]).toEqual(["40px", "44px", true]);
    const close = decls("#st-close", { wrap: "@media (pointer: coarse)" });
    expect([close?.width, close?.height]).toEqual(["44px", "44px"]);
    expect(has(".tool summary .smc-tc-b", { flex: "none", "white-space": "pre" })).toEqual([".tool summary .smc-tc-b", { flex: "none", "white-space": "pre" }]);
    expect(decls(".menu.smc-listbox")?.["max-width"]).toBe("min(440px, calc(100vw - 32px))");
    expect(has(".smc-option-hint", { flex: "0 100 auto", "min-width": "0" })).toEqual([".smc-option-hint", { flex: "0 100 auto", "min-width": "0" }]);
    // (the listbox's menu never pinned to the right: tests/web-mcp.test.tsx "the listbox's menu …", the parsed stylesheet)
  });
});

describe("lib.d/mcp.js: what the tab's checks also asked of the lib (Stage 3.7k, 3.7r)", () => {
  test("mcpToolPlain / mcpToolList; mcpVersionExact; MCP_LIMIT_RANGES is the server's, mcpLimitError; the version patterns are config.ts's", () => {
    expect([UI.mcpToolPlain("re*"), UI.mcpToolPlain("a b"), UI.mcpToolPlain("c.x-1_"), UI.mcpToolList(["b"], "re*", true), UI.mcpToolList(["re*"], "re*", false)]).toEqual([false, false, true, ["b"], ["re*"]]);
    expect([UI.mcpVersionExact("npm", "0.0.83"), UI.mcpVersionExact("npm", "latest"), UI.mcpVersionExact("npm", "^1.2.0"), UI.mcpVersionExact("pypi", "1.0rc1"), UI.mcpVersionExact("pypi", ">=1"), UI.mcpVersionExact("docker", "1")]).toEqual([true, false, false, true, false, false]);
    expect(UI.MCP_LIMIT_RANGES).toEqual(MCP_LIMIT_RANGES);
    expect([UI.mcpLimitError("idleMin", "0"), UI.mcpLimitError("idleMin", ""), UI.mcpLimitError("callSec", "1.5"), UI.mcpLimitError("outputKiB", "513")]).toEqual([null, null, { field: "callSec", min: 1, max: 1800 }, { field: "outputKiB", min: 8, max: 512 }]);
    // (Stage 11.7e, D585) mcpVersionExact agrees with config.ts's patterns on a spread of versions (was: the same text)
    const tries = ["0.0.83", "1.2.3", "1.2.3-beta.1", "1.2.3+build.7", "1.2.3-rc.1+b", "01.2.3", "1.2", "1", "latest", "^1.2.0", "~1.2.0", ">=1", "1.0rc1", "1.0a2", "1.0.post3", "1.0.dev4", "1.0b1.post2.dev3", "1.2.3.4.5.6", "1.2.3.4.5.6.7", "v1.2.3", "1.2.3 ", "1234567890.1.1", "", "1.2.3-", "1.0c1"];
    for (const [kind, re] of [["npm", NPM_EXACT], ["pypi", PEP440_EXACT]] as const) expect([kind, tries.filter((v) => UI.mcpVersionExact(kind, v) !== re.test(v.trim()))]).toEqual([kind, []]);
  });

  test("Stage 10.4u (SR4 O1): mcpLaunchLine is src/mcp/import.ts launchDisplay with another version (npm, PyPI with bin / with / python), the display for another kind", () => {
    const launches: LaunchSpec[] = [
      { kind: "npm", package: "@playwright/mcp", version: "0.0.40", args: ["--headless", "a b"] },
      { kind: "npm", package: "pkg", version: "", bin: "srv", args: [] },
      { kind: "pypi", package: "mcp-atlassian", version: "1.0", with: [], args: ["--x"] },
      { kind: "pypi", package: "p", version: "", bin: "cmd", with: ["extra==2.0"], python: "3.12", args: [] },
    ];
    for (const l of launches) for (const v of ["", "1.2.3", " latest ", "^1", ">=1,<2", "==1.*", "it's"]) {
      const view = { kind: l.kind, display: launchDisplay(l), package: (l as any).package, version: (l as any).version, args: l.args, bin: (l as any).bin ?? null, with: (l as any).with ?? [], python: (l as any).python ?? null };
      expect([l.kind, v, UI.mcpLaunchLine(view, v)]).toEqual([l.kind, v, launchDisplay({ ...l, version: v.trim() } as LaunchSpec)]);
    }
    expect(UI.mcpLaunchLine({ kind: "command", display: "/bin/x --a", package: null }, "1")).toBe("/bin/x --a");
  });

  test("Stage 3.7u: the approve dialog says a server that is on starts (or connects) once now to list its tools", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const host = UI.mcpApprovalBody({ transport: "stdio", scope: "global", projectId: null, install: { seq: 0 } }, {}, HASH);
      const remote = UI.mcpApprovalBody({ transport: "http", scope: "global", projectId: null, install: { seq: 0 }, http: { origin: "http://10.0.0.5", net: "private" } }, {}, HASH);
      expect([l, host[1], remote[1]]).toEqual([l, ["cf-note smc-ap-w", I18N.t("mcp.ap.listsNow")], ["cf-note smc-ap-w", I18N.t("mcp.ap.listsNowRemote")]]);
      expect([l, /\{|mcp\.ap/.test(host[1][1] + remote[1][1])]).toEqual([l, false]);
    });
  });
});

// ---- (wave 7.6, Stage 7.6f) servers of SSH hosts: the view's hosts, the scope picker's three groups, a host's view, a
// remote project's three sections, the cards' pills and host state, the add card's notes and body, the approve dialog's
// host rows, a session's tool card naming the host
describe("servers of SSH hosts (wave 7.6)", () => {
  const HID = "hdevboxaaaa", RPID = "premoteaaaa";
  const hosts = [{ id: HID, name: "devbox", dest: "u@devbox", os: "linux", state: "ready" }, { id: "hbrokenaaaa", name: "broken", dest: "broken", os: null, state: "latched", reason: "config_changed" }];
  const hostView = (o: Record<string, any> = {}) => view({ id: "mhostaaaaaa", name: "fs", scope: "host", host: { id: HID, name: "devbox", dest: "u@devbox" }, warnings: ["shared_host"], ...o });
  const keys = (n: any): string[] => { const out: string[] = []; const walk = (x: any) => { if (x.dataset?.uiKey) out.push(x.dataset.uiKey); for (const c of x.childNodes || []) walk(c); }; walk(n); return out; };
  const remoteProjects = [{ id: PID, name: "piayn", path: "/w/piayn" }, { id: RPID, name: "remote", path: "/home/u/proj", display: "~/proj", host: { id: HID, name: "devbox" } }];

  test("lib: mcpView keeps ssh, the hosts and a host's source; a server's host passes the whitelist; mcpWhere; the SSH states' status lines", () => {
    const v = list([hostView(), view({ host: { id: "not-a-host", name: "x" } })], { ssh: true, hosts: [...hosts, { id: "bad" }], effective: [{ id: "mhostaaaaaa", source: "host", shadows: ID }], secret: SECRET });
    expect([v.ssh, v.hosts.map((h: any) => [h.id, h.state, h.reason]), v.effective]).toEqual([true, [[HID, "ready", null], ["hbrokenaaaa", "latched", "config_changed"]], [{ id: "mhostaaaaaa", source: "host", shadows: ID }]]);
    expect([v.servers[0].scope, v.servers[0].host, v.servers[1].host, JSON.stringify(v)]).toEqual(["host", { id: HID, name: "devbox", dest: "u@devbox" }, null, expect.not.stringContaining(SECRET)]);
    expect([list([]).ssh, list([]).hosts]).toEqual([false, []]);
    expect(UI.mcpWhere(v.servers[0], v.hosts)).toEqual({ host: "devbox", state: null, reason: null });
    expect(UI.mcpWhere({ ...v.servers[0], host: { id: "hbrokenaaaa", name: null, dest: "broken" } }, v.hosts)).toEqual({ host: "broken", state: "latched", reason: "config_changed" });
    expect(UI.mcpWhere(v.servers[1], v.hosts)).toBeNull();
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const st = (config: string, params?: any) => UI.mcpStatus(UI.mcpView({ servers: [hostView({ enabled: true, status: { config, params } })] }).servers[0], null, true);
      expect([l, st("ssh_off").id, st("ssh_off").tone, st("no_host").tone, st("remote_unsupported", { what: "windows" }).text]).toEqual([l, "ssh_off", "muted", "danger", I18N.t("mcp.st.remote_unsupported", { what: "windows" })]);
      expect([l, /\{/.test(st("remote_unsupported", { what: "windows" }).text)]).toEqual([l, false]);
    });
    // shadowed by the host's server, or by the project's; a host's server off
    withLocale("en", () => {
      const servers = UI.mcpView({ servers: [view(), hostView(), view({ id: "mprojaaaaaa", scope: "project", projectId: RPID, name: "e2e" })] }).servers;
      expect(UI.mcpEffectiveText({ ...servers[0], effective: "shadowed", shadowedBy: "mhostaaaaaa" }, servers)).toBe(I18N.t("mcp.eff.shadowedHost", { name: "fs" }));
      expect(UI.mcpEffectiveText({ ...servers[0], effective: "shadowed", shadowedBy: "mprojaaaaaa" }, servers)).toBe(I18N.t("mcp.eff.shadowed", { name: "e2e" }));
      expect(UI.mcpEffectiveText({ ...servers[1], effective: "off" }, servers)).toBe(I18N.t("mcp.eff.offHost"));
    });
  });

  test("lib: the approve dialog says which machine (its name and destination), the scope host, no lock for a package; a tool card names the host", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const spec = { transport: "stdio", scope: "host", projectId: null, remote: { hostId: HID, dest: "u@devbox" }, install: { seq: 0 }, stdio: { launch: { kind: "npm", package: "@x/mcp", version: "1.2.3", bin: null, args: [] }, resolved: { npx: "/usr/bin/npx" }, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false } };
      const rows = UI.mcpApprovalBody(spec, { host: { name: "devbox", dest: "u@devbox" }, warnings: ["shared_host"] }, HASH).map((r: string[]) => r[1]);
      const hn = { name: "devbox", dest: "u@devbox" };
      expect([l, rows[0], rows[1]]).toEqual([l, I18N.t("mcp.approve.remoteStdio", hn), I18N.t("mcp.approve.remoteNoLock", hn)]);
      expect([l, rows.includes(I18N.t("mcp.ap.host")), rows.includes(I18N.t("mcp.ap.scopeHost", hn)), rows.includes("devbox (u@devbox)"), rows.includes(HID), rows.includes("/usr/bin/npx")]).toEqual([l, false, true, true, true, true]);
      expect([l, rows.includes(I18N.t("mcp.warn.shared_host")), rows.some((r: string) => /\{\w+\}/.test(r))]).toEqual([l, true, false]);
      const http = UI.mcpApprovalBody({ transport: "http", scope: "project", projectId: RPID, remote: { hostId: HID, dest: "u@devbox" }, install: { seq: 0 }, http: { origin: "http://localhost:9000", net: "loopback" } }, { projectName: "remote", host: { name: "devbox", dest: "u@devbox" } }, HASH).map((r: string[]) => r[1]);
      expect([l, http[0]]).toEqual([l, I18N.t("mcp.approve.remoteHttp", hn)]);
      // (Stage 7.7e, D407) a docker image: the host's docker (its path there) and the image pinned at the install; no lock line
      const dk = { ...spec, stdio: { ...spec.stdio, launch: { kind: "docker", image: "mcp/x", tag: "1", digest: null, flags: ["-i"], args: [] }, resolved: { docker: "/usr/local/bin/docker" } } };
      const drows = UI.mcpApprovalBody(dk, { host: hn }, HASH).map((r: string[]) => r[1]);
      expect([l, drows[0], drows[1], drows.includes(I18N.t("mcp.approve.remoteNoLock", hn)), /\{\w+\}/.test(drows[1])]).toEqual([l, I18N.t("mcp.approve.remoteStdio", hn), I18N.t("mcp.approve.remoteDocker", { ...hn, docker: "/usr/local/bin/docker" }), false, false]);
      expect([l, drows[1].includes("/usr/local/bin/docker")]).toEqual([l, false]); // (Stage 10.5v: found at every start, no path pinned)
      const b = UI.mcpToolBadge({ mcp: { server: "fs", transport: "stdio", scope: "host", tool: "read", host: "devbox" } });
      expect([l, b.text, b.head + b.tail, b.tail.includes("devbox"), b.title, b.host]).toEqual([l, I18N.t("mcp.card.ssh", { server: "fs", host: "devbox" }), b.text, true, I18N.t("mcp.card.sshTitle", { server: "fs", host: "devbox" }), false]);
    });
    // a host's name a server never sends here as markup: clipped, control characters shown
    expect(UI.mcpToolBadge({ mcp: { server: "fs", transport: "http", host: `d\u202Eb${"x".repeat(60)}` } }).text).toContain("d\\u{202e}b");
  });
});
