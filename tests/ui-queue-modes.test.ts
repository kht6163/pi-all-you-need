// The composer's send modes in app.js (Stage 3.8b, D145): Interrupt is one use and never the remembered mode; PiP's
// own composer never interrupts. The behavior itself runs in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-queue-modes.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, fnBody, htmlSource } from "./helpers/source.ts";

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
