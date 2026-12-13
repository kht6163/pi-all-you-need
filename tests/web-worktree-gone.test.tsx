// The gone worktree folder's banner and pill (Stage 11.9w, D605; web/features/worktree-gone, web/core/topbar.ts): while
// the open session's state says worktree.gone, the card says what is left of its branch and posts the way on the person
// picks ({action: "remake" | "detach"}); a refusal shows its text in the card; the branch pill shows the branch dimmed
// and struck and opens no branch picker. The server side: tests/worktree-gone.test.ts. Run:
//   bun run t tests/web-worktree-gone.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render } = W;
const { GoneBanner } = await import("../web/features/worktree-gone/Banner.tsx");
const { setApi } = await import("../web/core/api.ts");
const T = await import("../web/core/topbar.ts");
const { Pills } = await import("../web/features/topbar/Topbar.tsx");
const { stores } = await import("../web/core/store.ts");
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;

type Call = { path: string; body: any };
let calls: Call[] = [];
let refuse: Error | null = null;
let did: string[] = [];
beforeEach(() => {
  document.body.innerHTML = ""; calls = []; refuse = null; did = [];
  setPage({ dropWorktree: (id: string) => did.push(`drop ${id}`), renderSessions: () => did.push("render") } as any);
  setApi(async (path, init) => { calls.push({ path, body: JSON.parse(String(init?.body ?? "null")) }); if (refuse) throw refuse; return { ok: true }; });
});
afterAll(() => { setApi(null); setPage(null); T.setPageTopbar(undefined); });

describe("the gone folder's banner", () => {
  test("a kept branch with commits of its own: the words, [Make it again (branch)] posts remake, [Continue without a worktree] detach", async () => {
    render(<GoneBanner sid="28" gone={{ path: ".piayn/worktrees/28", branch: "piayn/28", left: "kept", unique: 2 }} />);
    const card = document.querySelector(".wt-gone") as HTMLElement;
    expect([card.getAttribute("role"), $("wt-gone-t").textContent]).toEqual(["alert", tt("worktree.gone.title")]);
    expect(card.querySelector(".wt-gone-sub")!.textContent).toBe(`.piayn/worktrees/28 · ${tt("worktree.gone.keptOwn", { branch: "piayn/28", count: 2 })} ${tt("worktree.gone.lost")}`);
    expect([$("wt-gone-remake").textContent, $("wt-gone-detach").textContent, ($("wt-gone-remake") as HTMLButtonElement).disabled]).toEqual([tt("worktree.gone.remake", { branch: "piayn/28" }), tt("worktree.gone.detach"), false]);
    await act(async () => { $("wt-gone-remake").click(); });
    await act(async () => { $("wt-gone-detach").click(); });
    expect(calls).toEqual([{ path: "/api/sessions/28/worktree", body: { action: "remake" } }, { path: "/api/sessions/28/worktree", body: { action: "detach" } }]);
    expect(did).toEqual(["render", "drop 28", "render"]); // (the list row again; a detach drops the session's worktree there)
  });

  test("no branch: a new one; another worktree has it: no remake; a refusal says why in the card", async () => {
    const r = render(<GoneBanner sid="7" gone={{ path: ".piayn/worktrees/7", branch: "piayn/7", left: "missing" }} />);
    expect([$("wt-gone-remake").textContent, document.querySelector(".wt-gone-sub")!.textContent!.includes(tt("worktree.gone.missing", { branch: "piayn/7" }))]).toEqual([tt("worktree.gone.makeNew"), true]);
    refuse = Object.assign(new Error("x"), { code: "worktree_not_gone" });
    await act(async () => { $("wt-gone-remake").click(); });
    expect(document.querySelector(".wt-gone-err")!.textContent).toBe(tt("err.worktree_not_gone"));
    r.unmount();
    render(<GoneBanner sid="7" gone={{ path: ".piayn/worktrees/7", branch: "piayn/7", left: "in_use" }} />);
    expect([($("wt-gone-remake") as HTMLButtonElement).disabled, ($("wt-gone-detach") as HTMLButtonElement).disabled]).toEqual([true, false]);
  });
});

describe("the branch pill of a gone folder", () => {
  test("its branch, dimmed and struck (class gone), titled; no branch picker", () => {
    setPage(null);
    const st = { sid: "28" as string | null, last: { worktreeGone: { path: ".piayn/worktrees/28", branch: "piayn/28", left: "kept" } } as any };
    const bar = T.createTopbar(stores().topbar, {
      current: () => st.sid, entry: () => ({ id: "28", worktree: { branch: "piayn/28" } }), lastState: () => st.last, setLastState: (s) => { st.last = s; },
      extraTitle: () => undefined, worktree: () => undefined, preparing: () => false, projectId: () => null, project: () => undefined, lastModel: () => "", t: tt,
    });
    render(<span id="tb-pills"><Pills /></span>);
    act(() => bar.sync());
    expect([$("wt-pill").hidden, $("wt-pill").classList.contains("gone"), $("wt-branch").textContent, $("wt-pill").title, bar.branchPickable()]).toEqual([false, true, "piayn/28", tt("worktree.gone.title"), false]);
    act(() => bar.sync({ branch: "piayn/28", worktree: { branch: "piayn/28" } }));
    expect([$("wt-pill").classList.contains("gone"), bar.branchPickable()]).toEqual([false, true]);
  });
});
