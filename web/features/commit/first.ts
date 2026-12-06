// The commit's first-chunk mark (Stage 9.9e, D474): whether the commit sheet's chunk is wanted (the band's button asked
// for it once). The sheet's host (./index.ts, place "layers") draws the lazy sheet from then on and keeps it, so its
// frame (web/core/sheet.tsx) gives #app and the focus back when it closes.
let wanted = false;
const subs = new Set<() => void>();
export const sheetWanted = (): boolean => wanted;
export function wantSheet(): void {
  if (wanted) return;
  wanted = true;
  for (const f of [...subs]) f();
}
export const subscribeSheet = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f); }; };
