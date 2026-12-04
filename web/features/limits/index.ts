// Waiting out provider limits, the chat's side (Stage 3.9u, D179; 4.7l; React since Stage 8.6h: was the first half of
// public/app.d/limits.js — Settings > Providers' "Wait for a limit" card stays there until 8.7 C3). A session whose run
// waits for a provider's limit (state.limit, src/features/limits.ts) shows a waiting line in its working row: what it
// waits for and when it tries again (ticking each second), Retry now (POST /api/sessions/:id/limit, once every 30 s)
// and, beside it, Stop (the composer's Stop: app.js stop). The open session's own row is "limited" at once. A wait of 10
// minutes or more is told once in every open tab (event: limit -> a notice). Registered at limits.js's numbers: state
// 62, sessionClose 112, SSE limit 152 (relocalize 252 keeps only the card's part).
import { sse } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { onClose, onState } from "../../core/lifecycle.ts";
import { contribute } from "../../core/slots.ts";
import { LimitBox, limState, onLimitEvent } from "./Line.tsx";

contribute("workingRow", { order: 62, Component: LimitBox, id: "limits" }); // (the working row's line, Stage 8.6f)
if (page.has("on")) {
  onState(62, limState);
  onClose(112, () => limState(null));
  sse("limit", onLimitEvent, 152); // a wait of 10 minutes or more (Stage 3.9u)
}
