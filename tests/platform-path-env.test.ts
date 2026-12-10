// The commands' PATH per OS (Stage 10.5b c2, D513; the wave 10.5 design, plan A §1.2 "PATH" and §3 "homebrew PATH"):
// src/platform/path-env.ts hostPath — (Stage 11.1q, D566) the server's PATH's absolute entries first, then Linux the PATH it always was,
// macOS what path_helper builds (/etc/paths, then /etc/paths.d/* by name; absolute entries, each once) with Homebrew's
// /opt/homebrew/{bin,sbin} in front when they exist. And (plan A §1.5, the files this stage's c2 touched) none of
// them names /proc, setpriv or setsid any more: the file helpers start without setpriv, the start says nothing of it.
// Run:
//   bun test tests/platform-path-env.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_PATH, hostToolEnv, toolEnv } from "../src/host-shell.ts";
import type { Os } from "../src/platform/index.ts";
import { hostPath, LINUX_PATH } from "../src/platform/path-env.ts";
import { ROOT } from "./helpers/env.ts";

const PATHS = "/usr/local/bin\n/usr/bin\n/bin\n/usr/sbin\n/sbin\n";

describe("hostPath", () => {
  test("Linux: the server's PATH's absolute entries first, then the PATH it always was", () => {
    expect(LINUX_PATH).toBe("/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
    expect(hostPath("linux", {})).toBe(LINUX_PATH);
    expect(hostPath("linux", { paths: PATHS, exists: () => true })).toBe(LINUX_PATH); // nothing of macOS' files
    // (Stage 11.1q, D566) nvm's node, ~/.local/bin: in front; an empty, "." or relative entry, one with a control
    // character, and a second copy go; the fixed list's folders keep the server's place
    const server = ":.:bin:/h/.nvm/versions/node/v24/bin:/usr/bin:/h/.nvm/versions/node/v24/bin:/h/x\ny:/h/t\tab:./rel:/h/.local/bin:";
    expect(hostPath("linux", { server })).toBe("/h/.nvm/versions/node/v24/bin:/usr/bin:/h/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin:/bin");
    expect(hostPath("linux", { server: "" })).toBe(LINUX_PATH);
    // another OS (a Windows server is none piayn runs on): ";" and drive letters name nothing absolute here. (Stage 11.5a)
    // Named, not undefined: undefined is the default, this computer's OS (macOS' list on a Mac)
    expect(hostPath("win32" as string as Os, { server: "C:\\nvm;C:\\Windows\\system32" })).toBe(LINUX_PATH);
    // what the server's commands get: this process' PATH the same way, read once
    const own = hostPath("linux", { server: process.env.PATH });
    if (process.platform === "linux") expect([HOST_PATH, toolEnv("/h").PATH, hostToolEnv("/h", {}).PATH]).toEqual([own, own, own]);
  });

  test("macOS: the server's PATH's absolute entries in front of what path_helper builds", () => {
    expect(hostPath("darwin", { server: "bin:/Users/u/.nvm/versions/node/v24/bin:/usr/bin", paths: PATHS, pathsD: [], exists: () => false }))
      .toBe("/Users/u/.nvm/versions/node/v24/bin:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin");
  });

  test("a project's command run by the real runner finds node in the server's PATH (a planted one, not nvm's)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "piayn-path-env-"));
    try {
      const bin = join(dir, "user bin"), proj = join(dir, "proj"), runDir = join(dir, "run");
      mkdirSync(bin, { recursive: true });
      mkdirSync(proj);
      writeFileSync(join(bin, "node"), "#!/bin/sh\necho planted\n", { mode: 0o755 });
      const src = join(ROOT, "src");
      writeFileSync(join(dir, "child.ts"), `
        import { mkdirSync } from "node:fs";
        import { join } from "node:path";
        import { buildFsHelper } from ${JSON.stringify(join(src, "fs-pool.ts"))};
        import { ProjectRunners, run } from ${JSON.stringify(join(src, "project-runner.ts"))};
        const runDir = ${JSON.stringify(runDir)};
        mkdirSync(join(runDir, "pgids"), { recursive: true });
        await buildFsHelper(join(runDir, "fs-helper.js"), true);
        const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs: join(runDir, "fs-helper.js"), hostHome: ${JSON.stringify(dir)} });
        const runner = runners.get({ id: "prpathenvaa", path: ${JSON.stringify(proj)} });
        const r = await run(runner, ["bash", "-c", 'command -v node; node'], { timeoutMs: 10000 });
        console.log(JSON.stringify(r.stdout));
        await runners.stop();
      `);
      const p = Bun.spawn([process.execPath, join(dir, "child.ts")], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `.:${bin}:/usr/bin:/bin` } });
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      expect({ code, err: code === 0 ? "" : err }).toEqual({ code: 0, err: "" });
      expect(JSON.parse(out.trim().split("\n").pop()!)).toBe(`${join(bin, "node")}\nplanted\n`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 30_000);

  test("macOS: Homebrew's folders first when they exist, then /etc/paths and /etc/paths.d (by name), absolute entries once", () => {
    const pathsD = [["40-tex", "/Library/TeX/texbin\n"], ["10-go", "/usr/local/go/bin\n\n  relative/bin \n/usr/bin\n"]] as const;
    const brew = hostPath("darwin", { paths: PATHS, pathsD, exists: (p) => p.startsWith("/opt/homebrew/") });
    expect(brew).toBe("/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/go/bin:/Library/TeX/texbin");
    // an Intel Mac: no /opt/homebrew (its brew is /usr/local/bin, already in /etc/paths)
    expect(hostPath("darwin", { paths: PATHS, pathsD: [], exists: () => false })).toBe("/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
    // only one of the two Homebrew folders
    expect(hostPath("darwin", { paths: PATHS, pathsD: [], exists: (p) => p === "/opt/homebrew/bin" }).split(":").slice(0, 2)).toEqual(["/opt/homebrew/bin", "/usr/local/bin"]);
    // /etc/paths that cannot be read (or holds nothing usable): the system folders
    expect(hostPath("darwin", { paths: undefined, pathsD: [], exists: () => false })).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
    expect(hostPath("darwin", { paths: "relative\n\n", pathsD: [], exists: () => false })).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
    // Homebrew already listed by /etc/paths.d: first, once
    expect(hostPath("darwin", { paths: PATHS, pathsD: [["homebrew", "/opt/homebrew/bin\n"]], exists: () => true }).split(":").filter((e) => e === "/opt/homebrew/bin")).toEqual(["/opt/homebrew/bin"]);
  });
});

describe("(plan A §1.5) the files of this stage name no /proc, setpriv or setsid", () => {
  const files = ["src/fs-pool.ts", "src/fs-helper.ts", "src/host-shell.ts", "src/project-runner.ts", "src/server.ts", "src/platform/path-env.ts"];
  for (const f of files) test(f, () => {
    const hits = readFileSync(join(ROOT, f), "utf8").split("\n").flatMap((l, i) => (/(?<!\w)\/proc(?![\w.])|setpriv|setsid/.test(l) ? [`${i + 1}: ${l.trim()}`] : []));
    expect(hits).toEqual([]);
  });
});
