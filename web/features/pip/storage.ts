// PiP's keys in this browser (Stage 3.3i; React since Stage 8.3a): localStorage ("local": the draft, the geometry, its
// id, the answer seen, the quotes, request ids) and sessionStorage ("session": open across a reload, a tab's old
// quote). Every access guarded: a browser that refuses storage keeps working without it.
export type Kind = "local" | "session";

export const pipStorage = (kind: Kind): Storage | null => {
  try { return kind === "session" ? sessionStorage : localStorage; } catch { return null; }
};
export const pipGet = (kind: Kind, key: string): string | null => {
  try { return pipStorage(kind)?.getItem(key) ?? null; } catch { return null; }
};
export const pipPut = (kind: Kind, key: string, v: string | null): void => {
  try { const s = pipStorage(kind); if (!s) return; if (v === null) s.removeItem(key); else s.setItem(key, v); } catch {}
};
