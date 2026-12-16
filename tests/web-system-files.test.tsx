// The SYSTEM.md / APPEND_SYSTEM.md lines (Stage 11.1l; web/features/system-files/Lines.tsx) in happy-dom with a fake
// api and page copyText: each name's words (the project's file, the global one, none, cut, the switch off), the path,
// its copy button (the page's copyText, the status line), the request per project. Chrome: tests/e2e.d/about-card.ts.
// (Stage 12.5h, D646) the Edit button and ./Editor.tsx: open (the file's GET), type, Save (PUT {text, version}; the lines
// asked again, "Saved"), a refused save's text kept with the error, a locked file read-only without Save, Escape, Edit
// also while the switch is off (Stage 12.5i, D647: an SSH project's row too — nothing tells it apart here). (12.5j)
// `event: system-files` (another tab's save): the lines of its project (all for a global file) asked again, an open
// editor not typed in reads the file again, one typed in keeps its text and says the file changed.
// Run: bun run t tests/web-system-files.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, render, fireEvent } = W;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const copied: string[] = [];
let copyOk = true;
await standInPage({ copyText: async (s: string) => { copied.push(s); return copyOk; } });
afterAll(() => { setPage(null); });

let answer: unknown = {};
let fileAnswer: unknown = {};
let putAnswer: unknown = {};
const asked: string[] = [];
const puts: { path: string; body: unknown }[] = [];
const { setApi } = await import("../web/core/api.ts");
const fakeApi = async (path: string, init?: RequestInit) => {
  if (init?.method === "PUT") { puts.push({ path, body: JSON.parse(String(init.body)) }); if (putAnswer instanceof Error) throw putAnswer; return putAnswer; }
  asked.push(path);
  const a = path.startsWith("/api/system-files/file") ? fileAnswer : answer;
  if (a instanceof Error) throw a;
  return a;
};
const { default: Lines } = await import("../web/features/system-files/Lines.tsx");
const { systemFilesEvent } = await import("../web/features/system-files/state.ts");

const lineText = (box: Element) => [...box.querySelectorAll(".sysf-line")].map((l) => l.querySelector(".sysf-text")!.textContent);

describe("the lines", () => {
  beforeEach(() => { setApi(fakeApi); asked.length = 0; puts.length = 0; copied.length = 0; copyOk = true; });

  test("the project's file, none; the copy button copies the path and says so", async () => {
    answer = { enabled: true, project: "p1", system: { scope: "project", path: "/w/a/.piayn/SYSTEM.md", truncated: false }, append: null };
    const r = render(<Lines tab="projects" project="p1" />);
    await waitFor(() => expect(r.container.querySelectorAll(".sysf-line").length).toBe(2));
    expect(asked).toEqual(["/api/system-files?project=p1"]);
    expect(lineText(r.container)).toEqual([`SYSTEM.md: ${tt("sysfiles.project")} · /w/a/.piayn/SYSTEM.md`, `APPEND_SYSTEM.md: ${tt("sysfiles.none")}`]);
    const btns = [...r.container.querySelectorAll<HTMLButtonElement>("button.sysf-copy")];
    expect(btns.map((b) => [b.className, b.getAttribute("aria-label")])).toEqual([["icon-btn sysf-copy", tt("sysfiles.copy", { name: "SYSTEM.md" })]]);
    // (12.5h) a project's row: an Edit button per name, for the project's own file
    expect([...r.container.querySelectorAll("button.sysf-editbtn")].map((b) => b.getAttribute("aria-label"))).toEqual([tt("sysfiles.editProject", { name: "SYSTEM.md" }), tt("sysfiles.editProject", { name: "APPEND_SYSTEM.md" })]);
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
    expect([...off.container.querySelectorAll("button")].map((b) => b.className)).toEqual(["icon-btn sysf-editbtn", "icon-btn sysf-editbtn"]); // (12.5h) Edit still, no copy
    off.unmount();
    answer = new Error("down");
    const bad = render(<Lines tab="projects" project="p3" />);
    await waitFor(() => expect(bad.container.textContent).toBe(tt("sysfiles.error")));
    bad.unmount();
    // every key in the four dictionaries
    for (const k of ["title", "hint", "project", "global", "none", "off", "cut", "copy", "copied", "copyFailed", "error"]) expect(W.I18N.has(`sysfiles.${k}`)).toBe(true);
  });

  test("(12.5h) edit: open, type, Save (PUT, asked again, Saved); a refused save keeps the text; Escape closes", async () => {
    answer = { enabled: true, system: { scope: "global", path: "/h/SYSTEM.md", truncated: false }, append: null };
    fileAnswer = { kind: "system", scope: "global", path: "/h/SYSTEM.md", exists: true, text: "Old words.", version: "v1" };
    const r = render(<Lines tab="general" />);
    await waitFor(() => expect(r.container.querySelectorAll("button.sysf-editbtn").length).toBe(2));
    const edit = r.container.querySelector<HTMLButtonElement>('[data-sysf-editbtn="system"]')!;
    expect(edit.getAttribute("aria-label")).toBe(tt("sysfiles.edit", { name: "SYSTEM.md" }));
    await act(async () => { edit.click(); });
    const area = await waitFor(() => r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!);
    expect(asked).toEqual(["/api/system-files", "/api/system-files/file?kind=system"]);
    expect([area.value, area.readOnly, edit.getAttribute("aria-expanded")]).toEqual(["Old words.", false, "true"]);
    expect(r.container.querySelector(".sysf-edit-label")!.textContent).toBe(tt("sysfiles.editing", { path: "/h/SYSTEM.md" }));
    expect(r.container.querySelector(".sysf-edit-hint")!.textContent).toBe(tt("sysfiles.emptyRemoves"));
    act(() => { fireEvent.change(area, { target: { value: "New words." } }); });
    // refused: the error, the text kept, still open
    putAnswer = Object.assign(new Error("the file changed"), { code: "system_file_changed" });
    await act(async () => { r.container.querySelector<HTMLButtonElement>("button.sysf-save")!.click(); });
    await waitFor(() => expect(r.container.querySelector('.sysf-edit-msg[role="alert"]')?.textContent).toBe(tt("err.system_file_changed")));
    expect([puts, r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!.value]).toEqual([[{ path: "/api/system-files/file?kind=system", body: { text: "New words.", version: "v1" } }], "New words."]);
    // saved: closed, the lines asked again, "Saved" said
    putAnswer = { ...(fileAnswer as object), text: "New words.", version: "v2" };
    await act(async () => { r.container.querySelector<HTMLButtonElement>("button.sysf-save")!.click(); });
    await waitFor(() => expect(r.container.querySelector(".sysf-edit")).toBeNull());
    await waitFor(() => expect(asked.filter((p) => p === "/api/system-files").length).toBe(2));
    const msg = r.container.querySelector<HTMLElement>(".sysf-msg")!;
    expect([msg.hidden, msg.textContent]).toEqual([false, tt("sysfiles.saved", { name: "SYSTEM.md" })]);
    // blank saved: "Removed"; Escape closes without a PUT
    await act(async () => { edit.click(); });
    const a2 = await waitFor(() => r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!);
    act(() => { fireEvent.keyDown(a2, { key: "Escape" }); });
    expect([r.container.querySelector(".sysf-edit"), puts.length]).toEqual([null, 2]);
    await act(async () => { edit.click(); });
    const a3 = await waitFor(() => r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!);
    act(() => { fireEvent.change(a3, { target: { value: "  " } }); });
    putAnswer = { kind: "system", scope: "global", path: "/h/SYSTEM.md", exists: false, text: "", version: "" };
    await act(async () => { r.container.querySelector<HTMLButtonElement>("button.sysf-save")!.click(); });
    await waitFor(() => expect(msg.textContent).toBe(tt("sysfiles.removed", { name: "SYSTEM.md" })));
    r.unmount();
  });

  test("(12.5j) another tab's save: the lines of its project asked again; an untouched editor reads it again, an edited one keeps its text", async () => {
    answer = { enabled: true, project: "p1", system: null, append: null };
    fileAnswer = { kind: "system", scope: "project", path: "/w/a/.piayn/SYSTEM.md", exists: true, text: "One.", version: "v1" };
    const r = render(<Lines tab="projects" project="p1" />);
    await waitFor(() => expect(asked).toEqual(["/api/system-files?project=p1"]));
    const ev = (d: object) => act(() => { systemFilesEvent({ data: JSON.stringify(d) }); });
    ev({ project: "p2", kind: "system" }); // another project's
    ev({ kind: "append" }); // a global file (this row may use it)
    await waitFor(() => expect(asked).toEqual(["/api/system-files?project=p1", "/api/system-files?project=p1"]));
    ev({ project: "p1", kind: "append" });
    await waitFor(() => expect(asked.length).toBe(3));
    await act(async () => { r.container.querySelector<HTMLButtonElement>('[data-sysf-editbtn="system"]')!.click(); });
    const area = await waitFor(() => r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!);
    await waitFor(() => expect(area.value).toBe("One."));
    // untouched: the new text read
    fileAnswer = { ...(fileAnswer as object), text: "Two.", version: "v2" };
    ev({ project: "p1", kind: "append" }); // the other file: nothing for the editor
    ev({ project: "p1", kind: "system" });
    await waitFor(() => expect(r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!.value).toBe("Two."));
    expect([asked.filter((p) => p.startsWith("/api/system-files/file")).length, r.container.querySelector(".sysf-changed")]).toEqual([2, null]);
    // typed in: kept, the line says the file changed; a save sends the version it opened
    act(() => { fireEvent.change(r.container.querySelector("textarea.sysf-area")!, { target: { value: "Mine." } }); });
    fileAnswer = { ...(fileAnswer as object), text: "Three.", version: "v3" };
    ev({ project: "p1", kind: "system" });
    await waitFor(() => expect(r.container.querySelector(".sysf-changed")?.textContent).toBe(tt("sysfiles.changedElsewhere", { name: "SYSTEM.md" })));
    expect([r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!.value, asked.filter((p) => p.startsWith("/api/system-files/file")).length]).toEqual(["Mine.", 2]);
    putAnswer = Object.assign(new Error("the file changed"), { code: "system_file_changed" });
    await act(async () => { r.container.querySelector<HTMLButtonElement>("button.sysf-save")!.click(); });
    expect(puts.at(-1)!.body).toEqual({ text: "Mine.", version: "v2" });
    r.unmount();
  });

  test("(12.5h) a locked file: read-only, its reason, no Save; an absent one: the new-file hint", async () => {
    answer = { enabled: true, project: "p1", system: null, append: null };
    fileAnswer = { kind: "append", scope: "project", path: "/w/a/.piayn/APPEND_SYSTEM.md", exists: true, text: "Key [REDACTED] here", version: "v1", locked: "secret" };
    const r = render(<Lines tab="projects" project="p1" />);
    await waitFor(() => expect(r.container.querySelectorAll("button.sysf-editbtn").length).toBe(2));
    await act(async () => { r.container.querySelector<HTMLButtonElement>('[data-sysf-editbtn="append"]')!.click(); });
    const area = await waitFor(() => r.container.querySelector<HTMLTextAreaElement>("textarea.sysf-area")!);
    expect(asked.at(-1)).toBe("/api/system-files/file?kind=append&project=p1");
    expect([area.readOnly, r.container.querySelector("button.sysf-save"), r.container.querySelector(".sysf-edit-msg.warn")!.textContent, r.container.querySelector("button.sysf-cancel")!.textContent])
      .toEqual([true, null, tt("sysfiles.locked.secret"), tt("sysfiles.close")]);
    await act(async () => { r.container.querySelector<HTMLButtonElement>("button.sysf-cancel")!.click(); });
    fileAnswer = { kind: "system", scope: "project", path: "/w/a/.piayn/SYSTEM.md", exists: false, text: "", version: "" };
    await act(async () => { r.container.querySelector<HTMLButtonElement>('[data-sysf-editbtn="system"]')!.click(); });
    await waitFor(() => expect(r.container.querySelector(".sysf-edit-hint")?.textContent).toBe(tt("sysfiles.newFile")));
    r.unmount();
  });
});
