// 4: the bash tool (uname, PATH with Homebrew on macOS, a non-ASCII name in ls), write, read and edit.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DARWIN, P, must, newSession, project, serve, toolOut, tools, type Step } from "./_lib.ts";

export default {
  n: 4, name: "bash-path-file-tools", limitMs: 90_000,
  async run() {
    await serve();
    const sid = (await newSession(await project())).id;
    const [b] = await tools(sid, 'STUB_BASH:uname -s; echo "PATH=$PATH"; ls');
    const out = toolOut(b);
    must(b.status !== "error", `bash: ${out.slice(0, 300)}`);
    must(out.includes(DARWIN ? "Darwin" : "Linux"), `uname: ${out.slice(0, 200)}`);
    must(out.normalize("NFC").includes("한글-ü.txt"), `ls without the non-ASCII name: ${out.slice(0, 300)}`);
    if (DARWIN && existsSync("/opt/homebrew/bin")) must(/PATH=([^\n]*:)?\/opt\/homebrew\/bin(:|\n|$)/.test(out), "PATH has no /opt/homebrew/bin");
    const f = join(P, "notes.txt");
    const [w] = await tools(sid, `STUB_TOOL:write ${JSON.stringify({ path: f, content: "one\ntwo\nthree\n" })}`);
    must(w.status !== "error" && existsSync(f), `write: ${toolOut(w).slice(0, 200)}`);
    const [rd, ed] = await tools(sid, `STUB_READ_EDIT:${f}`);
    must(rd?.status !== "error" && toolOut(rd).includes("two"), `read: ${toolOut(rd).slice(0, 200)}`);
    must(ed?.status !== "error" && readFileSync(f, "utf8").startsWith("one // edited\n"), `edit: ${toolOut(ed).slice(0, 200)}`);
    return out.split("\n").find((l) => l.startsWith("PATH="))?.slice(0, 160);
  },
} satisfies Step;
