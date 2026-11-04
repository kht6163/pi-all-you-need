// Pathological inputs for the markdown renderer (public/lib.js renderMarkdown, with lib.d/math.js's math scan): each
// would backtrack or rescan in a careless pattern or loop. The unit tests (tests/unit-ui-lib.test.ts, tests/render.test.ts)
// check what each renders to; tests/timing.serial.test.ts bounds their time (Stage 4.8g: moved there from the unit
// tests, whose wall-clock bounds of 500 ms each failed once at 749 ms — "2.0c tables stay linear", 100K rows — under
// other worktrees' load). Built on demand: some are megabytes.
export const MD_LINEAR: Record<string, () => string> = {
  // 2.0b R1: closers after a URL, unclosed link brackets
  "parens after a URL": () => "see https://example.com/a" + ")".repeat(80000),
  "[ x 400K": () => "[".repeat(400000),
  "[ x 200K then a link": () => "[".repeat(200000) + "x](https://e.example/)",
  // 2.0c: tables
  "a table of 100K rows": () => "| a | b |\n|---|---|\n" + Array.from({ length: 100000 }, (_, i) => `| ${i} | x |`).join("\n"),
  "1 MiB of pipes": () => "|".repeat(1 << 20),
  "1 MiB of pipes, a delimiter row": () => "|".repeat(1 << 20) + "\n|---|---|",
  "a header, a delimiter, 1 MiB of pipes": () => "| a | b |\n|---|---|\n" + "|".repeat(1 << 20),
  "1 MiB of pipes, 1 MiB of |-": () => "|".repeat(1 << 20) + "\n" + "|-".repeat(1 << 19),
  "50K |/- lines without a delimiter": () => Array.from({ length: 50000 }, (_, i) => (i % 2 ? "|-|-|-|-|x" : "| a | b | c |")).join("\n"),
  "50K -|/||| lines": () => Array.from({ length: 50000 }, (_, i) => (i % 2 ? "-|-|-|- -x" : "|||||||||")).join("\n"),
  // 2.0c: bare URLs
  "a 200K-character bare URL": () => "x https://e.example/" + "a".repeat(200000) + " y",
  "300 long bare URLs, 100K schemes": () => ("https://" + "b".repeat(3000) + " ").repeat(300) + "http://".repeat(100000),
  // 4.7p: the math scan (render.test.ts)
  "\\( x 200K": () => "\\(".repeat(200_000),
  "\\[a x 100K": () => "\\[a ".repeat(100_000),
  "$5 x 200K": () => "$5 ".repeat(200_000),
  "$a x 200K": () => "$a".repeat(200_000),
  "$$a$ x 50K": () => "$$a$".repeat(50_000),
};
