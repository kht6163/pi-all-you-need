// 1: `piayn --version`, `init`, `serve` (bun:sqlite lock, the web build), GET / and /api/version.
import { BUN, H, PIAYN, get, must, run, serve, type Step } from "./_lib.ts";

export default {
  n: 1, name: "version-init-serve", limitMs: 120_000,
  async run() {
    const v = run([BUN, PIAYN, "--version"]);
    must(v.code === 0 && /^piayn \S+/.test(v.out), `--version: exit ${v.code} ${v.out.slice(0, 200)}`);
    const i = run([BUN, PIAYN, "init", "--home", H]);
    must(i.code === 0, `init: exit ${i.code} ${i.out.slice(-200)}`);
    const s = await serve();
    const root = await get("/");
    must(root.status === 200, `GET / ${root.status}`);
    const ver = await get("/api/version");
    must(ver.status === 200 && ver.j.version, `GET /api/version ${ver.status}`);
    return `${v.out.trim()} port ${s.port}`;
  },
} satisfies Step;
