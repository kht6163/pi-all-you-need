// A remote project's row follows its host's last connection (Stage 10.6ao): a failed host's projects are listed with
// the failure's reason (ssh_<reason>, retry: a person may try again) until a connection works — past the backoff too,
// when no event tells a page to ask again (before, a row asked after the first 2 s read "available" with the host
// down). A new session there (the row's "+", POST /api/sessions) dials the host again, its backoff no bar: refused with
// the reason while it is still down, made once it is back. The routes' own check is the transport's as before (a
// request past the backoff dials: src/ssh/remote.ts check). The fake ssh only (sshEnv), the backoff short.
// Run:
//   bun run t tests/ssh-row.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
afterAll(async () => { await srv?.stop(); }); // (before the folder goes: the fake's master ends with the server's HOME)
const tmp = tmpHome("piayn-ssh-row-");
const home = join(tmp, "home");
let srv: Srv, c: Client, f: FakeSsh;
let hostId = "", pid = "";
const host = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId);
const row = async () => (await c.get("/api/projects")).j.projects.find((p: any) => p.id === pid);

beforeAll(async () => {
  f = fakeSsh(tmp, { config: `Host rowbox\n  HostName 192.0.2.91\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
  const root = join(f.remoteHome("192.0.2.91"), "proj");
  mkdirSync(root, { recursive: true });
  // (a stub server's first backoff, D412: short, so the test waits past it)
  srv = await startServer({ home, env: { ...sshEnv(f), PIAYN_SSH_BACKOFF_MS: "300" } });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
  const r = await c.post("/api/ssh/resolve", { dest: "rowbox" });
  const add = await c.post("/api/ssh/hosts", { dest: "rowbox", expect: r.j.hash });
  expect(add.status).toBe(201);
  hostId = add.j.id;
  await poll("the host ready", async () => (await host())?.state === "ready", { ms: 30_000 });
  const p = await c.post("/api/projects", { host: hostId, path: root });
  expect(p.status).toBe(201);
  pid = p.j.id;
}, 60_000);

describe("a failed host's project row", () => {
  test("keeps the failure's reason past the backoff (no event says it ran out), until a connection works", async () => {
    f.fail("unreachable");
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status.state).toBe("failed");
    const h = await host();
    expect([h.state, h.reason, h.retryAt - h.since]).toEqual(["failed", "unreachable", 300]);
    expect(await row()).toMatchObject({ available: false, reason: "ssh_unreachable", retry: true });
    while (Date.now() < h.retryAt + 150) await Bun.sleep(25);
    expect(await row()).toMatchObject({ available: false, reason: "ssh_unreachable", retry: true });
    expect((await host()).since).toBe(h.since); // (nothing dialled meanwhile: the row is the last connection's)
    f.fail("");
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status.state).toBe("ready");
    const back = await row();
    expect([back.available, back.reason, back.retry]).toEqual([true, undefined, undefined]);
  }, 30_000);

  test("a new session there dials the host again (its backoff no bar): refused with the reason while down, made once back", async () => {
    f.fail("unreachable");
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status.state).toBe("failed");
    let was = await host();
    for (let i = 0; i < 2; i++) {
      // (the second at once: inside the backoff the first one's failure started)
      const n = await c.post("/api/sessions", { projectId: pid });
      expect([n.status, n.j.code, n.j.params]).toEqual([409, "project_unavailable", { reason: "ssh_unreachable" }]);
      const now = await host();
      expect([now.state, now.since > was.since]).toEqual(["failed", true]);
      was = now;
    }
    expect(await row()).toMatchObject({ available: false, reason: "ssh_unreachable", retry: true });
    f.fail("");
    const made = await c.post("/api/sessions", { projectId: pid });
    expect(made.status).toBe(201);
    expect((await host()).state).toBe("ready");
    expect(await row()).toMatchObject({ available: true });
  }, 30_000);
});
