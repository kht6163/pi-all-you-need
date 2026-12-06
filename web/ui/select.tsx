// (Stage 10.2b, D483; design system sheet s5 Settings "고르기") The settings panes' select: the menu part shown (the
// shared Listbox — a face over a strong hairline and a chevron, its options a .menu; keys and screen readers are that
// part's), the native <select> it wraps kept in the page hidden as the value's holder: its id, options (groups as
// captions), value, disabled and change event are what they were, so what reads or sets it (the pane's own onChange,
// a test's or the e2e's setValue and change) works as before. A pick sets the native value and fires a bubbling change
// (React's onChange and a native listener both get it); a change made on the native select from outside shows on the
// trigger; the native select focused (a pane's refocus) hands the focus to the trigger.
//   <PartSelect name={t("hook.kind")}><select id="swh-kind" className="input" value={v} onChange={…}>…</select></PartSelect>
import { cloneElement, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Listbox, type Option } from "./listbox.tsx";

type Read = { options: Option[]; value: string; disabled: boolean };

const optionOf = (o: Element): Option => ({ value: (o as HTMLOptionElement).value, label: o.textContent ?? "", icon: "" });

/** The native select's options (an optgroup a caption), value and disabled. */
function readSelect(sel: HTMLSelectElement): Read {
  const options: Option[] = [];
  for (const n of sel.children) {
    if (n.tagName === "OPTGROUP") {
      options.push({ caption: (n as HTMLOptGroupElement).label });
      for (const o of n.children) if (o.tagName === "OPTION") options.push(optionOf(o));
    } else if (n.tagName === "OPTION") options.push(optionOf(n));
  }
  return { options, value: sel.value, disabled: sel.disabled };
}
const same = (a: Read, b: Read) => a.value === b.value && a.disabled === b.disabled && a.options.length === b.options.length
  && a.options.every((o, i) => o.value === b.options[i]!.value && o.label === b.options[i]!.label && o.caption === b.options[i]!.caption);
// (the shared Listbox's trigger and rows without an icon: icon "")

export function PartSelect({ name, children, wide }: { name: string; children: ReactElement<any>; wide?: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const [st, setSt] = useState<Read>({ options: [], value: "", disabled: false });
  const sel = () => box.current?.querySelector("select") ?? null;
  const sync = () => { const s = sel(); if (s) { const r = readSelect(s); setSt((p) => (same(p, r) ? p : r)); } };
  useLayoutEffect(sync); // (each draw: the pane's value or options changed)
  useEffect(() => {
    const s = sel();
    if (!s) return;
    const toTrigger = () => box.current?.querySelector<HTMLElement>(".smc-select")?.focus();
    const mo = typeof MutationObserver === "function" ? new MutationObserver(sync) : null;
    mo?.observe(s, { childList: true, subtree: true, characterData: true, attributes: true });
    s.addEventListener("change", sync);
    s.addEventListener("focus", toTrigger);
    return () => { mo?.disconnect(); s.removeEventListener("change", sync); s.removeEventListener("focus", toTrigger); };
  }, []);
  const pick = (v: string) => {
    const s = sel();
    if (!s) return;
    s.value = v;
    s.dispatchEvent(new Event("change", { bubbles: true }));
    sync();
  };
  const key = String(children.props.id ?? name);
  return (
    <span ref={box} className="ui-select">
      <Listbox uiKey={key} name={name} options={st.options} value={st.value} onPick={pick} disabled={st.disabled} wide={wide} />
      {cloneElement(children, { "aria-hidden": "true", tabIndex: -1 })}
    </span>
  );
}
