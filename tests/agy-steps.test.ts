// Antigravity's run view parser (Stage 9.5m, D451; src/agy-steps.ts, rewritten from pi-pocket (MIT) 0.32.0
// antigravity/steps.ts, #480): the fake agy's whole log as steps, a log fed line by line (revisions: only what changed),
// the agy-report block taken out of the words and parsed, a tool's output (agy's time lines and exit line, its middle
// cut), notices (ANSI, a spinner's \r, at most 40), a log whose start is gone, a run that ended with steps active,
// subagents, and the fold summary.
// Run: bun run t tests/agy-steps.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createStepParser, foldSummary, MAX_NOTICES, MAX_OUTPUT, parseAgySteps, reportOf, toolOutput } from "../src/agy-steps.ts";
import { FAKE_AGY } from "./helpers/agy.ts";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-agy-steps-");
const ev = (o: unknown) => JSON.stringify(o);
const step = (u: Record<string, unknown>) => ev({ event: "step_update", step_update: u });
const C = "0b8d5a3e-1f2a-4c3b-9d8e-7f6a5b4c3d2e";

describe("the fake agy's log as steps", () => {
  test("a whole run: the task, the words, a command, the plan, the report (parsed, out of the words), the tokens", async () => {
    const cwd = join(tmp, "run");
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "r.md"), "All done.\n\n```agy-report\n{\"status\": \"done\", \"files\": [\"a.txt\"]}\n```\n");
    const p = Bun.spawn([FAKE_AGY, "--output-format", "stream-json", "--mode", "plan", "-p", "Report. [fake:cat r.md]"], { cwd, stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "", HOME: cwd } });
    const out = await new Response(p.stdout).text();
    expect(await p.exited).toBe(0);
    const { steps, meta } = parseAgySteps(out);
    expect(steps.map((s) => `${s.key}:${s.kind}:${s.state}`)).toEqual(["s0:user:DONE", "s1:text:DONE", "s2:tool:DONE", "s3:plan:DONE", "s5:text:DONE"]);
    expect(steps[0]!.opening).toBe(true);
    expect(steps[1]!.text).toBe("I will look at the files. ");
    expect(steps[2]).toMatchObject({ name: "run_command", detail: "ls", args: { CommandLine: "ls" }, output: "a.txt\n" });
    expect(steps[3]!.plan).toEqual([{ title: "Look", status: "done" }, { title: "Report", status: "in_progress" }]);
    expect(steps[4]).toMatchObject({ text: "All done.", hasReport: true });
    expect(meta).toMatchObject({ mode: "plan", model: "gemini-4-neon-high", agent: "default", cwd, steps: 4, report: { status: "done", files: ["a.txt"] } });
    expect(meta.conversationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(meta.result).toEqual({ status: "SUCCESS", seconds: 1.5, turns: 1, usage: { input: 1200, output: 300, thinking: 40, cacheRead: 5000, total: 1500 } });
    expect(foldSummary(steps)).toBe("2 model calls, 1 commands");
  });

  test("line by line: each change bumps the revision; since() gives only the steps changed after it", () => {
    const p = createStepParser({ cwd: "/w" });
    p.line(ev({ event: "init", conversation_id: C, init: { model: "m", agent: "a", permission_mode: "plan", cwd: "/w" } }));
    p.line(step({ step_index: 0, state: "DONE", step_type: "user_input" }));
    const r1 = p.rev;
    p.line(step({ step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "Hel" }));
    p.line(step({ step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "lo", usage: { input_tokens: 10, output_tokens: 2, thinking_tokens: 7 } }));
    const got = p.since(r1);
    expect(got.steps.map((s) => [s.key, s.text, s.thinking])).toEqual([["s1", "Hello", 7]]);
    expect(got.meta).toMatchObject({ conversationId: C, mode: "plan", usage: { input: 10, output: 2, thinking: 7, cacheRead: 0, total: 0 } });
    expect(p.since(p.rev).steps).toEqual([]);
    p.line(step({ step_index: 2, state: "DONE", step_type: "tool", tool_info: { name: "edit_file", parameters: { TargetFile: "/w/src/a.ts", Content: "x".repeat(3000) } } }));
    const edit = p.all()[2]!;
    expect([edit.detail, edit.path, (edit.args!.Content as string).length]).toEqual(["src/a.ts", "/w/src/a.ts", 2001]);
    // the run ends with a step still active: stopped
    p.ended();
    expect(p.all()[1]!.state).toBe("STOPPED");
  });

  test("a tool's output: agy's time lines and exit line go, the exit code kept, the middle of a long one cut", () => {
    expect(toolOutput("Created At: x\nCompleted At: y\nCommand exited with code 2.\n\nCommand output:\nboom\n")).toEqual({ said: "boom\n", exit: 2 });
    const p = createStepParser();
    p.line(step({ step_index: 0, state: "ERROR", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "make   all" }, output: "z".repeat(20_000), error: { message: "failed" } } }));
    const s = p.all()[0]!;
    expect([s.detail, s.state, s.error, s.outputCut, s.output!.length < MAX_OUTPUT + 100]).toEqual(["make all", "ERROR", "failed", 12_000, true]);
    expect(s.output).toContain("12,000 characters not shown");
  });

  test("notices: plain lines (ANSI and a spinner's \\r gone, CRLF), at most MAX_NOTICES; broken JSON skipped", () => {
    const p = createStepParser();
    p.line("\u001b[31mWarning: slow\u001b[0m\r");
    p.line("spinning\rLoaded 3 tools");
    p.line("{not json");
    p.line("   ");
    expect(p.all().map((s) => [s.kind, s.text])).toEqual([["notice", "Warning: slow"], ["notice", "Loaded 3 tools"]]);
    for (let i = 0; i < 100; i++) p.line(`line ${i}`);
    expect(p.all().length).toBe(MAX_NOTICES);
  });

  test("a log whose start is gone: no step is the run's own task; subagents; a report that does not read", () => {
    const p = createStepParser();
    p.lost();
    p.line(step({ step_index: 40, state: "DONE", step_type: "user_input" }));
    p.line(step({ step_index: 41, state: "ACTIVE", step_type: "subagent", subagent_info: { subagents: [{ type_name: "coder", role: "writer", initial_prompt: "p".repeat(2000) }] } }));
    p.line(ev({ event: "result", result: { status: "ERROR", error: "cut", response: "```agy-report\n{nope\n```" } }));
    const [u, sub] = p.all();
    expect(u!.opening).toBeUndefined();
    expect([sub!.kind, sub!.detail, sub!.agents![0]!.prompt!.length, sub!.state]).toEqual(["subagent", "coder · writer", 1201, "STOPPED"]);
    expect(p.since(0).meta.reportError).toMatch(/^The agy-report block is not valid JSON/);
    expect(reportOf("text\n~~~~agy-report\n{\"a\":1}\n~~~~\nafter")).toEqual({ report: { a: 1 } });
    expect(reportOf("no block here ```agy-report inline")).toEqual({});
  });
});
