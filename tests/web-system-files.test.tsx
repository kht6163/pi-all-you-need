// The SYSTEM.md / APPEND_SYSTEM.md lines (Stage 11.1l; web/features/system-files/Lines.tsx) in happy-dom with a fake
// api and page copyText: each name's words (the project's file, the global one, none, cut, the switch off), the path,
// its copy button (the page's copyText, the status line), the request per project. Chrome: tests/e2e.d/about-card.ts.
// Run: bun run t tests/web-system-files.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, render } = W;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const copied: string[] = [];
let copyOk = true;
await standInPage({ copyText: async (s: string) => { copied.push(s); return copyOk; } });
afterAll(() => { setPage(null); });

let answer: unknown = {};
const asked: string[] = [];
const { setApi } = await import("../web/core/api.ts");
const fakeApi = async (path: string) => { asked.push(path); if (answer instanceof Error) throw answer; return answer; };
const { default: Lines } = await import("../web/features/system-files/Lines.tsx");

const lineText = (box: Element) => [...box.querySelectorAll(".sysf-line")].map((l) => l.querySelector(".sysf-text")!.textContent);

describe("the lines", () => {
  beforeEach(() => { setApi(fakeApi); asked.length = 0; copied.length = 0; copyOk = true; });

  test("the project's file, none; the copy button copies the path and says so", async () => {
    answer = { enabled: true, project: "p1", system: { scope: "project", path: "/w/a/.piayn/SYSTEM.md", truncated: false }, append: null };
    const r = render(<Lines tab="projects" project="p1" />);
    await waitFor(() => expect(r.container.querySelectorAll(".sysf-line").length).toBe(2));
    expect(asked).toEqual(["/api/system-files?project=p1"]);
    expect(lineText(r.container)).toEqual([`SYSTEM.md: ${tt("sysfiles.project")} · /w/a/.piayn/SYSTEM.md`, `APPEND_SYSTEM.md: ${tt("sysfiles.none")}`]);
    const btns = [...r.container.querySelectorAll<HTMLButtonElement>("button.sysf-copy")];
    expect(btns.map((b) => [b.className, b.getAttribute("aria-label")])).toEqual([["icon-btn sysf-copy", tt("sysfiles.copy", { name: "SYSTEM.md" })]]);
    const msg = r.container.querySelector<HTMLElement>(".sysf-msg")!;
    expect([msg.getAttribute("role"), msg.hidden]).toEqual(["status", true]);
    await act(async () => { btns[0]!.click(); });
    expect(copied).toEqual(["/w/a/.piayn/SYSTEM.md"]);
    await waitFor(() => expect([msg.hidden, msg.textContent]).toEqual([false, tt("sysfiles.copied", { name: "SYSTEM.md" })]));
    copyOk = false;
    await act(async () => { btns[0]!.click(); });
    await waitFor(() => expect(msg.textContent).toBe(tt("sysfiles.copyFailed", { name: "SYSTEM.md" })));
    r.unmount();
  });

  test("the global ones (no project), a cut one; the switch off: Off for both, no path, no button; a failed request", async () => {
    answer = { enabled: true, system: { scope: "global", path: "/h/SYSTEM.md", truncated: true }, append: { scope: "global", path: "/h/APPEND_SYSTEM.md", truncated: false } };
    const r = render(<Lines tab="general" />);
    await waitFor(() => expect(r.container.querySelectorAll(".sysf-line").length).toBe(2));
    expect(asked).toEqual(["/api/system-files"]);
    expect(lineText(r.container)).toEqual([`SYSTEM.md: ${tt("sysfiles.global")} · ${tt("sysfiles.cut")} · /h/SYSTEM.md`, `APPEND_SYSTEM.md: ${tt("sysfiles.global")} · /h/APPEND_SYSTEM.md`]);
    expect(r.container.querySelectorAll("button.sysf-copy").length).toBe(2);
    r.unmount();
    answer = { enabled: false, project: "p2", system: null, append: null };
    const off = render(<Lines tab="projects" project="p2" />);
    await waitFor(() => expect(lineText(off.container)).toEqual([`SYSTEM.md: ${tt("sysfiles.off")}`, `APPEND_SYSTEM.md: ${tt("sysfiles.off")}`]));
    expect(off.container.querySelectorAll("button").length).toBe(0);
    off.unmount();
    answer = new Error("down");
    const bad = render(<Lines tab="projects" project="p3" />);
    await waitFor(() => expect(bad.container.textContent).toBe(tt("sysfiles.error")));
    bad.unmount();
    // every key in the four dictionaries
    for (const k of ["title", "hint", "project", "global", "none", "off", "cut", "copy", "copied", "copyFailed", "error"]) expect(W.I18N.has(`sysfiles.${k}`)).toBe(true);
  });
});
