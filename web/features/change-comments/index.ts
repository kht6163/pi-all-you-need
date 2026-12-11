// The line comments on the Changes view's diff (Stage 9.9g, D479-D480; design 9.8 §6.3c-d; mockup d4): the person's
// notes on lines of the uncommitted diff, kept by the server (GET/POST /api/sessions/:id/comments, src/features/
// change-comments.ts) and sent to the agent as one message. Drawn only in the Changes tab, through its places (D481,
// web/features/changes/slots.ts): a row's tail ("n comments"), the band ("Send n comments", the band's primary while
// any is unsent: want 30), a diff's parts (the number cells take a click or c / Enter, a box under the line, the
// comments under their lines; the stale and sent ones after the diff). All of it is a lazy chunk (with its stylesheet)
// asked for when the tab draws a place; the first screen holds these lines and the state hook: a state whose
// changeComments.rev moved (another device's comment) reads the list again while the tab shows it (state 186; a deleted
// session's revision goes: sessionForget 64).
import { createElement, lazy, type ComponentType } from "react";
import { part } from "../../core/places.tsx";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { onForget, onState } from "../../core/lifecycle.ts";
import { page } from "../../core/page-ref.ts";
import { DIFF_PARTS, FOOT, ROW_TAIL } from "../changes/slots.ts";
import { forgetRev, noteRev } from "./rev.ts";

const load = () => chunk(withCss("change-comments", import("./parts.tsx")));
const one = (name: "RowCount" | "SendBar" | "DiffNotes") => {
  const C = lazy(() => load().then((m) => ({ default: m[name] as ComponentType<any> })));
  return (props: object) => createElement(C, props);
};
part(ROW_TAIL, one("RowCount"), { order: 16 });
part(FOOT, one("SendBar"), { order: 26 });
part(DIFF_PARTS, one("DiffNotes"), { order: 16 });
if (page.has("on")) {
  onState(186, (state: { changeComments?: { rev?: number } }) => noteRev(page.currentSession() ?? "", state?.changeComments?.rev ?? 0));
  onForget(64, forgetRev); // (Stage 11.6g, RV4 #6) a deleted session's revision goes
}
