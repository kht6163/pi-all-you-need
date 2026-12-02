// The session folder's paths (Stage 5.5m, review S3's path mapping): a host realpath under the project root mapped
// onto the root as the backend spells it (src/path-flavor.ts mapInto: files, tree, view, the agent's tool env,
// project-runner's cwd; the POSIX branch's node:path relative / join were the same functions as POSIX_PATHS's), and
// the confinement view and tree shared (src/view.ts confinedPath): each keeps its own refusals (ViewError "path outside
// the project" / "no such file or folder", TreeError "path outside the session folder" / "no such folder"). It runs
// both through a fake backend (a root with a link out, a file, a folder) and passes on the code before this change too.
import { describe, expect, test } from "bun:test";
import { mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { localLocate } from "../src/project-runner.ts";
import { POSIX_PATHS, WIN32_PATHS } from "../src/path-flavor.ts";
import { listTree } from "../src/tree.ts";
import { viewFile } from "../src/view.ts";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-pathmap-");
const R = join(tmp, "proj");
mkdirSync(join(R, "sub", "deep"), { recursive: true });
writeFileSync(join(R, "sub", "a.txt"), "a\n");
symlinkSync(tmp, join(R, "out"));
const calls: string[] = [];
/** A backend that locates through the real confiner and answers the helper's calls by path (records them). */
const runner = (gone = false) => ({
  locate: async (o: { cwd?: string; tilde?: boolean }) => { if (gone) throw new Error("root_missing"); return localLocate(R, o); },
  fs: {
    call: async (op: string, args: any[]) => {
      calls.push(`${op} ${relative(R, args[0]) || "."}`);
      if (op === "fileInfo") { try { const st = statSync(args[0]); return { ok: true, value: { kind: st.isDirectory() ? "directory" : "file", size: st.size } }; } catch { return { ok: false, error: { code: "not_found" } }; } }
      if (op === "listDir") return { ok: true, value: [] };
      if (op === "readBinaryFile" || op === "readFile") return { ok: true, value: new TextEncoder().encode("a\n") };
      return { ok: false };
    },
  },
}) as any;
const outcome = async (p: Promise<any>) => { try { const v = await p; return { ok: v.display ?? v.path ?? "ok" }; } catch (e: any) { return { status: e.status, code: e.code, message: e.message }; } };

describe("path mapping and confinement", () => {
  test("tree and view: the same refusals as before, each its own words", async () => {
    const got: Record<string, unknown> = {};
    for (const [name, path, gone] of [["root", "", false], ["sub", "sub", false], ["link out", "out", false], ["dot dot", "..", false], ["missing", "nope", false], ["gone", "", true]] as const) {
      got[`tree ${name}`] = await outcome(listTree({ runner: runner(gone), root: R }, path));
      got[`view ${name}`] = await outcome(viewFile({ runner: runner(gone), root: R }, path));
    }
    // a session folder below the root: tree refuses the rest of the project, view does not
    got["tree above the session"] = await outcome(listTree({ runner: runner(), root: R, cwd: join(R, "sub") }, ".."));
    got["view above the session"] = await outcome(viewFile({ runner: runner(), root: R, cwd: join(R, "sub") }, ".."));
    got["tree deep"] = await outcome(listTree({ runner: runner(), root: R, cwd: join(R, "sub") }, "deep"));
    expect(got).toEqual({
      "tree root": { ok: "" }, "view root": { ok: "." },
      "tree sub": { ok: "sub" }, "view sub": { ok: "sub" },
      "tree link out": { status: 403, code: "outside_project", message: "path outside the session folder" },
      "view link out": { status: 403, code: "outside_project", message: "path outside the project" },
      "tree dot dot": { status: 403, code: "outside_project", message: "path outside the session folder" },
      "view dot dot": { status: 403, code: "outside_project", message: "path outside the project" },
      "tree missing": { status: 404, code: "no_such_file", message: "no such folder" },
      "view missing": { status: 404, code: "no_such_file", message: "no such file or folder" },
      "tree gone": { status: 404, code: "no_such_file", message: "the project folder is gone" },
      "view gone": { status: 404, code: "no_such_file", message: "the project folder is gone" },
      "tree above the session": { status: 403, code: "outside_project", message: "path outside the session folder" },
      "view above the session": { ok: ".." },
      "tree deep": { ok: "deep" },
    });
    // the helper got the mapped paths (the root as given, below it the relative part)
    expect(calls).toContain("fileInfo sub/deep");
    expect(calls).toContain("listDir sub");
  });

  test("the mapping's POSIX branch was POSIX_PATHS's functions", () => {
    for (const [a, b] of [["/r", "/r"], ["/r", "/r/x/y"], ["/r/", "/r/x"], ["/r", "/q/x"]]) {
      expect([POSIX_PATHS.relative(a, b), POSIX_PATHS.join("/root", "x")]).toEqual([relative(a, b), join("/root", "x")]);
      expect(POSIX_PATHS.rel(a, b)).toBe(relative(a, b));
    }
    expect(WIN32_PATHS.rel("C:\\r", "C:\\r\\x\\y")).toBe("x/y");
  });
});
