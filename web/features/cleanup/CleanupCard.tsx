// Settings > Projects' cleanup card (Stage 6.0l, D334; React since Stage 8.2j): drawn into the <section id="cu-card">
// the settingsTab hook put under the project list: its title, a hint and the button that opens the sheet.
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { openCleanup } from "./store.ts";

export function CleanupCard() {
  const t = useT();
  return (
    <>
      <h3 id="cu-card-title" className="card-title">{t("cleanup.cardTitle")}</h3>
      <p className="field-hint cu-card-hint">{t("cleanup.cardHint")}</p>
      <button id="cu-open" className="btn btn-outline cu-open" type="button" onClick={() => openCleanup()}><Icon name="archive" /><span>{t("cleanup.open")}</span></button>
    </>
  );
}
