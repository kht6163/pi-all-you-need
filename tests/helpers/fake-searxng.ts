// A fake SearXNG on 127.0.0.1 (Stage 12.4h, D637: web_search's tests never reach the internet or a real SearXNG).
//   GET /search?format=json&q=…   by `mode`: "ok" the `answer` JSON (default FAKE_RESULTS), "forbidden" 403 (json not in
//                                 search.formats), "badjson" text that is not JSON, "nolist" JSON without `results`,
//                                 "redirect" 302 to /elsewhere (never followed: `hits` shows it), "slow" an answer after
//                                 `slowMs`.
// `seen` records every request's path and query (to check what was sent).
export type FakeSearxngMode = "ok" | "forbidden" | "badjson" | "nolist" | "redirect" | "slow";
export type FakeSearxng = { base: string; port: number; mode: FakeSearxngMode; answer: unknown; slowMs: number; seen: { path: string; query: URLSearchParams; headers: Headers }[]; stop: () => Promise<void> };

/** SearXNG's JSON for a search: duplicate URLs (a trailing "/" and "#…" apart), a non-http URL, dates in a few forms. */
export const FAKE_RESULTS = {
  query: "zod union",
  number_of_results: 1240,
  results: [
    { title: "Discriminated unions | Zod", url: "https://zod.dev/api#discriminated-unions", content: "Zod's discriminated unions let you …", engine: "google", engines: ["google"], publishedDate: "2026-11-30T08:00:00" },
    { title: "Same page again", url: "https://zod.dev/api/", content: "dup", engines: ["duckduckgo"] },
    { title: "Zod API", url: "https://zod.dev/api", content: "dup without the slash", engines: ["brave", "google"] },
    { title: "A script", url: "javascript:alert(1)", content: "no", engines: ["google"] },
    { title: "A file", url: "ftp://files.example.com/zod.tgz", content: "no", engines: ["google"] },
    { title: "Unions — TypeScript", url: "https://www.typescriptlang.org/docs/handbook/unions.html", content: "A union type …", engine: "bing", publishedDate: "not a date" },
  ],
  answers: [],
  infoboxes: [],
  suggestions: ["zod discriminated union", "zod union type", "zod or", "zod enum"],
  corrections: [],
  unresponsive_engines: [["brave", "timeout"]],
};

export function fakeSearxng(): FakeSearxng {
  const f: FakeSearxng = {
    base: "", port: 0, mode: "ok", answer: FAKE_RESULTS, slowMs: 0, seen: [],
    stop: async () => { await server.stop(true); },
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      f.seen.push({ path: u.pathname, query: u.searchParams, headers: req.headers });
      if (u.pathname !== "/search") return new Response("not here", { status: 404 });
      switch (f.mode) {
        case "forbidden": return new Response("Forbidden", { status: 403 });
        case "badjson": return new Response("{ not json", { headers: { "content-type": "application/json" } });
        case "nolist": return Response.json({ query: "x" });
        case "redirect": return new Response(null, { status: 302, headers: { location: "/elsewhere" } });
        case "slow": await Bun.sleep(f.slowMs); return Response.json(f.answer);
        default: return Response.json(f.answer);
      }
    },
  });
  f.port = server.port as number;
  f.base = `http://127.0.0.1:${f.port}`;
  return f;
}
