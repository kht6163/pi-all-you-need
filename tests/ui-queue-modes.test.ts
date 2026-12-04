// The composer's send modes in app.js (Stage 3.8b, D145): Interrupt is one use and never the remembered mode; PiP's
// own composer never interrupts. Stage 3.8c (D146): a queued message's inline row (Steer now / Move to queue,
// Interrupt with a second tap within 4 s) — web/features/queue since Stage 8.6g: tests/web-queue.test.tsx. The behavior itself runs in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-queue-modes.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, libSource, pageSource, sessionsSource } from "./helpers/source.ts";

describe("send modes (Stage 3.8b)", () => {
  // (Stage 8.7a, D427: web/core/composer.ts setBusyMode / setInterrupt / sendMode; one use, never stored, ended by idle and
  // by another session: tests/web-composer.test.tsx)
  test("the page's names call the composer's; the queue bar reads the composer's store", () => {
    const app = appSource();
    expect(pageSource()).toContain("const { sync: syncComposer, setBusyMode, notice, clearNotice, flushDraft, stop, hideEscHint } = COMPOSER;"); // (web/core/page/composer.ts since Stage 8.8i)
    expect(pageSource()).toContain("COMPOSER.loadMode();");
    expect(fnBody(sessionsSource(), "syncBusy")).not.toContain("setInterrupt("); // (Stage 8.8j: web/core/page/sessions.ts)
  });
});
describe("a queued message's row (Stage 3.8c)", () => {
  // (Stage 8.6g) the row is web/features/queue (tests/web-queue.test.tsx: one at a time, Interrupt asks first, aria-disabled, Esc)
  test("touch 44px", () => {
    expect(cssSource()).toContain("@media (hover: none), (pointer: coarse){ .q-more{ width:44px; height:44px; } .q-act{ min-height:44px;");
  });
  test("its error codes have texts", () => {
    expect(libSource()).toContain('queue_already_sent: "queue.moveGone", queue_changing: "queue.moveChanging", queue_not_movable: "queue.moveNotMovable", bad_queue_move: "queue.moveBad",');
  });
});

describe("Edit a queued message (Stage 4.1g, D195)", () => {
  const app = appSource();
  // (the words: web/core/composer.ts put, tests/web-composer.test.tsx; the files: web/core/attachments.ts put,
  // tests/web-attachments.test.tsx since Stage 8.7b)
  test("putInComposer is the composer's put", () => {
    expect(fnBody(app, "putInComposer")).toContain("COMPOSER.put(sid, put);");
  });
  test("its error codes have texts", () => {
    expect(libSource()).toContain('queue_not_editable: "queue.editNotEditable", queue_text_masked: "queue.editMasked",');
  });
});
