import { expect, test } from "bun:test";
import { average, clamp, percent } from "../src/num.ts";

test("clamp", () => { expect(clamp(-1, 0, 3)).toBe(0); expect(clamp(2, 0, 3)).toBe(2); });
test("percent", () => { expect(percent(50, 100)).toBe(50); expect(percent(150, 100)).toBe(100); });
test("average", () => expect(average([2, 4])).toBe(3));
