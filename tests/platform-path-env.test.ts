// The commands' PATH per OS (Stage 10.5b c2, D513; the wave 10.5 design, plan A §1.2 "PATH" and §3 "homebrew PATH"):
// src/platform/path-env.ts hostPath — Linux the PATH it always was (host-shell.ts HOST_PATH, character for character),
// macOS what path_helper builds (/etc/paths, then /etc/paths.d/* by name; absolute entries, each once) with Homebrew's
// /opt/homebrew/{bin,sbin} in front when they exist. And (plan A §1.5, the files this stage's c2 touched) none of
// them names /proc, setpriv or setsid any more: the file helpers start without setpriv, the start says nothing of it.
// Run:
//   bun test tests/platform-path-env.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOST_PATH, hostToolEnv, toolEnv } from "../src/host-shell.ts";
import { hostPath, LINUX_PATH } from "../src/platform/path-env.ts";
import { ROOT } from "./helpers/env.ts";

const PATHS = "/usr/local/bin\n/usr/bin\n/bin\n/usr/sbin\n/sbin\n";

describe("hostPath", () => {
  test("Linux: the PATH it always was", () => {
    expect(LINUX_PATH).toBe("/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
    expect(hostPath("linux")).toBe(LINUX_PATH);
    expect(hostPath("linux", { paths: PATHS, exists: () => true })).toBe(LINUX_PATH); // nothing of macOS' files
    if (process.platform === "linux") expect([HOST_PATH, toolEnv("/h").PATH, hostToolEnv("/h", {}).PATH]).toEqual([LINUX_PATH, LINUX_PATH, LINUX_PATH]);
  });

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
