// The key a refusal compares paths by (Stage 10.5c, D514; the wave 10.5 design, plan A §1.2, inventory G4): macOS'
// default APFS volume ignores case (and keeps names as typed, in either Unicode form), so `~/.PIAYN/data`, `.GIT/x` and
// `.Piayn/…` name piayn's own folders there while a string comparison lets them through. A refusal or a hiding rule
// compares pathKey(os, a) with pathKey(os, b): on macOS NFC and lower case (more is refused on a case-sensitive volume,
// never less), on Linux the path as it is. An allowing check (a path inside a folder it may use) keeps comparing the
// strings: a key there would let more through (fail closed). Another OS (Windows, an SSH host's helper) folds like macOS.
// Node built-ins only: the helpers bundle this file.
import { sep } from "node:path";
import { hostOs } from "./index.ts";

/** The OS whose file names are compared ("linux" keeps case; anything else folds). */
export type KeyOs = string | undefined;

/** Whether file names on `os` are compared without case (every OS but Linux). */
export const foldsCase = (os: KeyOs = hostOs()) => os !== "linux";

/** The comparison key of a path or a name on `os`: NFC and lower case where names fold, the string itself on Linux. */
export function pathKey(os: KeyOs, p: string): string {
  return foldsCase(os) ? p.normalize("NFC").toLowerCase() : p;
}
/** `a` and `b` name the same file on `os` (for a refusal). */
export const sameKey = (os: KeyOs, a: string, b: string) => pathKey(os, a) === pathKey(os, b);
/** `p` is `d` or inside it on `os` (both canonical; for a refusal — never for an allowing check). */
export function withinKey(os: KeyOs, p: string, d: string): boolean {
  const kp = pathKey(os, p), kd = pathKey(os, d);
  return kp === kd || kp.startsWith(kd.endsWith(sep) ? kd : kd + sep);
}
