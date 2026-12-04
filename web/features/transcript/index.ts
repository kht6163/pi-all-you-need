// The log as React (Stage 8.6d; design 8.5 §4.3 T1): the root in #col (Transcript.tsx: one per open session, keyed
// rows, the earlier part), the end it follows (scroll.ts), the earlier pages (earlier.ts). What the vanilla page calls:
// transcriptDraw (app.js render: the state taken and the log drawn before it returns), syncJump, landLog (find, the
// context panel), loadEarlier; the hub's state 70 (to the end while following) and 80 (the Jump to latest button).
import { mountComponent, provide } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { onState } from "../../core/lifecycle.ts";
import { loadEarlier } from "./earlier.ts";
import { followEnd, installScroll, landLog, logTouched, syncJump } from "./scroll.ts";
import { drawNow } from "./store.ts";
import { TranscriptHost } from "./Transcript.tsx";

provide("transcriptDraw", (take: () => unknown) => { drawNow(take); return true; });
provide("syncJump", syncJump);
provide("landLog", landLog);
provide("loadEarlier", loadEarlier);
provide("logTouched", logTouched);

const col = typeof document !== "undefined" ? document.getElementById("col") : null;
if (legacy().on && col) {
  mountComponent(col, TranscriptHost, { col });
  const btn = document.getElementById("earlier-btn");
  if (btn) btn.onclick = () => { void loadEarlier(); };
  installScroll();
  onState(70, followEnd);
  onState(80, syncJump);
}
