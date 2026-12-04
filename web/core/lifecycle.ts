// The open session's moments for the React parts (Stage 8.6a, D424; design 8.5 §3.4): a state arrived, a session
// opened, the open one closed, a session was deleted. A feature adds its handler next to its own code with
// onState / onOpen / onClose / onForget(order, fn). Bridge period (8.6a-8.7): the list is the vanilla hub's
// hookRegistry ("state", "sessionOpen", "sessionClose", "sessionForget"), so the vanilla handlers (app.js and app.d,
// orders 10-200) and the React ones run in one order, the numbers they had; the session's data itself is the `session`
// store (web/core/session.ts: a part that draws subscribes to it with useStore). In 8.8 the list moves to session.ts;
// these stay. A handler that only needs the open session's id or state for its drawing should subscribe instead.
import { hook } from "./bridge.ts";

/** fn(state) after each live state of the open session (not the device's copy), at `order`. */
export const onState = (order: number, fn: (state: any) => unknown): void => hook("state", order, fn);
/** fn(id) when a session opens (the parts reset for it), at `order`. */
export const onOpen = (order: number, fn: (id: string) => unknown): void => hook("sessionOpen", order, fn);
/** fn(id) when the open session closes (deleted, or no session any more), at `order`. */
export const onClose = (order: number, fn: (id: string) => unknown): void => hook("sessionClose", order, fn);
/** fn(id) when any session is deleted (what a feature keeps for it goes), at `order`. */
export const onForget = (order: number, fn: (id: string) => unknown): void => hook("sessionForget", order, fn);
