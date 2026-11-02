// Stage 3.6g (D128): the Projects view draws its sessions as a tree. A project's header starts with its fold chevron and
// a folder in the project's color; each row of the group hangs under the chevron with a connector line (the row's
// ::before, css.d/session-tree.css: data-tree "t" ├ / "l" └), the last row's line stops at its middle, and the rows show
// no project square (the folder names the project). The view is back on Recent at the end.
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

export default [
  {
    name: "Projects view: the session rows hang under their project's chevron with tree lines (Stage 3.6g)",
    run: async (ctx) => {
      const { page } = ctx;
      await freshSession(ctx);
      await page.eval(`document.querySelector('.seg-btn[data-side="projects"]').click()`);
      await page.until(`document.getElementById("sessions").dataset.grouped === "1" && document.querySelector("#sessions .s-row.active[data-tree]")`, "the Projects view with tree lines");
      try {
        const m = await page.eval<{ first: string; children: string[]; foldX: number; lineX: number; lineW: number; img: string; sq: string; lastSize: string }>(`(() => {
          // the open session's project (the projects keep the order they were added in: Stage 4.7a, D218)
          let head = document.querySelector("#sessions .s-row.active"); while (head && !head.classList.contains("proj-head")) head = head.previousElementSibling;
          const fold = head.querySelector(".proj-fold"), f = fold.getBoundingClientRect();
          let row = head.nextElementSibling; while (row && !row.classList.contains("s-row")) row = row.nextElementSibling;
          const cs = getComputedStyle(row, "::before"), r = row.getBoundingClientRect();
          let last = row; for (let n = row.nextElementSibling; n && n.classList.contains("s-row"); n = n.nextElementSibling) if (!n.dataset.depth) last = n;
          const sq = row.querySelector(".s-line > .proj-sq");
          return { first: row.dataset.tree, children: [...head.children].map((c) => c.className.baseVal ?? c.className), foldX: Math.round(f.left + f.width / 2 - r.left),
            lineX: Math.round(parseFloat(cs.backgroundPositionX)), lineW: Math.round(parseFloat(cs.width)), img: cs.backgroundImage,
            sq: sq ? getComputedStyle(sq).display : "none", lastSize: getComputedStyle(last, "::before").backgroundSize };
        })()`);
        expect(["t", "l"]).toContain(m.first);
        expect(m.children[0]).toContain("proj-fold"); // the chevron first, then the label with the folder
        expect(m.img).toContain("linear-gradient");
        expect(Math.abs(m.lineX - m.foldX)).toBeLessThanOrEqual(1); // the line under the chevron
        expect(m.lineW).toBeGreaterThan(0);
        expect(m.sq).toBe("none");
        expect(m.lastSize.startsWith("1px 50%")).toBe(true); // └: the last row's line stops at its middle
        expect(await page.eval<string>(`document.querySelector("#sessions .proj-head .proj-folder").getAttribute("data-color") || ""`)).not.toBe("");
      } finally {
        await page.eval(`document.querySelector('.seg-btn[data-side="recent"]').click()`);
        await page.until(`document.getElementById("sessions").dataset.grouped === undefined`, "the Recent view again");
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
