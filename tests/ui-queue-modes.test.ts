// The composer's send modes in app.js (Stage 3.8b, D145): Interrupt is one use and never the remembered mode; PiP's
// own composer never interrupts. Stage 3.8c (D146): a queued message's inline row (Steer now / Move to queue,
// Interrupt with a second tap within 4 s) — web/features/queue since Stage 8.6g: tests/web-queue.test.tsx. The behavior itself runs in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-queue-modes.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, libSource } from "./helpers/source.ts";

describe("send modes (Stage 3.8b)", () => {
  // (Stage 8.7a, D427: web/core/composer.ts setBusyMode / setInterrupt / sendMode; one use, never stored, ended by idle and
  // by another session: tests/web-composer.test.tsx)
  test("the page's names call the composer's; the queue bar reads the composer's store", () => {
    const app = appSource();
    expect(app).toContain("function setBusyMode(m) { COMPOSER.setBusyMode(m); }");
    expect(app).toContain("COMPOSER.loadMode();");
    expect(fnBody(app, "syncBusy")).not.toContain("setInterrupt(");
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
  // (the words: web/core/composer.ts put, tests/web-composer.test.tsx; the files here)
  test("putAttachments: files as done chips, a name once, MAX_ATTACH", () => {
    const put = fnBody(app, "putAttachments");
    expect(fnBody(app, "putInComposer")).toContain("COMPOSER.put(sid, put);");
    expect(put).toContain('status: "done", progress: 1, name: a.name, image: a.image === true');
    expect(put).toContain("list.some((b) => b.name === a.name)");
    expect(put).toContain("if (list.length >= MAX_ATTACH)");
  });
  test("its error codes have texts", () => {
    expect(libSource()).toContain('queue_not_editable: "queue.editNotEditable", queue_text_masked: "queue.editMasked",');
  });
});
