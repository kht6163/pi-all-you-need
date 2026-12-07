// (Stage 10.5d, D517) scripts/mac-smoke.sh runs under macOS's /bin/bash 3.2 and BSD tools (plan-A §5.1): this file
// refuses the bash 4+ syntax and the GNU-only commands it must not use (a line-based check of the script without its
// comment lines; every rule is shown to catch its own sample), checks its syntax with this computer's bash, and runs its
// bun version gate with a fake old bun.
//   bun test tests/mac-smoke-lint.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

  test("the script has none of them", () => {
    expect(offences(readFileSync(SCRIPT, "utf8"))).toEqual([]);
  });

  test("bash -n accepts it", () => {
    const r = Bun.spawnSync(["/bin/bash", "-n", SCRIPT], { stderr: "pipe" });
    expect([r.exitCode, r.stderr.toString()]).toEqual([0, ""]);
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
