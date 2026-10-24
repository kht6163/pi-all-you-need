// The composer's send modes in app.js (Stage 3.8b, D145): Interrupt is one use and never the remembered mode; PiP's
// own composer never interrupts. Stage 3.8c (D146): a queued message's inline row (Steer now / Move to queue,
// Interrupt with a second tap within 4 s). The behavior itself runs in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-queue-modes.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, htmlSource, libSource } from "./helpers/source.ts";

describe("send modes (Stage 3.8b)", () => {
  const app = appSource();
  test("Interrupt is never stored: setBusyMode hands it to setInterrupt before the localStorage write; the reader takes steer / followUp only", () => {
    const body = fnBody(app, "setBusyMode");
    expect(body.indexOf('if (m === "interrupt") { setInterrupt(!sendInterrupt); return; }')).toBeGreaterThan(-1);
    expect(body.indexOf("setInterrupt(")).toBeLessThan(body.indexOf("localStorage.setItem"));
    expect(app).toContain('if (m === "steer" || m === "followUp") busyMode = m;');
  });
  test("one use: the send turns it off; idle and another session too", () => {
    expect(app).toContain('whenBusy: sendMode() };');
    expect(app).toContain('if (body.whenBusy === "interrupt") setInterrupt(false);');
    expect(fnBody(app, "syncBusy")).toContain("if (!busy) setInterrupt(false);");
    expect(app).toMatch(/App\.on\("sessionOpen", \(\) => \{[^\n]*setInterrupt\(false\);[^\n]*\}, 80\);/);
  });
  test("the bar's third button, hidden until the agent works; PiP's composer sends busyMode only", () => {
    expect(htmlSource()).toMatch(/<button[^>]*data-mode="interrupt"[^>]*hidden><\/button>/);
    expect(fnBody(app, "syncComposer")).toContain("ib.hidden = !busy;");
    expect(app).toContain("whenBusy: busyMode };"); // (app.d/pip.js, served after app.js)
  });
});

describe("a queued message's row (Stage 3.8c)", () => {
  const app = appSource();
  test("Interrupt asks first: the first tap arms it for 4 s, the second disarms before it sends (a third sends nothing)", () => {
    const body = fnBody(app, "queuedAct");
    expect(body).toContain("qArmTimer = setTimeout(() => { if (qArmed === id) { qArmed = null; syncQueuedActions(); } }, 4000);");
    expect(body.indexOf("disarmQueued(); // (a quick third tap")).toBeLessThan(body.indexOf('moveQueued(id, "interrupt");'));
    expect(fnBody(app, "moveQueued")).toContain("if (qMoving.has(id) || !current) return;"); // one request at a time
  });
  test("the row is part of the bubble (no overlay), in flight its buttons are aria-disabled (the focus stays), touch 44px", () => {
    expect(fnBody(app, "fillUser")).toContain("kids.push(queuedActions(item));");
    expect(fnBody(app, "queuedActions")).toContain('b.setAttribute("aria-disabled", "true")');
    expect(app).not.toMatch(/App\.overlay\("queue/);
    expect(cssSource()).toContain("@media (hover: none), (pointer: coarse){ .q-more{ width:44px; height:44px; } .q-act{ min-height:44px;");
  });
  test("its error codes have texts", () => {
    expect(libSource()).toContain('queue_already_sent: "queue.moveGone", queue_changing: "queue.moveChanging", queue_not_movable: "queue.moveNotMovable", bad_queue_move: "queue.moveBad",');
  });
});
