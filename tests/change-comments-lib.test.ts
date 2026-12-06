// Stage 9.9g (D479-D480; design 9.8 §6.3c-d): web/lib/change-comments.ts, the line comments' pure half — a comment
// anchored again on the file's diff now (the same place, moved, stale) and the one message "Send n comments" sends (its
// fixed form: path:line, the line in a fence longer than its longest backtick run, the comment; ordered by path, line).
// No happy-dom. The UI: tests/web-change-comments.test.tsx; Chrome: tests/e2e.d/change-comments.ts.
// Run: bun run t tests/change-comments-lib.test.ts
import { describe, expect, test } from "bun:test";
import { anchorComment, commentFence, commentsMessage, diffLinesOf, sentQuote, sortComments, visibleText, COMMENTS_MESSAGE_MAX, type CommentItem } from "../web/lib/change-comments.ts";
import { changeHunks } from "../web/lib/core-pane.ts";

const item = (o: Partial<CommentItem>): CommentItem => ({ id: 1, path: "src/a.ts", side: "new", line: 2, quote: "two", text: "fix it", createdAt: 0, ...o });
const DIFF = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,4 @@\n one\n-old two\n+two\n+three\n four\n";
const lines = diffLinesOf(changeHunks(DIFF));

describe("anchorComment", () => {
  test("the diff's lines: numbered, no meta; their side and the side's number", () => {
    expect(lines.map((l) => [l.t, l.o, l.n, l.s])).toEqual([["ctx", 1, 1, "one"], ["del", 2, undefined, "old two"], ["add", undefined, 2, "two"], ["add", undefined, 3, "three"], ["ctx", 3, 4, "four"]]);
  });

  test("the same side, the same number, the same words: here; an old-side one on its deleted line", () => {
    expect(anchorComment(item({}), lines)).toEqual({ at: "here", line: 2 });
    expect(anchorComment(item({ side: "old", line: 2, quote: "old two" }), lines)).toEqual({ at: "here", line: 2 });
    expect(anchorComment(item({ line: 4, quote: "four" }), lines)).toEqual({ at: "here", line: 4 });
  });

  test("the words elsewhere on its side: moved to the nearest (within 200 lines); else stale; the other side's words never", () => {
    expect(anchorComment(item({ line: 9, quote: "three" }), lines)).toEqual({ at: "moved", line: 3 });
    expect(anchorComment(item({ line: 1, quote: "four" }), lines)).toEqual({ at: "moved", line: 4 });
    expect(anchorComment(item({ line: 2, quote: "old two" }), lines)).toEqual({ at: "stale" });
    expect(anchorComment(item({ side: "old", line: 9, quote: "two" }), lines)).toEqual({ at: "stale" });
    expect(anchorComment(item({ line: 204, quote: "four" }), lines)).toEqual({ at: "moved", line: 4 });
    expect(anchorComment(item({ line: 205, quote: "four" }), lines)).toEqual({ at: "stale" });
    expect(anchorComment(item({ quote: "gone" }), [])).toEqual({ at: "stale" });
    // two equal lines: the nearer one; a tie: the earlier
    const twice = diffLinesOf(changeHunks("--- a/x\n+++ b/x\n@@ -1,0 +1,5 @@\n+x\n+y\n+z\n+y\n+w\n"));
    expect([anchorComment(item({ line: 5, quote: "y" }), twice), anchorComment(item({ line: 3, quote: "y" }), twice)]).toEqual([{ at: "moved", line: 4 }, { at: "moved", line: 2 }]);
  });

  test("(9.9g-3) a quote with ESC/bidi/zero-width is sent in its visible form and still anchors", () => {
    // what the server refuses in a quote (SR2 S4): control characters but tab and CR, bidi and zero-width marks
    const HIDDEN = /(?![\t\r])\p{Cc}|[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
    const raw = "say \u001b[31mhi\u001b[0m\u202e\u200b\u2066x\u0085\u007f\tend";
    const q = sentQuote(raw);
    expect(q).toBe("say ␛[31mhi␛[0m⟨U+202E⟩⟨U+200B⟩⟨U+2066⟩x⟨U+0085⟩␡\tend");
    expect(sentQuote("crlf\r")).toBe("crlf\r"); // tab and CR are a diff line's own
    expect(HIDDEN.test(q)).toBe(false);
    expect([sentQuote(q), sentQuote("plain `line`")]).toEqual([q, "plain `line`"]); // a visible form stays; a plain line is itself
    // the server's 1000 code points: a longer (or longer once visible) line is cut, the same way each time
    const long = sentQuote("\u202e".repeat(300));
    expect([[...long].length, long.endsWith("…"), sentQuote("a".repeat(1000)), [...sentQuote("😀".repeat(1001))].length]).toEqual([1000, true, "a".repeat(1000), 1000]);
    // the diff shows the raw line; the comment keeps the visible one: here, moved, and the message's line is the same
    const hid = diffLinesOf(changeHunks(`--- a/x\n+++ b/x\n@@ -1,0 +1,3 @@\n+top\n+${raw}\n+bottom\n`));
    expect(anchorComment(item({ line: 2, quote: q }), hid)).toEqual({ at: "here", line: 2 });
    expect(anchorComment(item({ line: 30, quote: q }), hid)).toEqual({ at: "moved", line: 2 });
    expect(anchorComment(item({ line: 1, quote: sentQuote(raw.repeat(80)) }), diffLinesOf(changeHunks(`--- a/x\n+++ b/x\n@@ -1,0 +1,1 @@\n+${raw.repeat(80)}\n`)))).toEqual({ at: "here", line: 1 });
    // a comment kept before this change (its quote as the diff had it, no hidden characters) anchors as before
    expect(anchorComment(item({ line: 1, quote: "top" }), hid)).toEqual({ at: "here", line: 1 });
  });
});

describe("commentsMessage", () => {
  const words = { head: (n: number) => `Comments on the changes, ${n} (the uncommitted diff):`, removed: "(a removed line, its number before)", gone: "(this line is no longer in the diff)" };

  test("the fence: longer than the line's longest run of backticks, at least three", () => {
    expect([commentFence("a"), commentFence("x ``` y"), commentFence("````"), commentFence("`a` ``b``")]).toEqual(["```", "````", "`````", "```"]);
  });

  test("its fixed form: the head, then each comment — path:line, the line fenced, the words as they are; by path, then line", () => {
    const items = [
      item({ id: 3, path: "src/b.ts", line: 7, quote: "let a = `x`;", text: "rename a" }),
      item({ id: 1, path: "src/a.ts", line: 9, quote: "three", text: "Use `refine`.\nBoth fields." }),
      item({ id: 2, path: "src/a.ts", side: "old", line: 2, quote: "old two", text: "keep this" }),
      item({ id: 4, path: "src/a.ts", line: 40, quote: "gone line", text: "and this" }),
    ];
    const anchors = new Map([[1, { at: "moved" as const, line: 3 }], [2, { at: "here" as const, line: 2 }], [4, { at: "stale" as const }]]);
    expect(commentsMessage(items, anchors, words)).toBe([
      "Comments on the changes, 4 (the uncommitted diff):",
      "",
      "src/a.ts:2 (a removed line, its number before)", "```", "old two", "```", "keep this",
      "",
      "src/a.ts:3", "```", "three", "```", "Use `refine`.\nBoth fields.",
      "",
      "src/a.ts (this line is no longer in the diff)", "```", "gone line", "```", "and this",
      "",
      "src/b.ts:7", "```", "let a = `x`;", "```", "rename a",
    ].join("\n"));
    // a fence longer than the line's backticks; an empty line still fenced
    expect(commentsMessage([item({ quote: "a ``` b", text: "t" }), item({ id: 2, line: 3, quote: "", text: "u" })], new Map(), words)).toBe(
      ["Comments on the changes, 2 (the uncommitted diff):", "", "src/a.ts:2", "````", "a ``` b", "````", "t", "", "src/a.ts:3", "```", "", "```", "u"].join("\n"));
  });

  test("(SR2 S4) control characters, bidi and zero-width marks as visible signs in the path, the line and the words; tab and line ends kept", () => {
    expect(visibleText("a\u001b[31mb\tc\r\nd\u007f\u202ee\u200bf\u0085")).toBe("a␛[31mb\tc\r\nd␡⟨U+202E⟩e⟨U+200B⟩f⟨U+0085⟩");
    expect(commentsMessage([item({ path: "x\u202e.ts", quote: "q\u001b\u0000", text: "t\u2066\nu" })], new Map(), words)).toBe(
      ["Comments on the changes, 1 (the uncommitted diff):", "", "x⟨U+202E⟩.ts:2", "```", "q␛␀", "```", "t⟨U+2066⟩\nu"].join("\n"));
  });

  test("sortComments: path, then the anchored line (stale last in its file), then id; the message's limit", () => {
    const a = [item({ id: 5, path: "b", line: 1 }), item({ id: 2, path: "a", line: 9 }), item({ id: 1, path: "a", line: 9 }), item({ id: 3, path: "a", line: 1 })];
    expect(sortComments(a, new Map([[3, { at: "stale" as const }]])).map((c) => c.id)).toEqual([1, 2, 3, 5]);
    expect(COMMENTS_MESSAGE_MAX).toBe(200_000);
  });
});
