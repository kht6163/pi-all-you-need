// (Stage 10.6s, D527; the keychain design §3.2) A macOS host's login keychain on its connection, as its card and the
// session's host chip say it: locked (the commands that read it — gh, git's credential helper — may fail; [Unlock
// keychain]), unlocked (for this connection; when it locks again) or not known ([Check again]). Only for a connected
// darwin host the server sent a state for. Apart from web/lib/ssh-first.ts sshStateLine (the first screen's: the
// picker's dots) so its words and code stay in the tab's and the chip's lazy chunks.
import { t } from "../../core/i18n.ts";
import type { Host } from "./model.ts";

export type KeychainLine = { state: "locked" | "unlocked" | "unknown"; tone: string; text: string; action: "unlockKeychain" | "checkKeychain" | null };

/** A card's keychain line, or null (not a connected macOS host, or no state yet). */
export function keychainLine(h: Host): KeychainLine | null {
  if (h.state !== "ready" || !h.platform || h.platform.os !== "darwin" || !h.keychain) return null;
  if (h.keychain === "locked") return { state: "locked", tone: "warn", text: t("ssh.kc.locked"), action: "unlockKeychain" };
  if (h.keychain === "unknown") return { state: "unknown", tone: "muted", text: t("ssh.kc.unknown"), action: "checkKeychain" };
  const when = [h.keychainTimeout ? t("ssh.kc.relockIdle", { min: Math.max(1, Math.round(h.keychainTimeout / 60)) }) : "", h.keychainSleep ? t("ssh.kc.relockSleep") : ""].filter(Boolean);
  return { state: "unlocked", tone: "ok", text: when.length ? t("ssh.kc.unlockedRelock", { when: when.join(" · ") }) : t("ssh.kc.unlocked"), action: null };
}
