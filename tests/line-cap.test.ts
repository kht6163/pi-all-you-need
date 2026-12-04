// (Stage 8.9a, D437) A source file stays at most 600 lines. web/, bin/ and scripts/: every git-tracked .ts / .tsx, no
// exceptions. src/: a ratchet — the files that were longer when the cap came (wave 8.9) may not grow past their length
// then; a file that comes down to 600 or fewer leaves the list (this test says so), and every other file (a new one
// too) is at most 600. tests/ is not capped. Lines as `wc -l` counts them (newlines).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";

const LINE_CAP = 600;
/** src/'s files over the cap when it came (Stage 8.9a), each with its length then: its ceiling. */
const SRC_OVER: Record<string, number> = {
  "src/agent.ts": 3067,
  "src/design/scan.ts": 698,
  "src/endpoints.ts": 611,
  "src/features/design.ts": 630,
  "src/features/mcp.ts": 871,
  "src/git-host.ts": 638,
  "src/github.ts": 855,
  "src/limit-gate.ts": 1255,
  "src/limits.ts": 642,
  "src/mask.ts": 901,
  "src/mcp/config.ts": 1334,
  "src/mcp/http.ts": 922,
  "src/mcp/install.ts": 627,
  "src/mcp/manager.ts": 1207,
  "src/mcp/tools.ts": 828,
  "src/models.ts": 928,
  "src/pip.ts": 1173,
  "src/provider.ts": 719,
  "src/pr-watch.ts": 1279,
  "src/push.ts": 919,
  "src/registry.ts": 725,
  "src/schedules.ts": 613,
  "src/server.ts": 1740,
  "src/service.ts": 714,
  "src/spend.ts": 826,
  "src/ssh/helper-client.ts": 1172,
  "src/ssh/remote-mcp.ts": 1041,
  "src/ssh/remote.ts": 722,
  "src/ssh/transport.ts": 805,
  "src/subagents.ts": 872,
  "src/teams.ts": 746,
  "src/transcript.ts": 986,
  "src/web-build.ts": 777,
  "src/workflows.ts": 1159,
};

const tracked = (dir: string): string[] => {
  const r = Bun.spawnSync(["git", "ls-files", "-z", "--", dir], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().split("\0").filter((f) => /\.tsx?$/.test(f));
};
const lines = (f: string) => { const s = readFileSync(join(ROOT, f), "utf8"); let n = 0; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++; return n; };

describe("(Stage 8.9a, D437) at most 600 lines a source file", () => {
  test("web/, bin/, scripts/: every tracked .ts / .tsx at most 600 lines (no exceptions)", () => {
    const files = ["web", "bin", "scripts"].flatMap(tracked);
    expect(files.length).toBeGreaterThan(300);
    expect(files.filter((f) => lines(f) > LINE_CAP).map((f) => `${f}: ${lines(f)} lines`)).toEqual([]);
  });
  test("src/: a listed file no longer than its ceiling, a listed file at or under 600 leaves the list, any other file at most 600", () => {
    const files = tracked("src");
    expect(files.length).toBeGreaterThan(200);
    const bad: string[] = [];
    for (const f of files) {
      const n = lines(f), cap = SRC_OVER[f];
      if (cap === undefined) { if (n > LINE_CAP) bad.push(`${f}: ${n} lines (cap ${LINE_CAP}; split it)`); }
      else if (n > cap) bad.push(`${f}: ${n} lines, past its ceiling ${cap} (it may only shrink)`);
      else if (n <= LINE_CAP) bad.push(`${f}: ${n} lines — take it out of SRC_OVER in tests/line-cap.test.ts`);
    }
    for (const f of Object.keys(SRC_OVER)) if (!files.includes(f)) bad.push(`${f}: gone — take it out of SRC_OVER`);
    expect(bad).toEqual([]);
  });
});
