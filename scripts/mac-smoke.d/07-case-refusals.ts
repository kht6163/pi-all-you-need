// 7 (macOS only: a case-insensitive disk): the home's folder spelled in upper case is still refused as a project;
// ".GIT/x" is never carried into a worktree.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DARWIN, H, P, TAG, must, newSession, post, project, serve, toolOut, tools, type Step } from "./_lib.ts";

export default {
  n: 7, name: "case-refusals", limitMs: 90_000,
  skip: () => (DARWIN ? undefined : "macOS only (a case-sensitive disk)"),
  async run() {
    await serve();
    const pid = await project();
    const r = await post("/api/projects", { path: join(H, "data").toUpperCase() });
    must(r.status === 400 && r.j.code === "project_in_piayn_home", `upper-case home folder: ${r.status} ${r.t.slice(0, 200)}`);
    mkdirSync(join(P, ".GIT"), { recursive: true });
    writeFileSync(join(P, ".GIT", `x-${TAG}`), "x\n");
    const { id, j } = await newSession(pid, { worktree: true });
    const [b] = await tools(id, `STUB_BASH:test -e .GIT/x-${TAG} && echo carried-dot-GIT || echo no-dot-GIT`);
    must(toolOut(b).includes("no-dot-GIT"), `.GIT/x carried: ${toolOut(b).slice(0, 200)} ${String(j.worktree?.path ?? "")}`);
  },
} satisfies Step;
