// The session header's host chip (Stage 3.9f; React since Stage 8.2f; its own lazy chunk since Stage 9.9a, D464 — the
// chip is hidden in the top bar, the overview's "where" row says the host): its own <button id="ssh-chip"
// class="pill ssh-chip"> before #sched-chip: the open session's project's host and a dot in its state's tone (data-tone);
// it opens the tab at that host's card. The element is the island's container; its hidden, title and tone are set on it.
import { useEffect, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { currentHost, ensure, hostById, openSshHost, S, sshUi, waiting } from "./model.ts";
import { sshStateLine } from "../../lib/ssh-first.ts";

export function Chip({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  useStore(sshUi, (s) => s.rev);
  const host = currentHost();
  const h = host ? hostById(host.id) : null;
  const st = h ? sshStateLine(h, S.data!.enabled, waiting(h.id).length > 0) : null;
  const name = h ? h.name : host ? host.name : "";
  // (Stage 10.6s, D527) a connected macOS host whose login keychain is locked (./keychain.ts keychainLine's "locked", not
  // imported: its own chunk otherwise): tone warn, the title says so (not a new state)
  // (Stage 10.6v, F1: a host pinned darwin — ./keychain.ts keychainHost)
  const locked = !!h && !!st && st.state === "ready" && !!h.platform && h.platform.os === "darwin" && h.osPin === "darwin" && h.keychain === "locked";
  useEffect(() => { if (host && !S.data) void ensure(); });
  useLayoutEffect(() => {
    el.hidden = !host;
    if (!host) return;
    el.dataset.tone = locked ? "warn" : st ? st.tone : "muted";
    el.title = st ? t("ssh.chip.title", { name, state: locked ? `${st.text} · ${t("ssh.kc.lockedShort")}` : st.text }) : t("ssh.chip.titlePlain", { name });
    el.setAttribute("aria-label", el.title);
    el.onclick = () => { const x = currentHost(); if (x) openSshHost(x.id); };
  });
  return <><Icon name="remote" /><span className="ssh-chip-text">{host ? name : ""}</span><span className="ssh-dot" /></>;
}
