// SSH outside its tab (Stage 3.9f; React since Stage 8.2f): the session header's host chip (its own <button
// id="ssh-chip" class="pill ssh-chip"> before #sched-chip: the open session's project's host and a dot in its state's
// tone; it opens the tab at that host's card) and Settings > Projects' line (its own <p id="ssh-proj-note"> before the
// project list: where remote projects come from, with a link to the tab). Each element is the island's container; its
// hidden, title and tone are set on it.
import { useEffect, useLayoutEffect } from "react";
import { pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import type { PickerPlaces } from "../picker/Body.tsx";
import { currentHost, ensure, hostById, openSshHost, S, sshUi, waiting } from "./model.ts";

export function Chip({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  useStore(sshUi, (s) => s.rev);
  const host = currentHost();
  const h = host ? hostById(host.id) : null;
  const st = h ? pageLib().sshStateLine(h, S.data!.enabled, waiting(h.id).length > 0) : null;
  const name = h ? h.name : host ? host.name : "";
  useEffect(() => { if (host && !S.data) void ensure(); });
  useLayoutEffect(() => {
    el.hidden = !host;
    if (!host) return;
    el.dataset.tone = st ? st.tone : "muted";
    el.title = st ? t("ssh.chip.title", { name, state: st.text }) : t("ssh.chip.titlePlain", { name });
    el.setAttribute("aria-label", el.title);
    el.onclick = () => { const x = currentHost(); if (x) openSshHost(x.id); };
  });
  return <><Icon name="remote" /><span className="ssh-chip-text">{host ? name : ""}</span><span className="ssh-dot" /></>;
}

/** (Stage 3.9f; a slot part of the picker since 8.5j) The folder picker's remote group: each host with its dot; a click browses its home there. */
export function PickerHosts({ args: [P] }: { args: [PickerPlaces] }) {
  const t = useT();
  useStore(sshUi, (s) => s.rev);
  useEffect(() => { if (!S.data) void ensure(); }); // (its load draws the group)
  if (!S.data) return null;
  const L = pageLib();
  return (
    <P.Group title={t("ssh.picker.group")}>
      {L.sshPickerHosts(S.data).map((h: { id: string; name: string; tone: string }) => (
        <P.Place key={h.id} label={h.name} path="~" icon="remote" host={{ id: h.id, name: h.name }} title={`${h.name} · ${L.sshStateLine(hostById(h.id), true, false).text}`}>
          <span className="ssh-dot" data-tone={h.tone} />
        </P.Place>
      ))}
    </P.Group>
  );
}

/** (a slot part of Settings > Projects since 8.5k) The line before the project list, while SSH is on. */
export function ProjNote() {
  const t = useT();
  useStore(sshUi, (s) => s.rev);
  useEffect(() => { if (!S.data) void ensure(); }, []);
  const on = !!(S.data && S.data.enabled);
  return (
    <p id="ssh-proj-note" className="field-hint ssh-proj-note" hidden={!on}>
      {on ? <><Icon name="remote" /><span>{t("ssh.projNote", { count: S.data!.hosts.length })}</span><button type="button" className="link-btn" onClick={() => openSshHost(null)}>{t("ssh.projNoteGo")}</button></> : null}
    </p>
  );
}
