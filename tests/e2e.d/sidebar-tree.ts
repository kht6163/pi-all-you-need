// Stage 3.6g (D128): the Projects view draws its sessions as a tree. A project's header starts with its fold chevron and
// a folder in the project's color; each row of the group hangs under the chevron with a connector line (the row's
// ::before, css.d/session-tree.css: data-tree "t" ├ / "l" └), the last row's line stops at its middle, and the rows show
// no project square (the folder names the project). The view is back on Recent at the end.
import { expect } from "bun:test";
import { freshSession, newSession, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

// (Stage 6.8i) the header's geometry: the path on a line of its own under the name, from the folder to the row's end;
// a path too long for it shows its end (the first character cut, the last one inside), its text whole and in order
const LONG = "/home/someone/work/clients/acme/a-rather-long-folder-name/nova-intelli-web";
const HEAD_GEOMETRY = `(() => {
  let head = document.querySelector("#sessions .s-row.active"); while (head && !head.classList.contains("proj-head")) head = head.previousElementSibling;
  const path = head.querySelector(":scope > .proj-path"), bdi = path.querySelector("bdi"), text = bdi.firstChild;
  const keep = text.data; text.data = ${JSON.stringify(LONG)};
  const r = (n) => n.getBoundingClientRect(), p = r(path), name = r(head.querySelector(".proj-name")), folder = r(head.querySelector(".proj-folder"));
  const ends = head.querySelector(".proj-more") || head.querySelector(".proj-plus"), range = document.createRange();
  range.setStart(text, 0); range.setEnd(text, 1); const first = range.getBoundingClientRect();
  range.setStart(text, text.length - 1); range.setEnd(text, text.length); const last = range.getBoundingClientRect();
  const out = { below: p.top >= name.bottom - 1, left: Math.round(p.left + parseFloat(getComputedStyle(path).paddingLeft) - folder.left),
    across: p.right >= r(ends).right - 1, overflows: path.scrollWidth > path.clientWidth, firstCut: first.left < p.left,
    lastIn: last.right <= p.right + 1 && last.left >= p.left, whole: path.textContent === ${JSON.stringify(LONG)}, dir: bdi.dir,
    height: Math.round(r(head).height), line: getComputedStyle(path).backgroundImage.includes("linear-gradient") };
  text.data = keep;
  return out;
})()`;

export default [
  {
    name: "Projects view: the session rows hang under their project's chevron with tree lines (Stage 3.6g), in the order they were made (Stage 12.4e)",
    timeout: 40000,
    run: async (ctx) => {
      const { page } = ctx;
      // (Stage 12.4e, D636) two sessions of one project; a message to the older one puts it first in Recent (activity)
      // and moves nothing in the Projects view (the order they were made in, newest first)
      const older = await freshSession(ctx), newer = await newSession(ctx);
      const before = (a: string, b: string) => `(() => { const x = document.querySelector('#sessions .s-row[data-id="${a}"]'), y = document.querySelector('#sessions .s-row[data-id="${b}"]'); return !!x && !!y && !!(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING); })()`;
      await page.eval(`document.querySelector('#sessions .s-row[data-id="${older}"] a').click()`);
      await page.until(`location.hash === "#${older}" && document.querySelector('#sessions .s-row.active[data-id="${older}"]')`, "the older session open");
      await submit(page, "hello");
      await page.until(`!__piayn.busy && !__piayn.sending && ${before(older, newer)}`, "the answer; Recent lists the older session first", 15000);
      await page.eval(`document.querySelector('.seg-btn[data-side="projects"]').click()`);
      await page.until(`document.getElementById("sessions").dataset.grouped === "1" && document.querySelector("#sessions .s-row.active[data-tree]")`, "the Projects view with tree lines");
      try {
        expect(await page.eval<boolean>(before(newer, older))).toBe(true);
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
    },
  },
  {
    name: "Projects view: the header's path is a line of its own under the name and shows its end (Stage 6.8i)",
    run: async (ctx) => {
      const { page } = ctx;
      await page.eval(`document.querySelector('.seg-btn[data-side="projects"]').click()`);
      await page.until(`document.getElementById("sessions").dataset.grouped === "1" && document.querySelector("#sessions .s-row.active[data-tree]")`, "the Projects view");
      const want = { below: true, left: 0, across: true, overflows: true, firstCut: true, lastIn: true, whole: true, dir: "ltr", line: true };
      try {
        for (const size of [null, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }]) {
          if (size) await viewport(page, size, { until: `document.querySelector("#sessions .s-row.active[data-tree]")`, what: "the list at 390 px" });
          const m = await page.eval<Record<string, unknown>>(HEAD_GEOMETRY);
          expect([size ? 390 : "desktop", { ...m, height: undefined }]).toEqual([size ? 390 : "desktop", { ...want, height: undefined }]);
          // two lines, no more (Stage 10.6ae: 60 — headless Chrome matches (hover: none), whose buttons are 44 px: the name's line)
          expect(m.height as number).toBeLessThanOrEqual(60);
        }
      } finally {
        await viewport(page, null);
        await page.eval(`document.querySelector('.seg-btn[data-side="recent"]').click()`);
        await page.until(`document.getElementById("sessions").dataset.grouped === undefined`, "the Recent view again");
      }
    },
  },
] satisfies E2EStep[];
