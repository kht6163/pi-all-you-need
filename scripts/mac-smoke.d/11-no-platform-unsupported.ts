// 11 (Stage 10.5 stage 2-3, design stage-2-3.md §5): no switch says `unsupported` any more (GET /api/extensions), and
// turning mcp on is 200 (it was 409 platform_unsupported on macOS).
import { get, must, post, serve, type Step } from "./_lib.ts";

export default {
  n: 11, name: "no-platform-unsupported", limitMs: 60_000,
  async run() {
    await serve();
    const l = await get("/api/extensions");
    must(l.status === 200 && Array.isArray(l.j.extensions), `GET /api/extensions ${l.status}`);
    const bad = l.j.extensions.filter((e: any) => "unsupported" in e || e.code === "platform_unsupported").map((e: any) => e.id);
    must(bad.length === 0, `switches still unsupported here: ${bad.join(", ")}`);
    const r = await post("/api/extensions", { id: "mcp", on: true });
    must(r.status === 200, `mcp switch: ${r.status} ${r.t.slice(0, 200)}`);
    await post("/api/extensions", { id: "mcp", on: false });
    return `${l.j.extensions.length} switches`;
  },
} satisfies Step;
