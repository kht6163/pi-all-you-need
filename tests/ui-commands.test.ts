// Slash commands in the composer (Stage 2.5d): lib.js COMMANDS / parseCommand / commandQuery / suggestCommands /
// commandText / matchModels / thinkingFor, the cmd.* texts in every language, source checks of the page and the pairing
// of COMMANDS with their runners (the popup itself, its keys and the submit that runs a command: tests/web-commands.test.tsx
// since Stage 8.7c). Stage 3.0k: the registry is append-only (lib.js registerCommand); the commands below (KNOWN) are
// pinned as an ordered subsequence of it, and the ranking cases run on those only, so a feature that adds a command
// (say /clear) edits none of these lines; its own test checks its entry. Browser-less.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, missingFrom } from "./helpers/source.ts";
import { code } from "./helpers/code-ast.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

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
    // (Stage 12.7b, D659) a "/…" token in the text whose end the caret is at (after a space or a line start): {from, to, q}
    expect(UI.skillTokenAt("fix /sk", 7)).toEqual({ from: 4, to: 7, q: "sk" });
    expect(UI.skillTokenAt("a\n/skill:Fi more", 11)).toEqual({ from: 2, to: 11, q: "skill:fi" });
    expect(UI.skillTokenAt("/fi more", 3)).toEqual({ from: 0, to: 3, q: "fi" });
    for (const [s, at] of [["a/fi", 4], ["go /fix", 6], ["see /home/x", 11], ["go", 2], ["go /x", 99]] as const) expect([s, UI.skillTokenAt(s, at)]).toEqual([s, null]);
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
    // (Stage 12.7b, D659) the skills it expanded: an entry from before them, its one name
    expect(UI.commandOfItem({ command: { kind: "skill", name: "fix", typed: "/skill:fix now" } })).toEqual({ kind: "skill", name: "fix", typed: "/skill:fix now", skills: ["fix"] });
    expect(UI.commandOfItem({ command: { kind: "skill", name: "fix", typed: "/skill:fix /skill:lint", skills: ["fix", "lint", 5] } })!.skills).toEqual(["fix", "lint"]);
    expect(UI.commandOfItem({ command: { kind: "template", name: "r", typed: "/r" } })!.skills).toEqual([]);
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
  // (Stage 8.7a, D427) the composer's keys and submit: web/core/composer.ts (their order: tests/web-composer.test.tsx)
  // (Stage 11.7c, D585) the / popup's host after the @ popup's: tests/web-app-shell.test.tsx "drawn at once …" (every [id] in
  // order, the hosts empty); .cmd-desc, .cmd-off and .cmd-expanded-text have rules: tests/web-ui-css.test.tsx "ui-commands"
  test("a sent template shows folded; ↑ and Edit start from what was typed; the composer's keys: the / popup first", () => {
    // (Stage 11.7f, D585) the log's user row shows the typed text, the expanded one folded, its __text the typed one:
    // tests/web-items.test.tsx "(Stage 11.7f) a sent template shows what was typed, …"; ↑ takes the sent rows' typed text:
    // tests/web-composer.test.tsx's sessionSent; Edit resends it: tests/web-fork.test.tsx editResend
    // a template typed out is a message: the popup closes as it is sent (the box is emptied without an input event), not
    // when a submit hook took it: tests/web-composer.test.tsx "a submit a 'submit' handler took closes no popup; …"
    // (the composer's keys, the / popup's before the @ popup's: tests/web-composer.test.tsx's order record; the page hands
    // the composer its commandKey, mentionKey and popupShown: tests/web-page-me.test.ts "pageComposerPart: … its names call
    // the composer's")
    // the dialogs and the commands share one request each (the dialogs' runCompact / runReset: tests/web-ctx.test.tsx)
    // (Stage 8.8i: the runners are web/core/page/commands.ts's, the same requests by name)
    // (Stage 11.7f, D585) the runners run them, a refusal thrown with its words: tests/web-page-me.test.ts "the runners are on
    // the page's registry once; …"
    // a command is not kept in the sent-message ring (AST)
    expect(code(["web/features/composer/commands.ts"]).names.has("rememberSent")).toBe(false);
  });
  test("runners (Stage 3.2b): every COMMANDS entry has exactly one runner and every runner an entry (the page's registry: web/core/commands.ts)", () => {
    // (Stage 8.9c, D439) the runners as the page and the features register them (tests/helpers/web-registries.ts: the
    // page run, then virtual:features; a second runner for a name throws there, a registration before App has the
    // registry too), not their source lines
    const reg = pageRegistries();
    expect(reg.error).toBeNull();
    const entries = names(UI.COMMANDS), runners = reg.commands;
    for (const n of entries) expect([n, runners.filter((x) => x === n).length]).toEqual([n, 1]);
    for (const n of runners) expect([n, entries.filter((x) => x === n).length]).toEqual([n, 1]);
    for (const n of KNOWN) expect(runners).toContain(n);
    // (the page's runtime list: tests/e2e.test.ts reads __piayn.commandNames() against COMMANDS; the popup runs a name's
    // runner with its argument and the session: tests/web-commands.test.tsx "a known name runs its runner …")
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
