// Pathological inputs for the code highlighter (public/lib.js highlight): each would backtrack or rescan in a careless
// pattern. tests/unit-ui-lib.test.ts checks they round-trip; tests/timing.serial.test.ts bounds their time (Stage 4.7y:
// moved there from the unit test, whose wall-clock total of 200 ms failed once at 228 ms under other worktrees' load).
export const HIGHLIGHT_PATHOLOGICAL: [string, string][] = [
  ["js", '"'.repeat(20000)], ["js", "/*".repeat(10000)], ["js", "`".repeat(20000)], ["py", "'''".repeat(6666)],
  ["html", "<".repeat(20000)], ["html", "<a ".repeat(6666)], ["html", '<a "'.repeat(5000)], ["js", "9".repeat(20000)], ["js", "1.".repeat(10000)],
  ["yaml", "a:".repeat(10000)], ["yaml", "a".repeat(19999) + ":"], ["yaml", ("a " + "b".repeat(50) + "\n").repeat(300)], ["yaml", "$".repeat(20000)],
  ["yaml", "a b c d e f\n".repeat(999)], ["sh", "$".repeat(20000)], ["sh", "${".repeat(10000)], ["rust", "'".repeat(20000)],
  ["css", "{".repeat(10000) + "a".repeat(10000)], ["css", "#".repeat(20000)], ["sql", "'".repeat(20000)], ["diff", "\n".repeat(999)],
  ["json", '"a"' + " ".repeat(19990) + "x"], ["json", ('"a"' + " ".repeat(100)).repeat(190)], ["js", "a".repeat(20000)], ["py", "#".repeat(20000)],
  // Stage 2.5p languages: line-start scans (C preprocessor, toml keys / tables, makefile targets) stop at the line's end
  ["c", "#".repeat(20000)], ["c", ("#" + "a".repeat(18) + "\n").repeat(999)], ["toml", "[".repeat(20000)], ["toml", ("[" + "a".repeat(18) + "\n").repeat(999)], ["toml", "a".repeat(19999) + "="],
  ["toml", ("a b ".repeat(4) + "\n").repeat(999)], ["toml", "'".repeat(20000)], ["makefile", "$(".repeat(10000)], ["makefile", "${".repeat(10000)], ["makefile", "a:".repeat(10000)],
  ["makefile", ("a b ".repeat(4) + "\n").repeat(999)], ["makefile", "\t".repeat(19999) + "a"], ["makefile", ("\t".repeat(18) + "a\n").repeat(999)], ["lua", "--[[".repeat(5000)],
  ["lua", "[[".repeat(10000)], ["lua", "-".repeat(20000)], ["dockerfile", "$".repeat(20000)], ["php", "$".repeat(20000)], ["ruby", "@".repeat(20000)],
  ["swift", '"""'.repeat(6666)], ["kotlin", "@".repeat(20000)], ["java", '"'.repeat(20000)],
];
