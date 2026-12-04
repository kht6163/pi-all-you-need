// A settings model list's radio rows (Stage 8.7h: Settings > Models and Settings > Projects; were app.js
// modelRadioRow, modelRadioKeys and modelTags): a row per model with its tags (needs sign-in, context, images,
// reasoning, code mode); arrows / Home / End move between the rows without choosing (a choice saves at once), Enter
// chooses, as do Space and a click. Server strings go in as text.
import type { KeyboardEvent } from "react";
import { pageLib } from "../core/globals.ts";
import { useT } from "../core/i18n.ts";

const L = () => pageLib();

export function Tags({ m, cls = "pv-tags" }: { m: any; cls?: string }) {
  const t = useT();
  return (
    <span className={cls}>
      {m.needsSignIn ? <span className="tag warn">{t("prov.needs_sign_in")}</span> : null}
      {m.contextWindow ? <span className="tag">{L().fmtContext(m.contextWindow)}</span> : null}
      {m.vision ? <span className="tag">{t("pv.tag.vision")}</span> : null}
      {m.reasoning ? <span className="tag">{t("pv.tag.reasoning")}</span> : null}
      {L().hasCodeTag(m) ? <span className="tag">{t("model.tag.codeMode")}</span> : null}
    </span>
  );
}

export function ModelRow({ name, value, label, sub, on, locked, m, pick }: { name: string; value: string; label: string; sub: string; on: boolean; locked: boolean; m?: any; pick: (v: string) => void }) {
  return (
    <label className={on ? (locked ? "pv-model selected locked" : "pv-model selected") : locked ? "pv-model locked" : "pv-model"}>
      <input type="radio" name={name} value={value} checked={on} disabled={locked} onChange={() => pick(value)} />
      <span className="pv-text"><span className="pv-name">{label}</span>{sub ? <span className="pv-id">{sub}</span> : null}</span>
      {m ? <Tags m={m} /> : null}
    </label>
  );
}

/** The keys of the radio rows named `name` in the list (onKeyDown of their container). */
export function modelKeys(name: string) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const input = e.target as HTMLInputElement;
    if (!input || input.name !== name || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (step || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const ins = [...e.currentTarget.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].filter((x) => !x.disabled);
      const i = ins.indexOf(input);
      const j = e.key === "Home" ? 0 : e.key === "End" ? ins.length - 1 : Math.max(0, Math.min(ins.length - 1, i + step!));
      if (ins[j]) { ins[j].focus(); ins[j].scrollIntoView?.({ block: "nearest" }); }
    } else if (e.key === "Enter") { e.preventDefault(); if (!input.checked) input.click(); }
  };
}

/** Arrows / Home / End between `[role=radio]` in the group: the focus only (a choice is a click, Space or Enter). */
export function radioKeys(e: KeyboardEvent<HTMLElement>) {
  const bs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => !b.disabled), i = bs.indexOf(document.activeElement as HTMLButtonElement);
  const k = ({ ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" } as Record<string, string>)[e.key];
  if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return null;
  e.preventDefault();
  const b = bs[L().stepIndex(bs.length, i, k)]!;
  b.focus();
  return b;
}
