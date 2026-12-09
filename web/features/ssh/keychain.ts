// (Stage 10.6s, D527; the keychain design §3.2) A macOS host's login keychain on its connection, as its card and the
// session's host chip say it: locked (the commands that read it — gh, git's credential helper — may fail; [Unlock
// keychain]), unlocked (for this connection; when it locks again) or not known ([Check again]). Only for a connected
// darwin host the server sent a state for. Apart from web/lib/ssh-first.ts sshStateLine (the first screen's: the
// picker's dots) so its words and code stay in the tab's and the chip's lazy chunks.
// (Stage 10.6v, D529; review SR7 F1, F2) Only a host pinned darwin (osPin: the first OS seen) has it; one pinned another
// OS that says macOS now gets a note instead (osChangedText: confirm it in [Edit]). Locked and the account not trusted
// yet: a note that nothing asks by itself (the dialog asks for the trust once). Unlocked: the whole connection's — every
// project, session and MCP server on the host reads it — since when, when it was last looked at, when it locks again,
// and [Lock again].
// (Stage 10.7c, review SR7 O4) The server looks again only on a person's request to that host (not when this card is read),
// so past its auto-lock time since the last look the card does not say unlocked: "unlocked at the last look ({checked})",
// it may be locked now, and [Check again] (stale).
// (Stage 10.7h; SF9's O2 measure on a Mac, the user's "only the words, as they are") the unlock is the connection's
// security session: what was started on it still reads the keychain after the connection ended, and [Lock again] reaches
// that only while the connection is live. Notes under the line: unlocked, [Lock again] before the connection ends
// (lockNote); any state of a later connection whose server view says an earlier one was unlocked (keychainEarlier).
import { t } from "../../core/i18n.ts";
import { fmtClock } from "../../lib/core-sessions.ts";
import type { Host } from "./model.ts";

export type KeychainLine = {
  state: "locked" | "unlocked" | "unknown" | "stale"; tone: string; text: string; detail: string;
  /** (Stage 10.7h) the sentences under the detail, one paragraph each */
  notes: string[];
  action: "unlockKeychain" | "checkKeychain" | "lockKeychain" | null;
};

/** (Stage 10.6v) A host whose keychain piayn uses: pinned darwin (the first OS seen) and saying darwin. */
export const keychainHost = (h: Host): boolean => !!h.platform && h.platform.os === "darwin" && h.osPin === "darwin";
/** An OS's name (the card's ssh.os.<os>). */
export const osName = (os: string): string => t(`ssh.os.${os}`);
/** (Stage 10.6v, F1) A host first seen as one OS that says another now: the card's note ("" when not). */
export function osChangedText(h: Host): string {
  if (!h.platform || !h.osPin || h.osPin === h.platform.os) return "";
  return t("ssh.kc.osChanged", { first: osName(h.osPin), now: osName(h.platform.os) });
}

/** A card's keychain line, or null (not a connected keychain host, or no state yet). `at` is now (ms, tests). */
export function keychainLine(h: Host, at = Date.now()): KeychainLine | null {
  if (h.state !== "ready" || !keychainHost(h) || !h.keychain) return null;
  const earlier = h.keychainEarlier ? [t("ssh.kc.earlier", { time: fmtClock(h.keychainEarlier) })] : [];
  if (h.keychain === "locked") return { state: "locked", tone: "warn", text: t("ssh.kc.locked"), detail: h.keychainTrustedAt ? "" : t("ssh.kc.untrusted"), notes: earlier, action: "unlockKeychain" };
  if (h.keychain === "unknown") return { state: "unknown", tone: "muted", text: t("ssh.kc.unknown"), detail: "", notes: earlier, action: "checkKeychain" };
  if (h.keychainTimeout && h.keychainChecked && at - h.keychainChecked > h.keychainTimeout * 1000) {
    return { state: "stale", tone: "muted", text: t("ssh.kc.stale", { checked: fmtClock(h.keychainChecked) }), detail: t("ssh.kc.staleDetail", { min: Math.max(1, Math.round(h.keychainTimeout / 60)) }), notes: earlier, action: "checkKeychain" };
  }
  const when = [h.keychainTimeout ? t("ssh.kc.relockIdle", { min: Math.max(1, Math.round(h.keychainTimeout / 60)) }) : "", h.keychainSleep ? t("ssh.kc.relockSleep") : ""].filter(Boolean);
  const detail = [
    h.keychainSince && h.keychainChecked ? t("ssh.kc.since", { time: fmtClock(h.keychainSince), checked: fmtClock(h.keychainChecked) }) : "",
    when.length ? t("ssh.kc.relockWhen", { when: when.join(" · ") }) : "",
  ].filter(Boolean).join(" · ");
  return { state: "unlocked", tone: "ok", text: t("ssh.kc.unlocked"), detail, notes: [t("ssh.kc.lockNote"), ...earlier], action: "lockKeychain" };
}
