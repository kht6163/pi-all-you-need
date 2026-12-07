// 6: a session in its own worktree gets the project's new files (carry).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { P, TAG, must, newSession, project, serve, toolOut, tools, type Step } from "./_lib.ts";

export default {
  n: 6, name: "worktree-carry", limitMs: 90_000,
  async run() {
    await serve();
    const pid = await project();
    writeFileSync(join(P, `carry-${TAG}.txt`), "carried\n");
    const { id, j } = await newSession(pid, { worktree: true });
    must(j.worktree?.branch, `no worktree: ${JSON.stringify(j).slice(0, 200)}`);
    const [b] = await tools(id, "STUB_BASH:pwd; git branch --show-current; ls -a");
    const out = toolOut(b);
    must(out.includes(".piayn/worktrees/"), `cwd: ${out.slice(0, 200)}`);
    must(out.includes(`carry-${TAG}.txt`), `new files not carried: ${out.slice(0, 300)}`);
    return String(j.worktree.branch);
  },
} satisfies Step;
