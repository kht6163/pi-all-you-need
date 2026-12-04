// The open listbox's close (Stage 8.2c; shared since Stage 8.7g): web/ui/listbox.tsx sets it while one is open, and the
// "mcp-listbox" overlay (web/features/settings/index.ts, at app.d/mcp-listbox.js's numbers) calls it on its occasions.
// In the first chunk (the listbox itself is in the panes' chunks).
export const listboxCloser: { f: (() => void) | null } = { f: null };
