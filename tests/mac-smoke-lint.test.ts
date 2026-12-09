// (Stage 10.5d, D517) scripts/mac-smoke.sh runs under macOS's /bin/bash 3.2 and BSD tools (plan-A §5.1): this file
// refuses the bash 4+ syntax and the GNU-only commands it must not use (a line-based check of the script without its
// comment lines; every rule is shown to catch its own sample), checks its syntax with this computer's bash, and runs its
// bun version gate with a fake old bun. (Stage 10.5d c3) The steps are scripts/mac-smoke.d/NN-<name>.ts: each exports
// its own number and name, the numbers run 1..N without a gap, and no step's code reads /proc, spawns setsid, setpriv or
// a `timeout` command, names the real launchd label local.piayn, the account's ~/.ssh, or the production address; the
// system ssh only in the SSH step and launchctl only in the launchd step (both macOS-only there).
//   bun test tests/mac-smoke-lint.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";

const SCRIPT = join(ROOT, "scripts", "mac-smoke.sh");

/** What bash 3.2 (macOS /bin/bash) or macOS's BSD userland lacks: [rule, pattern, a sample it must catch]. */
const RULES: [string, RegExp, string][] = [
  ["associative array (bash 4)", /\b(declare|local|typeset)\s+-[a-zA-Z]*A/, "declare -A m"],
  ["nameref (bash 4.3)", /\b(declare|local|typeset)\s+-[a-zA-Z]*n\b/, "local -n ref=x"],
  ["case modification ${x,,} ${x^^} (bash 4)", /\$\{[#!]?[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?(,,?|\^\^?)[^}]*\}/, 'y=${x,,}'],
  ["${x@Q} transformations (bash 4.4)", /\$\{[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?@[QEPAaKkUuL]\}/, 'echo ${x@Q}'],
  ["negative array index (bash 4.3)", /\$\{[A-Za-z_][A-Za-z0-9_]*\[-\d+\]\}/, 'echo ${a[-1]}'],
  ["mapfile / readarray (bash 4)", /(^|[;&|(\s])(mapfile|readarray)\b/, "mapfile -t lines < f"],
  ["&>> (bash 4)", /&>>/, "cmd &>> log"],
  ["|& (bash 4)", /\|&/, "cmd |& tee log"],
  ["coproc (bash 4)", /(^|[;&|(\s])coproc\b/, "coproc cat"],
  ["wait -n (bash 4.3)", /\bwait\s+-n\b/, "wait -n"],
  ["[[ -v ]] (bash 4.2)", /\[\[\s+-v\b/, "[[ -v X ]]"],
  [";;& or ;& case fall-through (bash 4)", /;;&|[^;];&(\s|$)/, "a) x ;& b) y ;;"],
  ["shopt globstar / lastpipe (bash 4)", /\bshopt\s+-s\s+(globstar|lastpipe|autocd|direxpand|checkjobs)\b/, "shopt -s globstar"],
  ["$EPOCHSECONDS / $EPOCHREALTIME / $BASHPID (bash 4+)", /\$\{?(EPOCHSECONDS|EPOCHREALTIME|BASHPID)\b/, "t=$EPOCHSECONDS"],
  ["{a..b..step} / zero-padded brace ranges (bash 4)", /\{-?\d+\.\.-?\d+\.\.-?\d+\}|\{0\d+\.\.\d+\}/, "for i in {1..9..2}; do :; done"],
  ["read -i (bash 4)", /\bread\s+(-[a-zA-Z]+\s+)*-[a-zA-Z]*i\b/, "read -e -i def x"],
  // macOS has no such command, or BSD's takes other options
  ["timeout (no such command on macOS)", /(^|[;&|(`\s])timeout\s/, "timeout 5 sleep 9"],
  ["setsid / setpriv (util-linux)", /(^|[;&|(`\s])(setsid|setpriv)\s/, "setsid -w cmd"],
  ["GNU stat -c", /\bstat\s+(-[a-zA-Z]+\s+)*-c\b/, "stat -c %s f"],
  ["GNU readlink -f / realpath -m", /\breadlink\s+-[a-zA-Z]*f|\brealpath\s+-[a-zA-Z]*[me]/, "readlink -f x"],
  ["sed -i (BSD needs a suffix argument)", /\bsed\s+(-[a-zA-Z]+\s+)*-[a-zA-Z]*i\b/, "sed -i s/a/b/ f"],
  ["grep -P (no PCRE in BSD grep)", /\bgrep\s+(-[a-zA-Z]+\s+)*-[a-zA-Z]*P/, "grep -P '\\d' f"],
  ["date %N (BSD date has no nanoseconds)", /\bdate\b[^\n]*%N/, "date +%s%N"],
  ["/proc", /\/proc\//, "cat /proc/self/stat"],
  ["ps --long-options (procps only)", /\bps\s+[^\n|;]*--[a-z]/, "ps --no-headers -e"],
  ["xargs -r (GNU)", /\bxargs\s+(-[a-zA-Z]+\s+)*-[a-zA-Z]*r\b/, "xargs -r kill"],
  ["find -printf (GNU)", /\bfind\b[^\n]*-printf\b/, "find . -printf '%p'"],
];

/** The script's lines without the comment lines (a "#" first) and the shebang: [line number, text]. */
const codeLines = (text: string): [number, string][] =>
  text.split("\n").map((l, i) => [i + 1, l] as [number, string]).filter(([, l]) => !/^\s*#/.test(l));

function offences(text: string): string[] {
  const out: string[] = [];
  for (const [n, l] of codeLines(text)) for (const [rule, re] of RULES) if (re.test(l)) out.push(`line ${n}: ${rule}: ${l.trim()}`);
  return out;
}

const STEPS = join(ROOT, "scripts", "mac-smoke.d");
const stepFiles = () => readdirSync(STEPS).filter((f) => f.endsWith(".ts")).sort();
/** A TS file's lines without its whole-line comments: [line number, text]. */
const tsCode = (text: string): [number, string][] => text.split("\n").map((l, i) => [i + 1, l] as [number, string]).filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l));
/** What no smoke step's code does: [rule, pattern, a sample it must catch]. */
const TS_RULES: [string, RegExp, string][] = [
  ["/proc (Linux only)", /\/proc\//, 'readFileSync("/proc/self/stat")'],
  ["setsid / setpriv (util-linux)", /["'`/](setsid|setpriv)["'`\s]/, 'spawn("setsid", ["x"])'],
  ["a timeout command (none on macOS)", /\[\s*["']timeout["']|spawn(Sync)?\(\s*["']timeout["']/, 'run(["timeout", "5", "x"])'],
  ["GNU stat -c", /\bstat\s+-c\b/, 'run(["sh", "-c", "stat -c %s f"])'],
  ["the real launchd label", /local\.piayn(?!-test-)/, 'const label = "local.piayn";'],
  ["the account's ~/.ssh", /~\/\.ssh|["'`]\.ssh["'`/]/, 'join(home, ".ssh", "config")'],
  // (written in parts: tests/helpers.test.ts refuses the production address and port in any test file)
  ["the production address or port", new RegExp(`${["100", "90", "71", "62"].join("\\.")}|\\b${"87"}${"88"}\\b`), `fetch("http://127.0.0.1:${"87"}${"88"}/")`],
];
const tsOffences = (text: string) => tsCode(text).flatMap(([n, l]) => TS_RULES.filter(([, re]) => re.test(l)).map(([rule]) => `line ${n}: ${rule}: ${l.trim()}`));

describe("scripts/mac-smoke.d: one file per step, nothing a step must not run", () => {
  test("every rule catches its own sample; a check's label and a quoted timeout inside a shell line pass", () => {
    for (const [rule, , sample] of TS_RULES) expect({ rule, hit: tsOffences(sample).some((o) => o.includes(rule)) }).toEqual({ rule, hit: true });
    expect(tsOffences([
      'const label = `local.piayn-test-${TAG}`;',
      'const cmd = `if command -v timeout >/dev/null; then timeout 600 sleep 6012 & fi`;',
      "// /proc and setsid in a comment line",
    ].join("\n"))).toEqual([]);
  });

  test("the steps are NN-<name>.ts exporting their own n and name, numbered 1..N without a gap; the shared code is _lib.ts", () => {
    const files = stepFiles();
    expect(files.filter((f) => !/^\d\d-[a-z0-9-]+\.ts$/.test(f))).toEqual(["_lib.ts"]);
    const steps = files.filter((f) => f !== "_lib.ts");
    expect(steps.map((f) => Number(f.slice(0, 2)))).toEqual(steps.map((_, i) => i + 1));
    for (const f of steps) {
      const t = readFileSync(join(STEPS, f), "utf8");
      expect([f, new RegExp(`\\bn: ${Number(f.slice(0, 2))}, name: "${f.slice(3, -3)}"`).test(t), t.includes("satisfies Step")]).toEqual([f, true, true]);
    }
    expect(steps.length).toBeGreaterThanOrEqual(20);
  });

  test("no step's code (nor the runner's) reads /proc, runs setsid / setpriv / timeout, names local.piayn, ~/.ssh or the production address", () => {
    const all = [["mac-smoke.ts", readFileSync(join(ROOT, "scripts", "mac-smoke.ts"), "utf8")], ...stepFiles().map((f) => [f, readFileSync(join(STEPS, f), "utf8")])];
    expect(all.flatMap(([f, t]) => tsOffences(t!).map((o) => `${f} ${o}`))).toEqual([]);
  });

  test("the system ssh only in the SSH step, launchctl only in the launchd step, each behind macOS", () => {
    const uses = (re: RegExp) => stepFiles().filter((f) => tsCode(readFileSync(join(STEPS, f), "utf8")).some(([, l]) => re.test(l)));
    expect(uses(/\/usr\/bin\/ssh\b/)).toEqual(["14-ssh-pin-socket.ts"]);
    expect(uses(/launchctl["'`]/)).toEqual(["19-launchd-service.ts"]);
    const ssh = readFileSync(join(STEPS, "14-ssh-pin-socket.ts"), "utf8");
    expect(ssh.slice(ssh.indexOf("if (DARWIN) {")).includes('"/usr/bin/ssh"')).toBe(true);
    expect(ssh.slice(0, ssh.indexOf("if (DARWIN) {")).split("\n").filter((l) => !/^\s*\/\//.test(l)).some((l) => l.includes("/usr/bin/ssh"))).toBe(false);
    // macOS only, and only with launchd's gui/<uid> domain (a login on the screen; Stage 10.5ab): skipped, never a FAIL, without
    expect(readFileSync(join(STEPS, "19-launchd-service.ts"), "utf8")).toMatch(/skip: \(\) => \(DARWIN \? \(guiDomain\(\) \? undefined : `no GUI login[^`]*`\) : "macOS only \(launchd\)"\)/);
  });
});

describe("scripts/mac-smoke.sh stays bash 3.2 and BSD-tool clean", () => {
  test("every rule catches its own sample, and none fires on plain bash 3.2 lines", () => {
    for (const [rule, , sample] of RULES) expect({ rule, hit: offences(sample).some((o) => o.includes(rule)) }).toEqual({ rule, hit: true });
    const plain = [
      'case "$1" in --work) W="$2"; shift 2 ;; *) exit 2 ;; esac',
      'for p in $(ps -A -o pid=,ppid=,args= | awk \'{ print $1 }\'); do kill -9 "$p" 2>/dev/null; done',
      'BMAJ=$(printf \'%s\' "$BV" | cut -d. -f1)',
      'if [ "$BMAJ" -lt 1 ] || { [ "$BMAJ" -eq 1 ] && [ "$BMIN" -lt 4 ]; }; then exit 2; fi',
      'LEFT=$((LEFT + 1)); x=${y:-z}; n=${#W}',
      '# timeout 5 sleep 9 (a comment line is not code)',
    ].join("\n");
    expect(offences(plain)).toEqual([]);
  });

  // (Stage 10.9s, D550) scripts/package-smoke.sh runs on CI's macOS runner and in release.yml: the same rules
  test("the script (and scripts/package-smoke.sh) has none of them", () => {
    expect(offences(readFileSync(SCRIPT, "utf8"))).toEqual([]);
    expect(offences(readFileSync(join(ROOT, "scripts", "package-smoke.sh"), "utf8"))).toEqual([]);
  });

  test("bash -n accepts it (and scripts/package-smoke.sh)", () => {
    for (const f of [SCRIPT, join(ROOT, "scripts", "package-smoke.sh")]) {
      const r = Bun.spawnSync(["/bin/bash", "-n", f], { stderr: "pipe" });
      expect([f, r.exitCode, r.stderr.toString()]).toEqual([f, 0, ""]);
    }
  });

  test("an older bun than 1.4 is refused (exit 2) before any folder is made", () => {
    const d = mkdtempSync(join(tmpdir(), "mac-smoke-lint-"));
    try {
      const bin = join(d, "bin");
      Bun.spawnSync(["mkdir", bin]);
      writeFileSync(join(bin, "bun"), "#!/bin/sh\necho 1.3.14\n");
      chmodSync(join(bin, "bun"), 0o755);
      const r = Bun.spawnSync(["/bin/bash", SCRIPT, "--work", join(d, "work")], { env: { PATH: `${bin}:/usr/bin:/bin` }, stdout: "pipe", stderr: "pipe" });
      expect(r.exitCode).toBe(2);
      expect(r.stderr.toString()).toContain("bun 1.4 or newer needed (this is bun 1.3.14)");
      expect(Bun.spawnSync(["test", "-e", join(d, "work")]).exitCode).toBe(1);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  test("a --work folder it did not make is never emptied", () => {
    const d = mkdtempSync(join(tmpdir(), "mac-smoke-lint-"));
    try {
      writeFileSync(join(d, "keep.txt"), "mine\n");
      const r = Bun.spawnSync(["/bin/bash", SCRIPT, "--work", d], { env: { PATH: `${join(process.execPath, "..")}:/usr/bin:/bin` }, stdout: "pipe", stderr: "pipe" });
      expect(r.exitCode).toBe(2);
      expect(r.stderr.toString()).toContain("is not empty and not a smoke work folder");
      expect(readFileSync(join(d, "keep.txt"), "utf8")).toBe("mine\n");
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
