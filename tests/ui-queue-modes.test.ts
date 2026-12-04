// The composer's send modes in app.js (Stage 3.8b, D145): Interrupt is one use and never the remembered mode; PiP's
// own composer never interrupts. Stage 3.8c (D146): a queued message's inline row (Steer now / Move to queue,
// Interrupt with a second tap within 4 s) — web/features/queue since Stage 8.6g: tests/web-queue.test.tsx. The behavior itself runs in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-queue-modes.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, libSource } from "./helpers/source.ts";

describe("send modes (Stage 3.8b)", () => {
  const app = appSource();
  test("Interrupt is never stored: setBusyMode hands it to setInterrupt before the localStorage write; the reader takes steer / followUp only", () => {
    const body = fnBody(app, "setBusyMode");
    expect(body.indexOf('if (m === "interrupt") { setInterrupt(!sendInterrupt); return; }')).toBeGreaterThan(-1);
    expect(body.indexOf("setInterrupt(")).toBeLessThan(body.indexOf("localStorage.setItem"));
    expect(app).toContain('if (m === "steer" || m === "followUp") busyMode = m;');
  });
  test("one use: the send turns it off; idle and another session too", () => {
    expect(app).toContain("whenBusy: other ? window.PiaynLib.otherMode(sendMode()) : sendMode() };"); // (Ctrl/⌘+Enter swaps steer and followUp only, Stage 4.1l)
    expect(app).toContain('if (body.whenBusy === "interrupt") setInterrupt(false);');
    expect(fnBody(app, "syncBusy")).toContain("if (!busy) setInterrupt(false);");
    expect(app).toMatch(/App\.on\("sessionOpen", \(\) => \{[^\n]*setInterrupt\(false\);[^\n]*\}, 80\);/);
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
  test("putInComposer: the words above the typed draft (a recall gives way), the caret after them; files as done chips, a name once, MAX_ATTACH; another session: its parked text and draft", () => {
    const put = fnBody(app, "putInComposer");
    expect(put).toContain("const join = (old) => (words && old ? `${words}\\n${old}` : words || old);");
    expect(put).toContain("const base = composerDraft();");
    expect(put).toContain("browsing = null;");
    expect(put).toContain("text.setSelectionRange(words.length, words.length);");
    expect(put).toContain('status: "done", progress: 1, name: a.name, image: a.image === true');
    expect(put).toContain("list.some((b) => b.name === a.name)");
    expect(put).toContain("if (list.length >= MAX_ATTACH)");
    expect(put).toContain("writeDraft(store(), sid, v);");
  });
  test("its error codes have texts", () => {
    expect(libSource()).toContain('queue_not_editable: "queue.editNotEditable", queue_text_masked: "queue.editMasked",');
  });
});
