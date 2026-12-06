// The composer's send modes in app.js (Stage 3.8b, D145): Interrupt is one use and never the remembered mode; PiP's
// own composer never interrupts. Stage 3.8c (D146): a queued message's inline row (Steer now / Move to queue,
// Interrupt with a second tap within 4 s) — web/features/queue since Stage 8.6g: tests/web-queue.test.tsx. The behavior itself runs in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-queue-modes.test.ts
import { describe, expect, test } from "bun:test";
import { callsOf, code } from "./helpers/code-ast.ts";
import { cssSource, libSource, pageSource } from "./helpers/source.ts";

describe("send modes (Stage 3.8b)", () => {
  // (Stage 8.7a, D427: web/core/composer.ts setBusyMode / setInterrupt / sendMode; one use, never stored, ended by idle and
  // by another session: tests/web-composer.test.tsx)
  test("the page's names call the composer's; the queue bar reads the composer's store", () => {
    expect(pageSource()).toContain("const { sync: syncComposer, setBusyMode, notice, clearNotice, flushDraft, stop, hideEscHint } = COMPOSER;"); // (web/core/page/composer.ts since Stage 8.8i)
    expect(pageSource()).toContain("COMPOSER.loadMode();");
    expect(callsOf(code(["web/core/page/sessions.ts"]), "setInterrupt")).toEqual([]); // (the lists' busy never ends an Interrupt; AST)
  });
});
describe("a queued message's row (Stage 3.8c)", () => {
  // (Stage 9.9q) the row is the chip's menu in the composer, web/features/queue Chips.tsx (tests/web-queue.test.tsx:
  // Interrupt asks first, aria-disabled, Esc); the chip stays 24 high, its buttons are 44 to a finger both ways (sheet s4; Stage 10.1a: 44 x 44, the x is 28 wide)
  test("touch 44px", () => {
    expect(cssSource()).toMatch(/@media \(hover: none\), \(pointer: coarse\)\{\s*\.q-mode::after, \.q-chip-x::after\{[^}]*inset:calc\(50% - 22px\);[^}]*\}\s*\.q-opt\{ min-height:44px; \}/);
  });
  test("its error codes have texts", () => {
    expect(libSource()).toContain('queue_already_sent: "queue.moveGone", queue_changing: "queue.moveChanging", queue_not_movable: "queue.moveNotMovable", bad_queue_move: "queue.moveBad",');
  });
});

describe("Edit a queued message (Stage 4.1g, D195)", () => {
  // (the words: web/core/composer.ts put, tests/web-composer.test.tsx; the files: web/core/attachments.ts put,
  // tests/web-attachments.test.tsx since Stage 8.7b)
  // (putInComposer is the composer's put: tests/web-page-app.test.ts "the adapters the features call")
  test("its error codes have texts", () => {
    expect(libSource()).toContain('queue_not_editable: "queue.editNotEditable", queue_text_masked: "queue.editMasked",');
  });
});
