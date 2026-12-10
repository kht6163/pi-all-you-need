// Stage 11.1o: a secret field takes the keys, not the Korean input method's letters. web/lib/ascii-keys.ts hangulKeys
// turns Hangul (syllables and compatibility jamo) into the two-set (두벌식) keys that typed it: ㅂ → q, ㅃ → Q, 안 → dks,
// ㅘ → hk, ㄺ → fr; everything else as it was. The field's side (asciiKeysOn) is tests/web-ssh.test.tsx and
// tests/web-ascii-keys.test.tsx. Run: bun run t tests/ui-ascii-keys.test.ts
import { describe, expect, test } from "bun:test";
import { hangulKeys } from "../web/lib/ascii-keys.ts";

describe("hangulKeys (Stage 11.1o)", () => {
  test("a jamo is its key; the shifted ones (ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ) its capital", () => {
    expect(hangulKeys("ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ")).toBe("qwertyuiop");
    expect(hangulKeys("ㅁㄴㅇㄹㅎㅗㅓㅏㅣ")).toBe("asdfghjkl");
    expect(hangulKeys("ㅋㅌㅊㅍㅠㅜㅡ")).toBe("zxcvbnm");
    expect(hangulKeys("ㅃㅉㄸㄲㅆㅒㅖ")).toBe("QWERTOP");
  });
  test("a compound vowel or final is its keys in order", () => {
    expect(hangulKeys("ㅘㅙㅚㅝㅞㅟㅢ")).toBe("hkhohlnjnpnlml");
    expect(hangulKeys("ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ")).toBe("rtswsgfrfafqftfxfvfgqt");
  });
  test("a syllable is its initial, vowel and final keys", () => {
    expect(hangulKeys("안녕")).toBe("dkssud");
    expect(hangulKeys("가")).toBe("rk");
    expect(hangulKeys("빠")).toBe("Qk");
    expect(hangulKeys("닭")).toBe("ekfr");
    expect(hangulKeys("왔")).toBe("dhkT");
    expect(hangulKeys("쀍")).toBe("Qnpfr");
    expect(hangulKeys("힣")).toBe("glg");
    expect(hangulKeys("ㅔㅁㄴㄴ1!")).toBe("pass1!");
  });
  test("ASCII and anything else stay as they were", () => {
    const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
    expect(hangulKeys(ascii)).toBe(ascii);
    expect(hangulKeys("")).toBe("");
    expect(hangulKeys("é漢字😀")).toBe("é漢字😀");
    expect(hangulKeys("a한b")).toBe("agksb");
  });
});
