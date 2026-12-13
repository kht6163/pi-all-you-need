// (Stage 9.8d, D461) The glass's late parts in happy-dom (no IntersectionObserver there: a fake one is put on
// globalThis and its callback called by hand): web/core/under-glass.ts fades a filled face of the log that is not
// wholly in the clear room (.under-glass) and gives it back when it is, its observer's rootMargin the floating parts'
// room (.main's --dock-top / --dock) and a new observer when the room changes, a face drawn later observed too;
// web/features/glass/refract.ts draws only on Chromium on a real screen (not headless, not automation, not under the
// OS's or Settings' reduced transparency or more contrast). e2e: tests/e2e.d/glass.ts.
// Run: timeout 300 bun run t tests/web-glass.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const g = globalThis as any;

type Entry = { target: Element; isIntersecting: boolean; intersectionRatio: number };
class FakeIO {
  static made: FakeIO[] = [];
  targets = new Set<Element>();
  calls = 0;
  off = false;
  constructor(public cb: (es: Entry[]) => void, public opts: { root: Element; rootMargin: string; threshold: number[] }) { FakeIO.made.push(this); }
  observe(t: Element) { this.calls++; this.targets.add(t); }
  unobserve(t: Element) { this.targets.delete(t); }
  disconnect() { this.off = true; this.targets.clear(); }
  fire(es: Entry[]) { this.cb(es); }
}
const realIO = g.IntersectionObserver;
g.IntersectionObserver = FakeIO;
afterAll(() => { g.IntersectionObserver = realIO; });

const { underGlassMargin, watchUnderGlass } = await import("../web/core/under-glass.ts");
const { refractable } = await import("../web/features/glass/refract.ts");
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("under-glass (Stage 9.8d, D461)", () => {
  test("a filled face not wholly in the clear room fades; back in it, not; the room's change makes a new observer; a later face is observed", async () => {
    const main = document.createElement("main");
    main.className = "main";
    main.style.setProperty("--dock-top", "52px");
    main.style.setProperty("--dock", "108px");
    main.innerHTML = `<section id="log" class="log"><div id="col" class="col"><div><button class="btn btn-primary" id="f1">Send</button><button class="btn" id="plain">x</button></div></div></section>`;
    document.body.append(main);
    const stop = watchUnderGlass();
    try {
      expect(underGlassMargin(main)).toBe("-60px 0px -120px 0px");
      const io = FakeIO.made.at(-1)!;
      expect([io.opts.root.id, io.opts.rootMargin, io.opts.threshold, [...io.targets].map((t) => t.id)]).toEqual(["log", "-60px 0px -120px 0px", [0, 1], ["f1"]]);
      const f1 = document.getElementById("f1")!;
      io.fire([{ target: f1, isIntersecting: true, intersectionRatio: 0.4 }]);
      expect(f1.classList.contains("under-glass")).toBe(true);
      io.fire([{ target: f1, isIntersecting: true, intersectionRatio: 1 }]);
      expect(f1.classList.contains("under-glass")).toBe(false);
      io.fire([{ target: f1, isIntersecting: false, intersectionRatio: 0 }]);
      expect(f1.classList.contains("under-glass")).toBe(true);
      // the composer grew: a new observer with the new room, the faces observed again
      main.style.setProperty("--dock", "160px");
      await tick();
      const io2 = FakeIO.made.at(-1)!;
      expect([io2 !== io, io.off, io2.opts.rootMargin, [...io2.targets].map((t) => t.id)]).toEqual([true, true, "-60px 0px -172px 0px", ["f1"]]);
      // the same room again: no new observer
      main.style.setProperty("--dock-top", "52px");
      await tick();
      expect(FakeIO.made.at(-1)).toBe(io2);
      // a face drawn later (an Ask card's button)
      const f2 = document.createElement("button");
      f2.className = "btn-primary"; f2.id = "f2";
      document.getElementById("col")!.append(f2);
      await tick();
      expect([...io2.targets].map((t) => t.id).sort()).toEqual(["f1", "f2"]);
      // (12.1g, W7) a change looks at what it added only: text streamed into the log observes nothing again; a face
      // inside an added block is found; a button that becomes a face (its class) is observed
      const calls = io2.calls, col = document.getElementById("col")!;
      for (let i = 0; i < 3; i++) { const p = document.createElement("p"); p.textContent = `chunk ${i}`; col.append(p); await tick(); }
      expect(io2.calls - calls).toBe(0);
      const card = document.createElement("div");
      card.innerHTML = `<div><button class="btn btn-primary" id="f3">Answer</button></div>`;
      col.append(card);
      await tick();
      expect([io2.calls - calls, [...io2.targets].map((t) => t.id).sort()]).toEqual([1, ["f1", "f2", "f3"]]);
      document.getElementById("plain")!.className = "btn btn-primary";
      await tick();
      expect([io2.calls - calls, [...io2.targets].map((t) => t.id).sort()]).toEqual([2, ["f1", "f2", "f3", "plain"]]);
      // once: a second start is the same watch
      expect(watchUnderGlass()).toBe(stop);
    } finally {
      stop();
      main.remove();
    }
    expect(document.querySelectorAll(".under-glass").length).toBe(0);
  });
});

describe("refraction (Stage 9.8d, D461)", () => {
  const chromium = { userAgentData: { brands: [{ brand: "Chromium" }, { brand: "Google Chrome" }] }, webdriver: false, userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/143.0" } as any;
  const none = () => false;
  test("Chromium on a real screen only: not headless, not automation, not another engine, not under reduced transparency or more contrast", () => {
    const html = document.documentElement;
    expect(refractable(chromium, none)).toBe(true);
    expect(refractable({ ...chromium, webdriver: true }, none)).toBe(false);
    expect(refractable({ ...chromium, userAgent: "Mozilla/5.0 HeadlessChrome/143.0" }, none)).toBe(false);
    expect(refractable({ userAgent: "Mozilla/5.0 Firefox/140.0" } as any, none)).toBe(false);
    expect(refractable(chromium, (q) => q === "(prefers-reduced-transparency: reduce)")).toBe(false);
    expect(refractable(chromium, (q) => q === "(prefers-contrast: more)")).toBe(false);
    for (const k of ["transparency", "contrast"]) {
      html.dataset[k] = k === "transparency" ? "reduce" : "more";
      try { expect([k, refractable(chromium, none)]).toEqual([k, false]); } finally { delete html.dataset[k]; }
    }
    void W;
  });
});
