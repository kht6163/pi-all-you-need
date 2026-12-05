// Antigravity's settings sheet and run card, their door in the first chunk (Stage 9.5l, D451; design
// .wt/notes/9.5/design-agy.md §6.2): the sheet's and the card's code, their store and stylesheet are one lazy chunk
// (./SettingsSheet.tsx with ./Card.tsx), fetched the first time one is needed (Settings > Extensions shows the switch's
// card: ./index.ts extCard 14; an antigravity call's tool card: toolCard 54; a state with a waiting card: state 204;
// window.__piayn.openAgySettings). `setGate.on`: the chunk is here, so the layers place draws the sheet; before that
// nothing of it is in the page.
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

type Set = typeof import("./SettingsSheet.tsx");
export const setGate = createStore<{ on: boolean }>(() => ({ on: false }));
let mod: Set | null = null;
/** The chunk when it is here (the overlay's close does nothing before). */
export const setMod = (): Set | null => mod;
/** The chunk (fetched once). */
let got: Promise<Set> | null = null;
export const loadSet = (): Promise<Set> => (got ??= chunk(withCss("antigravity", import("./SettingsSheet.tsx"))).then((m) => { mod = m; setGate.setState({ on: true }); return m; }));
/** Opens the settings sheet. */
export function openAgySettings(): void {
  void loadSet().then((m) => m.openSettings(), () => {});
}
