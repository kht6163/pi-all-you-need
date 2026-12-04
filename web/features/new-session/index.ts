// A new session and its worktree's preparation (Stage 8.5l; was app.js's new-session section and app.d/worktree-prep.js).
// Everything is in the first chunk (a click on New session runs at once). What the page calls by name is
// a port (Stage 8.9g) (app.js's one-line shims: newSession, postSession, newOnce, tookSession, targetReady, newTarget,
// askForProject, syncNewTarget, syncNewBusy, newBusy); `event: worktree` on both streams at 183 and the composer's
// composeText 13 as before; the remembered "Own git worktree" is the ui store's (app.js's store-backed ownWorktree).
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { fill } from "../../core/ports.ts";
import { page } from "../../core/page-ref.ts";
import { askForProject, loadOwnWorktree, newBusy, newOnce, newSession, newTarget, postSession, syncNewTarget, targetReady, tookSession, wtPrepEvent, wtPrepSend } from "./model.ts";

loadOwnWorktree();
fill({ askForProject, newBusy, newOnce, newSession, newTarget, postSession, syncNewTarget, targetReady, tookSession }); // (the page's calls: web/core/page/*)
if (page.has("on")) {
  sse("worktree", wtPrepEvent, 183); // a new session's worktree made or not (Stage 6.8k)
  hook("composeText", 13, wtPrepSend);
}
