// 5: a `!cmd`; Changes counts a new file's lines; an edit written through a linked path of a project (macOS: /tmp ->
// /private/tmp; elsewhere a symlink of ours) is in piOnly.
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DARWIN, P, TAG, W, addProject, get, must, newSession, post, project, serve, state, toolOut, tools, until, type Step } from "./_lib.ts";

export default {
  n: 5, name: "shell-changes-tmp", limitMs: 90_000,
  async run() {
    await serve();
    const sid = (await newSession(await project())).id;
    const notes = join(P, "notes.txt");
    if (!existsSync(notes)) writeFileSync(notes, "one // edited\ntwo\nthree\n"); // (step 4 writes it; this step stands alone)
    const r = await post(`/api/sessions/${sid}/shell`, { command: "echo shell-ran; uname -m" });
    must(r.status === 202, `!cmd: ${r.status} ${r.t.slice(0, 200)}`);
    const card = await until("the !cmd card", async () => ((await state(sid)).items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"), 15_000);
    must(card.status === "done" && String(card.output).includes("shell-ran"), `!cmd card: ${JSON.stringify(card).slice(0, 200)}`);
    const ch = await get(`/api/sessions/${sid}/changes`);
    must(ch.j.git === true, `changes git: ${ch.t.slice(0, 200)}`);
    const f = (ch.j.files ?? []).find((x: any) => x.path === "notes.txt");
    must(f && f.status === "??", `notes.txt not a new file: ${ch.t.slice(0, 300)}`);
    must(f.added === 3, `notes.txt added ${f.added} (want 3)`);
    const real = DARWIN ? `/tmp/piayn-mac-smoke-${TAG}` : join(W, "tmp-real");
    const linked = DARWIN ? real : join(W, "tmp-link");
    mkdirSync(real, { recursive: true });
    if (!DARWIN && !existsSync(linked)) symlinkSync(real, linked);
    try {
      const tp = await addProject(DARWIN ? `/private${real}` : real);
      const t = (await newSession(tp)).id;
      const [w] = await tools(t, `STUB_TOOL:write ${JSON.stringify({ path: join(linked, "d.txt"), content: "d\n" })}`);
      must(w.status !== "error", `write via the link: ${toolOut(w).slice(0, 200)}`);
      const c2 = await get(`/api/sessions/${t}/changes`);
      must((c2.j.piOnly ?? []).some((x: any) => x.path === "d.txt"), `piOnly without d.txt: ${c2.t.slice(0, 300)}`);
    } finally { if (DARWIN) rmSync(real, { recursive: true, force: true }); }
  },
} satisfies Step;
