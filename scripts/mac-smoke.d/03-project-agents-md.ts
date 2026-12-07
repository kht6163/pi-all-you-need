// 3: a git project with AGENTS.md and a non-ASCII file name; the stub model's context has AGENTS.md.
import { TAG, must, newSession, project, reply, serve, type Step } from "./_lib.ts";

export default {
  n: 3, name: "project-agents-md", limitMs: 90_000,
  async run() {
    await serve();
    const sid = (await newSession(await project())).id;
    const r = await reply(sid, "STUB_CONTEXT");
    must(r.includes(`MAC_SMOKE_CONTEXT_${TAG}`), `context: ${r.slice(0, 160)}`);
  },
} satisfies Step;
