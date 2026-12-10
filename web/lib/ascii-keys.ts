// ---- a secret field takes the keys, not the Korean input method's letters (Stage 11.1o). A password is what the keys
// say: macOS turns the input method off in a real password field, but piayn's Mac keychain field is a text field masked
// by CSS (web/features/ssh/AskDialog.tsx: no password manager offers to save it, Stage 10.6v S2) and a field whose eye
// shows its value is a text field too: there the Korean input method composes, and the jamo bieup (U+3142) went in for the q pressed.
// hangulKeys(s) turns Hangul (the syllables U+AC00–U+D7A3 and the compatibility jamo U+3131–U+3163) into the two-set
// (dubeolsik) keys that type it — bieup U+3142 → q, ssangbieup U+3143 → Q, the syllable an U+C548 → dks, wa U+3158 → hk,
// rieul-giyeok U+313A → fr — and leaves everything else as it was.
// asciiKeysOn(input) puts that on a field: what an input method composed is turned into its keys once the composition
// ends (compositionend; never while it composes — a value changed under a composition doubles letters in Chrome), and a
// Hangul insertText outside a composition (some platforms) as it lands; only the range that came in, the caret kept
// after it. A capital comes from the keydowns the input method took (their `code` and Shift: Shift with mieum U+3141 is A) when they
// match the jamo's keys, else from the jamo (U+3143 is Q, U+3141 is a). A paste or a drop stays as it came (what the person
// chose to put there). The new value is set as the DOM's own and announced with an input event, so a React-controlled
// field's onChange takes it as typed.

const INITIAL = ["r", "R", "s", "e", "E", "f", "a", "q", "Q", "t", "T", "d", "w", "W", "c", "z", "x", "v", "g"];
const VOWEL = ["k", "o", "i", "O", "j", "p", "u", "P", "h", "hk", "ho", "hl", "y", "n", "nj", "np", "nl", "b", "m", "ml", "l"];
const FINAL = ["", "r", "R", "rt", "s", "sw", "sg", "e", "f", "fr", "fa", "fq", "ft", "fx", "fv", "fg", "a", "q", "qt", "t", "T", "d", "w", "c", "z", "x", "v", "g"];
/** The compatibility jamo U+3131 … U+314E (the consonants), then U+314F … U+3163 (the vowels): their keys. */
const JAMO = ["r", "R", "rt", "s", "sw", "sg", "e", "E", "f", "fr", "fa", "fq", "ft", "fx", "fv", "fg", "a", "q", "Q", "qt", "t", "T", "d", "w", "W", "c", "z", "x", "v", "g", ...VOWEL];

/** The two-set keys of the Hangul in `s` (everything else as it was). */
export function hangulKeys(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (c >= 0xac00 && c <= 0xd7a3) {
      const i = c - 0xac00;
      out += INITIAL[Math.floor(i / 588)]! + VOWEL[Math.floor((i % 588) / 28)]! + FINAL[i % 28]!;
    } else if (c >= 0x3131 && c <= 0x3163) out += JAMO[c - 0x3131]!;
    else out += ch;
  }
  return out;
}

const HANGUL = /[\uac00-\ud7a3\u3131-\u3163]/;
const valueSetter = (el: HTMLInputElement) => {
  for (let p = Object.getPrototypeOf(el); p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, "value");
    if (d && d.set) return d.set;
  }
  return null;
};

/**
 * Make `el` take the keys pressed with the Korean input method on (above). Returns what takes it off.
 */
export function asciiKeysOn(el: HTMLInputElement): () => void {
  /** The keys the input method took, oldest first (letter and Shift), not yet matched to what it wrote. */
  const taken: { k: string; shift: boolean }[] = [];
  let composing = false;
  /** `keys` with the capitals of the keydowns they match (all of them, from the oldest), else as they are. */
  const cased = (keys: string): string => {
    let out = "";
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!, t = taken[i];
      if (!t || t.k !== k.toLowerCase()) { taken.length = 0; return keys; }
      out += t.shift ? k.toUpperCase() : k;
    }
    taken.splice(0, keys.length);
    return out;
  };
  /** The text `data` that just came in, ending at the caret: its keys in its place. */
  const turn = (data: unknown) => {
    if (typeof data !== "string" || !data || !HANGUL.test(data)) return;
    const end = el.selectionEnd, v = el.value;
    if (end === null || end < data.length || v.slice(end - data.length, end) !== data) { taken.length = 0; return; }
    const keys = cased(hangulKeys(data)), at = end - data.length;
    const set = valueSetter(el);
    if (set) set.call(el, v.slice(0, at) + keys + v.slice(end));
    else el.value = v.slice(0, at) + keys + v.slice(end);
    el.setSelectionRange(at + keys.length, at + keys.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const onKey = (e: KeyboardEvent) => {
    const ime = e.isComposing || e.keyCode === 229 || (e.key.length === 1 && HANGUL.test(e.key));
    if (!ime) return;
    const m = /^Key([A-Z])$/.exec(e.code);
    if (m) taken.push({ k: m[1]!.toLowerCase(), shift: e.shiftKey });
    else if (e.key === "Backspace" && composing) taken.pop();
  };
  const onStart = () => { composing = true; };
  const onEnd = (e: Event) => { composing = false; turn((e as CompositionEvent).data); };
  const onInput = (e: Event) => {
    const ie = e as InputEvent;
    if (composing || ie.isComposing || typeof ie.inputType !== "string") return;
    // (a paste or a drop: as it came; a composition's commit is compositionend's)
    if (ie.inputType === "insertText" || ie.inputType === "insertFromComposition") turn(ie.data);
  };
  const onBlur = () => { taken.length = 0; composing = false; };
  el.addEventListener("keydown", onKey, true);
  el.addEventListener("compositionstart", onStart);
  el.addEventListener("compositionend", onEnd);
  el.addEventListener("input", onInput);
  el.addEventListener("blur", onBlur);
  return () => {
    el.removeEventListener("keydown", onKey, true);
    el.removeEventListener("compositionstart", onStart);
    el.removeEventListener("compositionend", onEnd);
    el.removeEventListener("input", onInput);
    el.removeEventListener("blur", onBlur);
  };
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { hangulKeys, asciiKeysOn });
}
