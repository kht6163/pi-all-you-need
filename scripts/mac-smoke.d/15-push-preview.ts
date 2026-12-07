// 15 (stage-2-3.md §7, D520): push with the fake gh and a loopback git-http-backend as GitHub (tests/helpers/
// git-remote.ts; skip without git-http-backend): the switch on, a first target's preview, then the preview with the
// name typed — the server's host git fetches into its mirror ("ready"). While it runs, ps shows the host git's
// processes below the server: whether one ran under the `/bin/sh -c 'ulimit …'` prefix and which git file ran (macOS:
// never the /usr/bin/git xcrun shim — the Command Line Tools' or Xcode's git).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DARWIN, FIX, Skip, W, below, git, must, newSession, addProject, post, serve, switchOn, type Step } from "./_lib.ts";
import { gitHttpRemote, HTTP_BACKEND } from "../../tests/helpers/git-remote.ts";

export default {
  n: 15, name: "push-preview", limitMs: 120_000,
  async run() {
    if (!HTTP_BACKEND) throw new Skip("no git-http-backend in git's exec path");
    const remote = gitHttpRemote(join(W, "push-remote"));
    try {
      remote.repo("acme/api");
      const repo = join(W, "push-repo"), cfg = join(W, "gh-config");
      mkdirSync(repo, { recursive: true });
      mkdirSync(join(cfg, "fake"), { recursive: true });
      git(repo, "init", "-q", "-b", "main");
      writeFileSync(join(repo, "README"), "api\n");
      git(repo, "add", "README");
      git(repo, "commit", "-qm", "base");
      git(repo, "push", "-q", remote.path("acme/api"), "main");
      git(repo, "remote", "add", "origin", "https://github.com/acme/api.git");
      git(repo, "checkout", "-qb", "feat");
      writeFileSync(join(repo, "a.txt"), "one\n");
      git(repo, "add", "a.txt");
      git(repo, "commit", "-qm", "add a.txt");
      const s = await serve({ env: { PIAYN_GH: join(FIX, "fake-gh"), GH_CONFIG_DIR: cfg, PIAYN_PUSH_REMOTE: remote.base } });
      await switchOn("push");
      const sid = (await newSession(await addProject(repo))).id;
      // the host git's processes, as ps shows them below the server while the previews run
      const seen = new Set<string>();
      const watch = setInterval(() => { try { for (const p of below(s.pid)) if (/ulimit|\bgit\b/.test(p.args)) seen.add(p.args.slice(0, 300)); } catch {} }, 15);
      let pv: any;
      try {
        const t1 = await post(`/api/sessions/${sid}/push`, { action: "preview" });
        must(t1.status === 200 && t1.j.preview?.stage === "target" && t1.j.preview.token, `the first preview: ${t1.status} ${t1.t.slice(0, 300)}`);
        const r = await post(`/api/sessions/${sid}/push`, { action: "preview", token: t1.j.preview.token, retype: "acme/api" });
        must(r.status === 200 && r.j.preview?.stage === "ready", `the preview with the name typed: ${r.status} ${r.t.slice(0, 300)}`);
        pv = r.j.preview;
      } finally { clearInterval(watch); }
      const lines = [...seen];
      const ulimit = lines.some((a) => /\bulimit\b/.test(a));
      const gits = [...new Set(lines.map((a) => /(?:^|\s)(\/\S*\/git)(?:\s|$)/.exec(a)?.[1]).filter(Boolean))] as string[];
      if (DARWIN) must(!gits.includes("/usr/bin/git"), `the host git ran /usr/bin/git (the xcrun shim): ${gits.join(", ")}`);
      return `ready ${pv.branch} ahead ${pv.ahead}; sh ulimit seen: ${ulimit ? "yes" : "no"}; git: ${gits.join(", ") || "(not caught by ps)"}`;
    } finally { remote.stop(); }
  },
} satisfies Step;
