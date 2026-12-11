// The composer's send modes in app.js (Stage 3.8b, D145): Interrupt is one use and never the remembered mode; PiP's
// own composer never interrupts. Stage 3.8c (D146): a queued message's inline row (Steer now / Move to queue,
// Interrupt with a second tap within 4 s) — web/features/queue since Stage 8.6g: tests/web-queue.test.tsx. The behavior itself runs in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-queue-modes.test.ts
import { describe, expect, test } from "bun:test";
import { callsOf, code } from "./helpers/code-ast.ts";

describe("send modes (Stage 3.8b)", () => {
  // (Stage 8.7a, D427: web/core/composer.ts setBusyMode / setInterrupt / sendMode; one use, never stored, ended by idle and
  // by another session: tests/web-composer.test.tsx)
  test("the page's names call the composer's; the queue bar reads the composer's store", () => {
    // (Stage 11.7f, D585) the page's part loads the remembered mode as it is made and its setBusyMode is the composer's:
    // tests/web-page-me.test.ts "(Stage 11.7f) made: the remembered busy mode loaded; …"
    expect(callsOf(code(["web/core/page/sessions.ts"]), "setInterrupt")).toEqual([]); // (the lists' busy never ends an Interrupt; AST)
  });
});
// A queued message's row (Stage 3.8c; Stage 9.9q): the chip's menu in the composer, web/features/queue Chips.tsx
// (tests/web-queue.test.tsx: Interrupt asks first, aria-disabled, Esc); the chip stays 24 high, its buttons are 44 to a
// finger both ways (sheet s4; Stage 10.1a: 44 x 44, the x is 28 wide): tests/web-ui-css.test.tsx "ui-queue-modes".
// Edit a queued message (Stage 4.1g, D195): the words: web/core/composer.ts put, tests/web-composer.test.tsx; the files:
// web/core/attachments.ts put, tests/web-attachments.test.tsx since Stage 8.7b; putInComposer is the composer's put:
// tests/web-page-app.test.ts "the adapters the features call". The move's and the edit's error codes have texts:
// tests/lint-error-texts.test.ts (Stage 11.7t).
