// Gates a test opens (Stage 5.4a): a stub run held until the test lets it go, instead of a clock (a "sleep <n>" of
// seconds, a slow PIAYN_STUB_TPS). One flag file per gate, <dir>/.gates/<name>; it stays once made, so a rerun of the
// held thing (a retry, a node run again, a restart's rerun) passes at once.
// - g.cmd: a shell command for STUB_BASH, a "!" command or a node's brief that waits for the flag (a look every 50 ms,
//   no output: no progress for the stall watch), then exits 0; after HOLD_CMD_S without it, exits 1 (a gate never
//   opened does not outlive its test for long). `dir`: the project's (until Stage 6.4 the one folder the sandbox saw).
// - g.hold: "STUB_HOLD:<flag>" (src/stub-models.ts stubHoldStream): a stub answer that streams HOLD_HEAD at once (a live
//   answer), waits for the flag or a Stop (then it ends as HOLD_HEAD), then ends HOLD_TEXT. Any folder (the server reads it).
// - g.open(): makes the flag; g.opened(): whether it is there.
// The "nothing comes" waits (a short fixed time) and the Stop of a STUB_LONG:3000 (code rules §2) stay as they are.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STUB_HOLD_HEAD, STUB_HOLD_TEXT } from "../../src/stub-models.ts";

/** How long a gate command waits at most (seconds) before it gives up. */
export const HOLD_CMD_S = 120;
/** What a held stub answer says while it waits (and once stopped), and once its gate opened (src/stub-models.ts). */
export const HOLD_HEAD = STUB_HOLD_HEAD, HOLD_TEXT = STUB_HOLD_TEXT;

export type Gate = { flag: string; cmd: string; hold: string; open: () => void; opened: () => boolean };

/** Gate `name` (letters, digits, - and _) under `dir`/.gates. */
export function gate(dir: string, name: string): Gate {
  if (!/^[\w-]{1,60}$/.test(name)) throw new Error(`bad gate name ${name}`);
  const flag = join(dir, ".gates", name);
  const tries = HOLD_CMD_S * 20;
  return {
    flag,
    cmd: `i=0; until [ -e '${flag}' ] || [ $i -ge ${tries} ]; do sleep 0.05; i=$((i+1)); done; [ -e '${flag}' ]`,
    hold: `STUB_HOLD:${flag}`,
    open: () => { mkdirSync(join(dir, ".gates"), { recursive: true }); writeFileSync(flag, ""); },
    opened: () => existsSync(flag),
  };
}
