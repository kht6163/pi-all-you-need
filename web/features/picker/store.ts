// The folder picker's state and its open / close (Stage 3.0j; 3.9f D166; 6.5i; React since Stage 8.5j): in the first
// chunk, so a click opens it at once; the requests and the panel are the lazy chunk (actions.ts, Body.tsx). While it is
// open the page's `ui.picker` is true (app.js's store-backed `pk`: the vanilla keys that stand down under it), it is a
// back-stack layer of its own (Back closes only the picker) and #app is inert behind it.
import { createStore } from "zustand/vanilla";
import { legacy } from "../../core/globals.ts";
import { stores } from "../../core/store.ts";

/** A folder of GET /api/fs's answer. */
export type PkDir = { name: string; path: string; link?: boolean; writable?: boolean; projectId?: string };
/** GET /api/fs (POST /api/fs/mkdir): the shown folder, its parent, its subfolders. */
export type PkListing = { path: string; parent?: string | null; home?: string; dirs?: PkDir[]; truncated?: boolean; writable?: boolean; projectId?: string };
/** Files dropped or pasted before there was a project (askForProject): attached to the new session after Open. */
export type PkPending = { files: File[]; pasted: boolean };
export type PkMsg = { fn: () => string; kind: string; create?: string };

export type PickerState = {
  open: boolean;
  /** "new": Open adds the folder and starts a session in it; "add" (settings): only adds it. */
  mode: "new" | "add";
  /** Why it opened by itself (askForProject): "addFirst" | "noneUsable" (#pk-lead); "" otherwise. */
  first: string;
  opener: Element | null;
  pending: PkPending | null;
  listing: PkListing | null;
  sel: PkDir | null;
  /** (Stage 3.9f) The SSH host whose folders show (null: this machine), its name; this machine's home. */
  host: string | null;
  hostName: string;
  home: string;
  msg: PkMsg | null;
  busy: boolean;
  /** (Stage 6.5i) The folder that holds piayn's data folder, warned about once: a second Open adds it. */
  homeAck: string | null;
  /** The typed-path and new-folder fields (their toggles' aria-expanded). */
  pathOpen: boolean;
  pathPrefill: string | undefined;
  newOpen: boolean;
  /** One more on each listing request (a newer one drops an older answer); the list's loading state. */
  asked: number;
  loading: boolean;
  /** One more on each opening (the panel's first focus, the first listing). */
  gen: number;
  /** One more each time the folder list should take the focus (a new listing), or the typed path's field (its error). */
  focusList: number;
  focusPath: number;
};

const closed = (): PickerState => ({
  open: false, mode: "new", first: "", opener: null, pending: null, listing: null, sel: null, host: null, hostName: "", home: "",
  msg: null, busy: false, homeAck: null, pathOpen: false, pathPrefill: undefined, newOpen: false, asked: 0, loading: false, gen: 0,
  focusList: 0, focusPath: 0,
});
export const pk = createStore<PickerState>(() => closed());

const backStack = () => legacy().backStack;

/**
 * Opens the picker. opts.first: opened because a new session needs a project and none can take it (askForProject);
 * opts.files / opts.pasted: what was dropped or pasted meanwhile.
 */
export function openPicker(mode: "new" | "add", opts: { first?: string; files?: File[]; pasted?: boolean } = {}): void {
  legacy().closeOverlays?.("open:picker");
  const a = document.activeElement;
  const was = pk.getState();
  pk.setState({
    ...closed(), open: true, mode, first: opts.first || "", gen: was.gen + 1,
    opener: a && a !== document.body ? a : was.open ? was.opener : null,
    pending: opts.files && opts.files.length ? { files: [...opts.files], pasted: !!opts.pasted } : null,
  });
  stores().ui.setState({ picker: true });
  // a layer (a history entry of its own): Back / the phone's back gesture closes only the picker
  if (!was.open) backStack()?.open("picker", () => { void closePicker(); });
}

/**
 * Closes the picker. Unless Back already did, its history entry is taken off too; the returned promise settles once that
 * is done, so a caller that navigates next (Open: a new session's #id) does not race it.
 */
export function closePicker(): Promise<void> {
  const s = pk.getState();
  if (!s.open) return Promise.resolve();
  const popped = backStack()?.close("picker") ?? Promise.resolve();
  pk.setState({ ...closed(), gen: s.gen, opener: s.opener });
  stores().ui.setState({ picker: false });
  return popped;
}

export const pickerOpen = (): boolean => pk.getState().open;
