// Stage 11.2b (D566): a tool call a server restart (or a crash) cut off gets a note for the agent in its result (pi-durable's
// `interrupted` / `abandoned` results, src/restart-note.ts, piayn's afterTool in src/agent.ts); a person's Stop
// (`aborted`) does not — its "never rerun unless asked" stays.
import { describe, expect, test } from "bun:test";
import { RESTART_NOTE, withRestartNote } from "../src/restart-note.ts";

const result = (code: string, output: any[] = [{ type: "text", text: "partial\n" }]) => ({ output, isError: true, diagnostics: [{ severity: "error", code, message: `Tool bash was ${code}` }] });

describe("withRestartNote", () => {
  test("interrupted (a restart or a crash) and abandoned: the note after the output, once; the array kept (bash's keepOutput)", () => {
    for (const code of ["interrupted", "abandoned"]) {
      const r = result(code), out = r.output;
      const got: any = withRestartNote(r);
      expect(got.output).toBe(out);
      expect(got.output.map((o: any) => o.text)).toEqual(["partial\n", `${RESTART_NOTE}\n`]);
      expect((withRestartNote(result(code, [{ type: "text", text: "no newline" }])) as any).output[1].text).toBe(`\n${RESTART_NOTE}\n`);
      expect(withRestartNote(got).output.length).toBe(2);
    }
    const empty: any = withRestartNote(result("interrupted", []));
    expect(empty.output).toEqual([{ type: "text", text: `${RESTART_NOTE}\n` }]);
  });

  test("a person's Stop (aborted), the restart limit, a plain error, a success: unchanged", () => {
    for (const r of [result("aborted"), result("restart_limit"), result("tool_error"), { output: [{ type: "text", text: "ok" }] }, undefined, null]) {
      const before = JSON.stringify(r);
      expect(JSON.stringify(withRestartNote(r as any))).toBe(before);
    }
  });

  test("the note: not a person's stop; check first; rerun what is safe and go on (allowed here, against the prompt's rule); ask on what cannot be undone", () => {
    expect(RESTART_NOTE).toContain("piayn server restart");
    expect(RESTART_NOTE).toContain("not stopped by a person");
    expect(RESTART_NOTE).toContain("check what it already did");
    expect(RESTART_NOTE).toContain("this is a case where running an interrupted command again is allowed");
    expect(RESTART_NOTE).toMatch(/push.*deploy.*message.*database/);
    expect(RESTART_NOTE).toContain("ask the person");
  });
});
