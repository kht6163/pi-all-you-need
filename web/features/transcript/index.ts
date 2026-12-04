// The log as React (Stage 8.6d; design 8.5 §4.3 T1): the root in #col (Transcript.tsx: one per open session, keyed
// rows, the earlier part), the end it follows (scroll.ts), the earlier pages (earlier.ts). What the vanilla page calls:
// transcriptDraw (app.js render: the state taken and the log drawn before it returns), syncJump, landLog (find, the
// context panel), loadEarlier; the hub's state 70 (to the end while following) and 80 (the Jump to latest button).
import { mountComponent, provide } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { onState } from "../../core/lifecycle.ts";
import { loadEarlier } from "./earlier.ts";
import { followEnd, installScroll, landLog, logTouched, syncJump } from "./scroll.ts";
import { flushSync } from "react-dom";
import { foldsChanged, groupChoiceByKey, groupWholeHas, setGroupChoiceByKey, setUnfolded, setWhole } from "./folds.ts";
import { drawNow } from "./store.ts";
import { TranscriptHost } from "./Transcript.tsx";

provide("transcriptDraw", (take: () => unknown) => { drawNow(take); return true; });
provide("syncJump", syncJump);
provide("landLog", landLog);
provide("loadEarlier", loadEarlier);
provide("logTouched", logTouched);
// (Stage 8.6e) the reader's folds, for find, the context panel, Keep activity folded and PR comment: drawn before they return
provide("groupChoiceGet", groupChoiceByKey);
provide("groupChoiceSet", (k: string, open: boolean) => flushSync(() => setGroupChoiceByKey(k, open)));
provide("groupWholeHas", groupWholeHas);
provide("groupShowWhole", (key: string, focus: boolean) => {
  flushSync(() => setWhole(key));
  if (!focus) return;
  const g = document.querySelector(`#log .tool-group[data-key="${CSS.escape(key)}"]`);
  const first = g?.querySelector(".tool-group-body")?.firstElementChild, sm = first?.querySelector(":scope > summary") as HTMLElement | null;
  (sm ?? (g?.firstElementChild as HTMLElement | null))?.focus({ preventScroll: true });
});
provide("foldsChanged", () => flushSync(foldsChanged));
provide("userFold", (key: string, text: string | null) => flushSync(() => setUnfolded(key, text)));

const col = typeof document !== "undefined" ? document.getElementById("col") : null;
if (page.has("on") && col) {
  mountComponent(col, TranscriptHost, { col });
  const btn = document.getElementById("earlier-btn");
  if (btn) btn.onclick = () => { void loadEarlier(); };
  installScroll();
  onState(70, followEnd);
  onState(80, syncJump);
}
