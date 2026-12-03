// The header pill (Stage 3.1b; React since Stage 8.2e): the open session's project's proposals that wait. Drawn into
// its own <button id="mem-chip" class="pill mem-chip"> (made by index.ts right after #sched-chip, so it stays one of
// the header's pills): the icon and the count; its hidden, title and label set on it. A click opens Settings > Memory
// on that project.
import { useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { currentProjectId, memUi, openMemory } from "./calls.ts";

export function Chip({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  const chip = useStore(memUi, (s) => s.chip);
  useLayoutEffect(() => {
    el.hidden = !chip;
    if (chip) { el.title = t("mem.chipTitle", { count: chip.pending }); el.setAttribute("aria-label", el.title); }
    el.onclick = () => openMemory(chip ? chip.projectId : currentProjectId());
  });
  return <><Icon name="lightbulb" /><span className="mem-chip-text">{chip ? t("mem.chip", { count: chip.pending }) : ""}</span></>;
}
