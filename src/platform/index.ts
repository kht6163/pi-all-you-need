// The platform layer (Stage 10.5a, D510; the wave 10.5 design, plan A): the few things that differ between the OSes a
// piayn server runs on, Linux and macOS. The first stage's paths run the same code on both (no /proc, setpriv, setsid,
// bun:ffi): what is known of processes comes from POSIX ps (src/platform/proc.ts). This file stays Node built-ins
// only (no Bun API): the SSH helper's bundle (target node, run by node or bun on a host) carries it, the lifeline's too.
// The rest of the layer may use Bun's API (Stage 10.6t, D528; src/platform/proc.ts psRunAsync spawns through bun).
import { existsSync } from "node:fs";

/** An OS a piayn server runs on. */
export type Os = "linux" | "darwin";

/** This computer's OS among those a server runs on (undefined: another, such as Windows). */
export function hostOs(platform: string = process.platform): Os | undefined {
  return platform === "linux" || platform === "darwin" ? platform : undefined;
}

/**
 * (Stage 11.6e, D579) The UTF-8 locale an OS has, for the environments piayn makes (LANG): macOS has no C.UTF-8 (perl
 * warns on every run, initdb refuses), every macOS has en_US.UTF-8. `platform`: process.platform's or an SSH host's OS.
 */
export const utf8Locale = (platform: string = process.platform): string => (platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8");

/** Where ps is looked for, in order (both OSes have /bin/ps; some Linux images only /usr/bin/ps). */
export const PS_CANDIDATES = ["/bin/ps", "/usr/bin/ps"] as const;

/** The ps program (an absolute path: never looked up on PATH), undefined when there is none (a minimal image). */
export function psBin(exists: (f: string) => boolean = existsSync): string | undefined {
  return PS_CANDIDATES.find((f) => exists(f));
}
