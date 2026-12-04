// Entry hooks' builders (Stage 8.5b, D422; design 8.5 §3.2): the session menu, the project header menu and the launcher
// are lists of entries their features add at an order (App.on("sessionMenu" | "headMenu" | "launcher", fn, order) in a
// vanilla fragment, entry(...) in a React feature: the same registry, one order). collectEntries runs the hook's
// handlers with a builder and returns the entries as plain descriptions, in order: the host draws them (app.js
// web/features/menus' MenuHost and web/features/launcher since Stage 8.5g-h), never a handler. A menu entry's act is its key:
// one twice throws (two features taking one act would override each other).
export function install(root: any): void {
  const api = root.PiaynLib;
  /**
   * The entries of hook `name` for `arg` (the menu's session or project; the launcher has none). `emit(name, builder,
   * arg)` runs the handlers (App.emit). Menu: { act, icon, label? (an i18n key), text?, cls?, labelClass?, hidden?,
   * refocus (default true), run } and { sep: true }. Launcher: { kind, label, icon, detail?, keywords?, keys?, run }.
   */
  function collectEntries(emit: (name: string, ...a: any[]) => void, name: string, arg?: unknown): any[] {
    const out: any[] = [];
    if (name === "launcher") {
      emit(name, { add: (item: any) => { out.push(item); }, act: (label: string, icon: string, run: () => void, more: any = {}) => { out.push({ kind: "action", label, icon, run, ...more }); } });
      return out;
    }
    const acts = new Set<string>();
    const menu = {
      item(o: any) {
        if (acts.has(o.act)) throw new Error(`${name}: ${o.act} twice`);
        acts.add(o.act);
        out.push({ act: o.act, icon: o.icon, label: o.label, text: o.text, cls: o.cls, labelClass: o.labelClass, hidden: !!o.hidden, refocus: o.refocus !== false, run: o.run });
      },
      sep() { out.push({ sep: true }); },
    };
    emit(name, menu, arg);
    return out;
  }
  Object.assign(api, { collectEntries });
}
