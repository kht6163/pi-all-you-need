// Stage 11.1o: a secret UiInput (web/ui/controls.tsx: the MCP env / bearer / header values, an endpoint's key; its eye
// makes it a text field, where the Korean input method composes) takes the keys pressed with the input method on:
// web/lib/ascii-keys.ts asciiKeysOn, the value it writes reaching the React state as a typed one would. A plain field
// keeps Hangul. The pure part: tests/ui-ascii-keys.test.ts; the SSH question: tests/web-ssh.test.tsx.
// Run: bun run t tests/web-ascii-keys.test.tsx
import { describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { render, act, fireEvent } = W;
const { useState } = await import("react");
const { UiInput } = await import("../web/ui/controls.tsx");

const seen: string[] = [];
function Box({ secret }: { secret: boolean }) {
  const [v, setV] = useState("");
  seen.push(v);
  return <UiInput uiKey="k" label="key" value={v} secret={secret} onInput={setV} />;
}
const win = window as any;
/** One composition as an input method writes it: keydowns (keyCode 229), the text in the field, its end. */
function compose(el: HTMLInputElement, keys: [string, boolean][], text: string) {
  const at = el.selectionStart ?? el.value.length, to = el.selectionEnd ?? at;
  el.dispatchEvent(new win.Event("compositionstart", { bubbles: true }));
  for (const [code, shift] of keys) el.dispatchEvent(new win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Process", code, shiftKey: shift, keyCode: 229, isComposing: true }));
  const set = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!;
  set.call(el, el.value.slice(0, at) + text + el.value.slice(to));
  el.setSelectionRange(at + text.length, at + text.length);
  el.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertCompositionText", data: text, isComposing: true }));
  el.dispatchEvent(Object.assign(new win.Event("compositionend", { bubbles: true }), { data: text }));
}

describe("Stage 11.1o: a secret UiInput takes the keys", () => {
  test("hidden or shown: the keys reach the field and the state; a plain field keeps Hangul", () => {
    const r = render(<Box secret />);
    const el = r.container.querySelector("input") as HTMLInputElement;
    act(() => compose(el, [["KeyS", false], ["KeyK", false]], "나"));
    expect([el.value, seen.at(-1), el.selectionStart]).toEqual(["sk", "sk", 2]);
    act(() => { fireEvent.click(r.container.querySelector(".ui-eye")!); });
    expect(el.type).toBe("text");
    act(() => compose(el, [["KeyQ", true]], "ㅃ"));
    expect([el.value, seen.at(-1)]).toEqual(["skQ", "skQ"]);
    r.unmount();
    const p = render(<Box secret={false} />);
    const plain = p.container.querySelector("input") as HTMLInputElement;
    act(() => compose(plain, [["KeyS", false], ["KeyK", false]], "나"));
    expect([plain.value, seen.at(-1)]).toEqual(["나", "나"]);
  });
});
