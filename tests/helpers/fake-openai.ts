// A fake OpenAI-compatible model server on 127.0.0.1 (Stage 4.7q, D229: the endpoint tests never reach the internet).
//   GET  /v1/models            the model list ({object: "list", data}); with `key`, 401 unless "authorization: Bearer <key>"
//   POST /v1/chat/completions  a streamed answer "fake reply: <the last user text>" (chat.completion.chunk events, [DONE])
//   GET  /redir/models         302 to another origin (never followed)
//   GET  /big/models           a 6 MiB body (over the discovery cap)
//   GET  /notjson/models       text that is not JSON
// `seen` records every request's method, path and authorization header (to check which key went where); `bodies` each
// chat request's JSON body (Stage 5.0e: what a model's meta sends, reasoning_effort, image parts). `failNext(message, n)`
// (Stage 9.6b): the next n chat requests stream an error event `data: {"error": {message, type: "upstream_error"}}`
// instead of the answer (a gateway whose upstream stream broke, pi #12605).
export type FakeOpenAI = { base: string; port: number; seen: { method: string; path: string; auth: string | null }[]; bodies: any[]; failNext: (message: string, n?: number) => void; stop: () => void };

export function fakeOpenAI(o: { key?: string; models?: unknown[] } = {}): FakeOpenAI {
  const seen: FakeOpenAI["seen"] = [];
  const bodies: any[] = [];
  const failing: string[] = [];
  const models = o.models ?? [{ id: "fake-small", object: "model", owned_by: "fake" }, { id: "fake-large", object: "model", max_model_len: 32768 }];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const auth = req.headers.get("authorization");
      seen.push({ method: req.method, path: url.pathname, auth });
      if (o.key && auth !== `Bearer ${o.key}`) return Response.json({ error: { message: "bad key" } }, { status: 401 });
      if (req.method === "GET" && url.pathname === "/v1/models") return Response.json({ object: "list", data: models });
      if (req.method === "GET" && url.pathname === "/redir/models") return new Response(null, { status: 302, headers: { location: "http://example.invalid/v1/models" } });
      if (req.method === "GET" && url.pathname === "/big/models") return new Response("x".repeat(6 * 1024 * 1024));
      if (req.method === "GET" && url.pathname === "/notjson/models") return new Response("hello, not json");
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        const body: any = await req.json().catch(() => ({}));
        bodies.push(body);
        const failure = failing.shift();
        if (failure !== undefined) {
          return new Response(`data: ${JSON.stringify({ error: { message: failure, type: "upstream_error" } })}\n\n`, { headers: { "content-type": "text/event-stream" } });
        }
        const last = [...(body.messages ?? [])].reverse().find((m: any) => m?.role === "user");
        const text = typeof last?.content === "string" ? last.content : (last?.content ?? []).map((p: any) => p?.text ?? "").join("");
        const chunk = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({ id: "fake-1", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
        const sse = chunk({ role: "assistant", content: "fake reply: " }, null) + chunk({ content: text }, null) + chunk({}, "stop")
          + `data: ${JSON.stringify({ id: "fake-1", object: "chat.completion.chunk", created: 1, model: body.model, choices: [], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\n` + "data: [DONE]\n\n";
        return new Response(sse, { headers: { "content-type": "text/event-stream" } });
      }
      return Response.json({ error: { message: "not found" } }, { status: 404 });
    },
  });
  const port = server.port!;
  const failNext = (message: string, n = 1) => { for (let i = 0; i < n; i++) failing.push(message); };
  return { base: `http://127.0.0.1:${port}`, port, seen, bodies, failNext, stop: () => server.stop(true) };
}
