// Slash commands in the composer (Stage 2.5d): lib.js COMMANDS / parseCommand / commandQuery / suggestCommands /
// commandText / matchModels / thinkingFor, the cmd.* texts in every language, source checks of the page and the pairing
// of COMMANDS with their runners (the popup itself, its keys and the submit that runs a command: tests/web-commands.test.tsx
// since Stage 8.7c). Stage 3.0k: the registry is append-only (lib.js registerCommand); the commands below (KNOWN) are
// pinned as an ordered subsequence of it, and the ranking cases run on those only, so a feature that adds a command
// (say /clear) edits none of these lines; its own test checks its entry. Browser-less.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { COMMAND_LINE, appSource, headSource, pageSource, commandRegs, commandRunner, cssSource, htmlSource, itemsSource, loadLib, missingFrom, sessionsSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const names = (list: any[]) => list.map((c) => c.name);
/** The built-in commands as of Stage 3.0k, in registry order (help last), and those of them that take an argument. */
const KNOWN = ["compact", "reset", "instructions", "model", "thinking", "stop", "changes", "export", "plan", "until", "schedule", "help"];
const KNOWN_ARGS = ["compact", "reset", "model", "thinking", "plan", "until", "schedule"];
/** Those entries of the live registry (in its order): the ranking cases below see no later command. */
const known = () => UI.COMMANDS.filter((c: any) => KNOWN.includes(c.name));

describe("lib.js slash commands", () => {
  test("the registry: the built-in commands in order (later ones anywhere before help), help last, each needing a session but help", () => {
    expect(missingFrom(names(UI.COMMANDS), KNOWN)).toEqual([]);
    expect(names(UI.COMMANDS).at(-1)).toBe("help");
    expect(names(known())).toEqual(KNOWN); // each once
    expect(names(known().filter((c: any) => !c.session))).toEqual(["help"]);
    expect(names(known().filter((c: any) => c.args))).toEqual(KNOWN_ARGS);
  });

  test("parseCommand: only known names; paths and unknown names stay messages; argument-less commands take no text", () => {
    const p = (s: string) => { const r = UI.parseCommand(s); return r && [r.name, r.arg]; };
    expect(p("/compact")).toEqual(["compact", ""]);
    expect(p("  /compact keep the parser plan  ")).toEqual(["compact", "keep the parser plan"]);
    expect(p("/reset line one\nline two")).toEqual(["reset", "line one\nline two"]);
    expect(p("/Compact")).toEqual(["compact", ""]);
    expect(p("/model sonnet 4")).toEqual(["model", "sonnet 4"]);
    expect(p("/stop")).toEqual(["stop", ""]);
    expect(p("/help")).toEqual(["help", ""]);
    expect(p("/instructions")).toEqual(["instructions", ""]); // opens the editor; it never overwrites from the box
    for (const s of ["/usr/bin/foo is broken", "/usr is broken", "/etc/hosts", "/compactx", "/compact/x", "/ compact", "compact", "/", "", "/stop the server first", "/changes in a.ts look wrong", "/export now", "x /compact", "/model-x", "/instructions are unclear, please re-read them"]) expect([s, UI.parseCommand(s)]).toEqual([s, null]);
    // a list of its own (the commands available here)
    expect(UI.parseCommand("/compact", [{ name: "help" }])).toBe(null);
    expect(UI.parseCommand("/help", [{ name: "help" }]).name).toBe("help");
  });

  test("commandQuery: the name typed after a leading / while the text is only that", () => {
    expect(["/", "/co", "/Model", "/a-b"].map((s) => UI.commandQuery(s))).toEqual(["", "co", "model", "a-b"]);
    for (const s of ["", "co", " /co", "/co ", "/usr/", "/compact x", "a/b", "/co\n"]) expect([s, UI.commandQuery(s)]).toEqual([s, null]);
  });

  test("suggestCommands: all for \"\", name prefix first, then contains (2+ letters), then letters in order; hits mark them", () => {
    expect(names(UI.suggestCommands(""))).toEqual(names(UI.COMMANDS));
    // the ranking on the known commands (a later command may match these queries too)
    const k = known(), sug = (q: string) => UI.suggestCommands(q, k);
    expect(names(sug("c"))).toEqual(["compact", "changes"]);
    expect(sug("co")[0]).toMatchObject({ name: "compact", hits: [0, 1] });
    // "es" starts nothing: changes holds it (contains), then the scattered ones (reset: e…s? no: r-e-s-e-t holds "es")
    expect(names(sug("es"))).toEqual(["reset", "changes"]);
    expect(sug("es")[0].hits).toEqual([1, 2]);
    const cmp = sug("cmp");
    expect(names(cmp)).toEqual(["compact"]);
    expect(cmp[0].hits).toEqual([0, 2, 3]);
    expect(names(sug("t"))).toEqual(["thinking"]);
    expect(names(sug("th"))).toEqual(["thinking"]);
    expect(sug("usr")).toEqual([]);
    expect(sug("zz")).toEqual([]);
    // the default list is the live registry
    expect(UI.suggestCommands("co")[0]).toMatchObject({ name: "compact", hits: [0, 1] });
    // the registry is not changed by the hits
    expect(UI.COMMANDS[0].hits).toBeUndefined();
    // a narrower list (no session open: only help)
    expect(names(UI.suggestCommands("", known().filter((c: any) => !c.session)))).toEqual(["help"]);
  });

  test("commandText: a space after a name that takes an argument", () => {
    expect(UI.commandText({ name: "compact", args: true })).toBe("/compact ");
    expect(UI.commandText({ name: "stop" })).toBe("/stop");
    expect(UI.commandText({ name: "" })).toBe("/");
  });

  test("matchModels: exact provider/id, id or name first; else every word; one id from several providers -> the current one", () => {
    const rows = [
      { provider: "anthropic", id: "claude-sonnet-4", name: "Claude Sonnet 4" },
      { provider: "anthropic", id: "claude-opus-4", name: "Claude Opus 4" },
      { provider: "cliproxyapi", id: "claude-sonnet-4", name: "claude-sonnet-4" },
      { provider: "openai", id: "gpt-5", name: "GPT-5" },
    ];
    const keys = (l: any[]) => l.map((m) => `${m.provider}/${m.id}`);
    expect(keys(UI.matchModels(rows, "anthropic/claude-sonnet-4"))).toEqual(["anthropic/claude-sonnet-4"]);
    expect(keys(UI.matchModels(rows, "GPT-5"))).toEqual(["openai/gpt-5"]);
    expect(keys(UI.matchModels(rows, "claude opus"))).toEqual(["anthropic/claude-opus-4"]);
    expect(keys(UI.matchModels(rows, "opus4"))).toEqual(["anthropic/claude-opus-4"]); // Stage 3.8l: punctuation left out
    expect(keys(UI.matchModels(rows, "gpt5"))).toEqual(["openai/gpt-5"]);
    expect(keys(UI.matchModels(rows, "claude"))).toHaveLength(3);
    expect(keys(UI.matchModels(rows, "claude-sonnet-4"))).toEqual(["anthropic/claude-sonnet-4", "cliproxyapi/claude-sonnet-4"]);
    expect(keys(UI.matchModels(rows, "claude-sonnet-4", "cliproxyapi"))).toEqual(["cliproxyapi/claude-sonnet-4"]);
    expect(UI.matchModels(rows, "llama")).toEqual([]);
    expect(UI.matchModels(rows, "  ")).toEqual([]);
    expect(UI.matchModels(null, "x")).toEqual([]);
  });

  test("templates and skills (Stage 2.5e): serverCommands after the built-ins, commandQuery takes skill:, names with capitals match", () => {
    const rows = [
      { name: "review", kind: "template", description: "Review a file", argumentHint: "<file>", source: "project" },
      { name: "Plan.v2", kind: "template", description: "Plan", source: "global" },
      { name: "compact", kind: "template", description: "a built-in's name: the built-in wins" },
      { name: "skill:fix-bug", kind: "skill", description: "Fix a bug", source: "project" },
      { name: "bad name", kind: "template" }, { name: "x", kind: "other" }, null, { name: 5 },
      { name: "review", kind: "template", description: "a second of a name" },
    ];
    const list = UI.serverCommands(rows, known()); // (against the known built-ins: a later /review would take that row)
    expect(list).toEqual([
      { name: "review", kind: "template", description: "Review a file", argumentHint: "<file>", source: "project", server: true, args: true, session: false },
      { name: "Plan.v2", kind: "template", description: "Plan", argumentHint: "", source: "global", server: true, args: true, session: false },
      { name: "skill:fix-bug", kind: "skill", description: "Fix a bug", argumentHint: "", source: "project", server: true, args: true, session: false },
    ]);
    expect(UI.serverCommands(undefined)).toEqual([]);
    expect(UI.serverCommands([{ name: "compact", kind: "template" }])).toEqual([]); // (the default: the live registry)
    expect(["/skill:", "/skill:fi", "/plan.v"].map((q) => UI.commandQuery(q))).toEqual(["skill:", "skill:fi", "plan.v"]);
    const all = [...known(), ...list]; // (the known built-ins: a later /review or /planx would rank here too)
    expect(names(UI.suggestCommands("skill:", all))).toEqual(["skill:fix-bug"]);
    expect(names(UI.suggestCommands("plan", all))).toEqual(["plan", "Plan.v2"]); // (the built-in /plan first, Stage 2.5f)
    expect(names(UI.suggestCommands("rev", all))).toEqual(["review"]);
    expect(names(UI.suggestCommands("", all))).toEqual([...KNOWN, "review", "Plan.v2", "skill:fix-bug"]);
    // not parseCommand's: their text is sent (the server expands it)
    expect(UI.parseCommand("/review a.ts", known())).toBe(null); // (the built-ins only, as the default list: a later /review would parse)
    expect(UI.commandText(list[0])).toBe("/review ");
    // Enter on a name typed out: a built-in's in any case, a template's exactly (else picking it again would loop)
    expect([UI.commandTyped(" /Compact ", known()[0]), UI.commandTyped("/Plan.v2", list[1]), UI.commandTyped("/plan.v2", list[1]), UI.commandTyped("/review x", list[0])]).toEqual([true, true, false, false]);
    expect(UI.commandOfItem({ command: { kind: "skill", name: "fix", typed: "/skill:fix now" } })).toEqual({ kind: "skill", name: "fix", typed: "/skill:fix now" });
    for (const it of [{}, { command: { kind: "x", typed: "/a" } }, { command: { kind: "template" } }, null]) expect(UI.commandOfItem(it)).toBe(null);
  });

  test("thinkingFor: a level id (its label is the id since 3.6k), any case", () => {
    const levels = ["off", "low", "medium", "high"];
    expect(UI.thinkingFor(levels, "HIGH")).toBe("high");
    expect(UI.thinkingFor(levels, "max")).toBe(null);
    expect(UI.thinkingFor(levels, "Medium")).toBe("medium");
    expect(UI.thinkingFor(null, "low")).toBe(null);
  });
});

describe("slash command texts", () => {
  test("every command has a description (and an argument hint when it takes one) in every language", () => {
    const dicts = (globalThis as any).PiaynLocales;
    for (const l of I18N_LOCALES) {
      const d = dicts[l];
      for (const c of UI.COMMANDS) {
        expect([l, c.name, typeof d[`cmd.${c.name}`]]).toEqual([l, c.name, "string"]);
        if (c.args) expect([l, c.name, typeof d[`cmd.${c.name}.args`]]).toEqual([l, c.name, "string"]);
      }
      for (const k of ["cmd.label", "cmd.needSession", "cmd.failed", "cmd.noModel", "cmd.modelSet", "cmd.modelFollow", "cmd.modelPinned", "cmd.noThinking", "cmd.badLevel", "cmd.thinkingSet", "cmd.notWorking", "cmd.busy", "cmd.kindTemplate", "cmd.kindSkill", "cmd.skillArgs", "cmd.expandedTemplate", "cmd.expandedSkill"]) expect([l, k, typeof d[k]]).toEqual([l, k, "string"]);
    }
  });
});

describe("slash command wiring (source checks; the popup, its keys, the run and the submit: tests/web-commands.test.tsx since Stage 8.7c)", () => {
  const html = htmlSource();
  const app = appSource();
  // (Stage 8.7a, D427) the composer's keys and submit: web/core/composer.ts (their order: tests/web-composer.test.tsx)
  const comp = readFileSync(join(ROOT, "web", "core", "composer.ts"), "utf8");
  const CMD = readFileSync(join(ROOT, "web", "features", "composer", "commands.ts"), "utf8");
  const css = cssSource();
  test("index.html: the / popup's host beside the @ popup's (div#cmd: web/features/composer)", () => {
    expect(html.indexOf('<span id="cmd-host" class="host-part"></span>')).toBeGreaterThan(html.indexOf('<span id="mention-host" class="host-part"></span>'));
    expect(css).toContain(".cmd-desc{");
    expect(css).toContain(".cmd-off{");
  });
  test("a sent template shows folded; ↑ and Edit start from what was typed; the composer's keys: the / popup first", () => {
    expect(itemsSource()).toContain('__text: cmd ? cmd.typed : item.text || ""'); // (the log's user row, React since Stage 8.6e / 8.6l)
    expect(pageSource()).toContain('sessionSent: () => [...$("col").querySelectorAll(".msg-user:not(.queued)")].map((n: any) => n.__text || ""),'); // (web/core/page/composer.ts since Stage 8.8i)
    expect(sessionsSource()).toContain('call("editResend", current(), u.__entryId, u.__text)'); // (web/features/fork since Stage 8.6i)
    expect(itemsSource()).toContain('? <div className="bubble cmd-msg"><div className="cmd-typed">{cmd.typed}</div><details className="cmd-expanded">');
    expect(css).toContain(".cmd-expanded-text{");
    // a template typed out is a message: the popup closes as it is sent (the box is emptied without an input event)
    const submit = comp.slice(comp.indexOf("async submit() {"));
    expect(submit.indexOf("env.closeCommands?.();")).toBeGreaterThan(submit.indexOf("if (took) { await took; return; }"));
    expect(submit.indexOf("env.closeCommands?.();")).toBeLessThan(submit.indexOf("if (get().sending) { c.notice(stillSending, \"info\"); return; }"));
    const keys = comp.slice(comp.indexOf("keydown(e: KeyboardEvent) {"));
    expect(keys.indexOf("env.commandKey?.(e)")).toBeLessThan(keys.indexOf("env.mentionKey?.(e)"));
    expect(pageSource()).toContain("commandKey: (e) => commandKey(e), mentionKey: (e) => mentionKey(e),");
    expect(pageSource()).toContain('popupShown: () => !!stores.composer.getState().mention || !!stores.composer.getState().cmd,');
    // the dialogs and the commands share one request each
    const flows = readFileSync(join(ROOT, "web", "features", "ctx", "flows.ts"), "utf8"); // (Stage 8.7e: app.js's runCompact / runReset / editInstructions lead there)
    for (const s of ["submit: (text) => runCompact(id, text),", "submit: (text) => runReset(id, text),", "submit: (text) => saveInstructions(id, text),"]) expect(flows).toContain(s);
    // (Stage 8.8i: the runners are web/core/page/commands.ts's, the same requests by name)
    for (const s of ['command("compact", (arg, sid) => orThrow(bridgeCall("runCompact", sid, arg)));', 'command("reset", (arg, sid) => orThrow(bridgeCall("runReset", sid, arg)));', 'command("instructions", (arg, sid) => bridgeCall("editInstructions", sid));']) expect(pageSource()).toContain(s);
    // a command is not kept in the sent-message ring
    expect(CMD).not.toContain("rememberSent");
  });
  test("runners (Stage 3.2b): every COMMANDS entry has exactly one runner and every runner an entry (the page's registry: web/core/commands.ts)", () => {
    // each vanilla registration starts at column 0 (the parser misses none: indented, a name not in quotes, ...), after
    // App has the registry; names are unique (registering them in a real registry would throw on a second one)
    const all = app.split("\n").filter((l) => l.includes("App.command(") && !l.includes("headMade()!.App.command(") && !/^\s*(\/\/|\/\*|\*)/.test(l)); // (comments left out; page/commands.ts registers through its own helper)
    const regs = commandRegs(app);
    expect(regs.length).toBe(all.length);
    // (Stage 8.8e, D429) App gets the registry in the page head (web/core/page-head.ts), before app.js's first line
    const head = headSource(), made = head.indexOf("\n  Object.assign(App, pageCommands());\n");
    expect(made).toBeGreaterThan(head.indexOf("\n  Object.assign(App, L.overlayRegistry());\n"));
    // (Stage 8.8i) the page's model commands register on it from web/core/page/commands.ts, called after the head
    expect(app.indexOf("= pageModelCommands(")).toBeGreaterThan(app.indexOf("} = pageHead({"));
    const PAGE = readFileSync(join(ROOT, "web", "core", "page", "commands.ts"), "utf8");
    const reg = UI.commandRegistry();
    for (const r of regs) reg.command(r.name, () => {});
    // (Stage 8.2k) the React features' (web/features/<name>/index.ts: command?.("<name>", ...) through legacy App.command)
    // and (Stage 8.7c) those that import command() (web/features/composer/commands.ts: /help; 8.7f spend/index.ts: /spend)
    const web = readdirSync(join(ROOT, "web/features")).flatMap((f) => { try { return [...readFileSync(join(ROOT, "web/features", f, "index.ts"), "utf8").matchAll(/\bcommand(?:\?\.)?\("([\w-]+)"/g)].map((m) => m[1]!); } catch { return []; } })
      .concat([...CMD.matchAll(/\bcommand\("([\w-]+)"/g)].map((m) => m[1]!), [...PAGE.matchAll(/^  command\("([\w-]+)"/gm)].map((m) => m[1]!));
    for (const n of web) reg.command(n, () => {});
    const entries = names(UI.COMMANDS), runners = [...regs.map((r) => r.name), ...web];
    for (const n of entries) expect([n, runners.filter((x) => x === n).length]).toEqual([n, 1]);
    for (const n of runners) expect([n, entries.filter((x) => x === n).length]).toEqual([n, 1]);
    for (const n of KNOWN) expect(runners).toContain(n);
    // (the page's runtime list: tests/e2e.test.ts reads __piayn.commandNames() against COMMANDS)
    expect(CMD).toContain("try { not = await runner(cmd.name)(cmd.arg, id!); }");
  });
  test("commandRegistry (Stage 3.2b): a runner per name, registration order; a second one, a bad name or a non-function throws", () => {
    const reg = UI.commandRegistry(), seen: unknown[] = [];
    expect(reg.commandRun("sample")).toBeUndefined();
    expect(reg.commandRun("constructor")).toBeUndefined(); // (a Map: no inherited names)
    reg.command("sample", (arg: string, sid: string) => { seen.push([arg, sid]); return "done"; });
    reg.command("sample-two", () => {});
    expect(reg.commandNames()).toEqual(["sample", "sample-two"]);
    expect(reg.commandRun("sample")("x", "s1")).toBe("done");
    expect(seen).toEqual([["x", "s1"]]);
    expect(() => reg.command("sample", () => {})).toThrow("command sample: registered twice");
    expect(() => reg.command("", () => {})).toThrow("non-empty string");
    expect(() => reg.command(7 as any, () => {})).toThrow("non-empty string");
    expect(() => reg.command("sample-three", null)).toThrow("run must be a function");
    expect(reg.commandNames()).toEqual(["sample", "sample-two"]); // the failed ones left nothing
    expect(UI.commandRegistry().commandNames()).toEqual([]); // each registry its own
  });
});
