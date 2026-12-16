import { expect, test } from "bun:test";
import { slug } from "../src/slug.ts";

test("words", () => expect(slug("Hello World")).toBe("hello-world"));
test("punctuation", () => expect(slug("Hello, World!")).toBe("hello-world"));
