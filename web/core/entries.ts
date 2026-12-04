// Entry slots (Stage 8.5b, D422; design 8.5 §3.2): the session menu, the project header menu and the launcher are lists
// of entries features add at an order. A React feature adds one with entry(name, order, fn) next to its own code; a
// host collects them when it opens (collect / useEntries) and draws the descriptions. Bridge period (8.5b-8.7): the
// list is the vanilla hub's hookRegistry, so a fragment's App.on("sessionMenu", fn, 40) and a feature's
// entry("sessionMenu", 56, fn) are one list with one numbering, and the visible order is the same whichever host draws
// it (web/features/menus' MenuHost and web/features/launcher since Stage 8.5g-h). In 8.8 the list moves here (lib hookRegistry
// owned by this module); entry / collect stay.
//   fn(b, arg): b.item({ act, icon, label | text, cls?, labelClass?, hidden?, refocus?, run }) / b.sep() for a menu,
//   b.add(item) / b.act(label, icon, run, more?) for the launcher. An act twice in one menu throws.
import { useMemo } from "react";
import { hook } from "./bridge.ts";
import { page } from "./page-ref.ts";
import { useLocale } from "./i18n.ts";
import { collectEntries } from "../lib/entries.ts";

export type EntryHook = "sessionMenu" | "headMenu" | "launcher";

/** A menu entry as collected: label is an i18n key (drawn with t at render), text a fixed text. */
export type MenuItem = { act: string; icon: string; label?: string; text?: string; cls?: string; labelClass?: string; hidden: boolean; refocus: boolean; run: (arg: any, row?: Element) => void };
export type MenuEntry = MenuItem | { sep: true };
/** A launcher entry (lib rankLauncher ranks them). */
export type LaunchEntry = { kind: "session" | "project" | "action"; label: string; icon: string; detail?: string; keywords?: string; keys?: string; run: () => void };

export type MenuBuilder = { item(o: { act: string; icon: string; label?: string; text?: string; cls?: string; labelClass?: string; hidden?: boolean; refocus?: boolean; run: (arg: any, row?: Element) => void }): void; sep(): void };
export type LaunchBuilder = { add(item: LaunchEntry): void; act(label: string, icon: string, run: () => void, more?: Partial<LaunchEntry>): void };

/** Adds `fn` to entry hook `name` at `order` (the vanilla hub's list while it lives: the same numbering as App.on). */
export function entry(name: EntryHook, order: number, fn: (b: any, arg?: any) => unknown): void {
  hook(name, order, fn);
}

/** The entries of `name` for `arg` (the session, the project; none for the launcher), in order: asked when a host opens. */
export function collect(name: "launcher"): LaunchEntry[];
export function collect(name: "sessionMenu" | "headMenu", arg: unknown): MenuEntry[];
export function collect(name: EntryHook, arg?: unknown): (MenuEntry | LaunchEntry)[] {
  const emit = (page.has("emit") ? page.emit : undefined);
  const take = collectEntries as ((e: typeof emit, n: string, a?: unknown) => any[]) | undefined;
  if (!emit || !take) throw new Error(`no vanilla hub for entries ${name}`);
  return take(emit, name, arg);
}

/**
 * The entries while a host is open: collected when it opens (and again for another `arg`), and on a language switch
 * while it shows (a `text` is the handler's words then; a `label` key is drawn with t by the host). [] while closed.
 */
export function useEntries(name: EntryHook, arg: unknown, open: boolean): (MenuEntry | LaunchEntry)[] {
  const loc = useLocale();
  return useMemo(() => (open ? collect(name as "sessionMenu", arg) : []), [name, arg, open, loc]);
}
