// A session stream's hub that fails to open leaves no watch behind (Stage 4.9c; after pi-pocket (MIT) ca9fe5ac):
// src/durable-views.ts owning (a throw disposes the followed value: its watch stops), and src/session-hub.ts attach (in
// src/server.ts until Stage 9.0g), which
// builds its hub under it and lets a client that could not get its first state leave at once. Run:
//   bun test tests/hub-cleanup.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { follow, owning } from "../src/durable-views.ts";

/** A fake watch handle: counts its stops. */
const handle = () => {
  const h = { stops: 0, value: { n: 1 }, start(_l: any) {}, async stop() { h.stops++; } };
  return h;
};

describe("owning", () => {
  test("a throw disposes the followed value (its watch stops) and is thrown on; a success keeps it", async () => {
    const bad = handle();
    const fb = follow(bad);
    await expect(owning(fb, async () => { throw new Error("the head read failed"); })).rejects.toThrow("the head read failed");
    expect(bad.stops).toBe(1);
    const good = handle();
    const fg = follow(good);
    expect(await owning(fg, async () => "hub")).toBe("hub");
    expect(good.stops).toBe(0);
    fg.dispose();
    expect(good.stops).toBe(1);
  });
});

describe("session-hub.ts attach (source)", () => {
  const src = readFileSync(join(import.meta.dir, "..", "src", "session-hub.ts"), "utf8");
  const attach = src.slice(src.indexOf("async function attach("), src.indexOf("const hubStats ="));
  test("the hub is built under owning(view, ...) once its watch started", () => {
    expect(attach).toContain("const view = await viewState(conv, context);");
    expect(attach.indexOf("return owning(view, async () => {")).toBeGreaterThan(attach.indexOf("const view = await viewState(conv, context);"));
    expect(attach.indexOf("return owning(view, async () => {")).toBeLessThan(attach.indexOf("await headWithin(firstHead)"));
  });
  test("a client whose first state throws detaches (the last one disposes the hub's view)", () => {
    expect(attach).toMatch(/try \{\n\s+const \{ out, first \} = hubState\(hub, have, win\);[\s\S]*?\} catch \(e\) \{[\s\S]*?detach\(\);\n\s+throw e;\n\s+\}\n\s+return detach;/);
  });
});
