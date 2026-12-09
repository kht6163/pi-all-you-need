// Stage 7.3a (D382): find in an empty session. A session with no message shows the empty view (data-view "empty"),
// which hides the log and the find bar with it (#find is a .view-chat part), so the session menu's Find opened a bar no
// one could see or type in (open, its field without the focus). Now find is not offered there: the open session's row
// menu has Find hidden and the launcher has no Find row, as Ctrl+F / ⌘F already leaves such a page to the browser's own
// find. Once the session has a message both offer it again, and Find shows the bar with the focus in its field.
import { expect } from "bun:test";
import { freshSession, layers, menuActs, submit, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const view = `document.documentElement.dataset.view`;
/** The open session's row menu (its ⋯), its history entry written; returns its entries as they show. */
async function rowMenu(ctx: E2ECtx, sid: string): Promise<string[]> {
  const { page } = ctx;
  await page.eval(`document.querySelector('#sessions .s-row[data-id="${sid}"] .s-more').click()`);
  await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the row's session menu");
  return await page.eval<string[]>(menuActs("session-menu"));
}
/** The launcher's rows' labels (opened from its button, closed again with Esc). */
async function launcherLabels(ctx: E2ECtx): Promise<string[]> {
  const { page } = ctx;
  await page.eval(`document.getElementById("launch-btn").click()`);
  await page.until(`!document.getElementById("launcher").hidden && ${layers(1)} && document.querySelector("#ln-list .ln-opt")`, "the launcher");
  const labels = await page.eval<string[]>(`[...document.querySelectorAll("#ln-list .ln-opt .ln-label")].map((n) => n.textContent)`);
  await page.key("Escape", "Escape", 27);
  await page.until(`document.getElementById("launcher").hidden && ${layers(0)}`, "the launcher closed");
  return labels;
}

export default [
  {
    name: "find-empty (Stage 7.3a, D382): an empty session offers no Find (its row menu, the launcher); once it has a message Find shows its bar with the focus in it",
    timeout: 30_000,
    async run(ctx: E2ECtx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const label = await tr(page, "find.open");
      await page.until(`${view} === "empty"`, "the empty view");
      const empty = await rowMenu(ctx, sid);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("session-menu").hidden && ${layers(0)}`, "the menu closed");
      expect(["the empty session's menu", empty.filter((a) => a.startsWith("find"))]).toEqual(["the empty session's menu", ["find:hidden"]]);
      expect(["the empty session's launcher", (await launcherLabels(ctx)).includes(label)]).toEqual(["the empty session's launcher", false]);
      // a message: the log shows, and with it find
      await submit(page, "hello find");
      await page.until(`${view} === "chat" && document.querySelector("#col .msg-assistant") && document.getElementById("stop").hidden`, "an answer");
      expect(["the launcher with a message", (await launcherLabels(ctx)).includes(label)]).toEqual(["the launcher with a message", true]);
      const chat = await rowMenu(ctx, sid);
      expect(["the menu with a message", chat.filter((a) => a.startsWith("find"))]).toEqual(["the menu with a message", ["find"]]);
      await page.eval(`document.querySelector('#session-menu [data-act="find"]').click()`);
      await page.until(`document.getElementById("session-menu").hidden && !document.getElementById("find").hidden && ${layers(1)}`, "the find bar open");
      // the bar shows (drawn, inside the screen) and its field has the focus
      expect(await page.eval<string>(`(() => { const r = document.getElementById("find").getBoundingClientRect(); return [r.height > 0 && r.top >= 0 && r.bottom <= innerHeight, document.activeElement === document.getElementById("find-q")].join(); })()`)).toBe("true,true");
      // (Stage 8.6i, the bar as React) an IME composing Korean in the box: Enter and Esc are the IME's (no move, the bar
      // stays), the composed text is whole; once committed, Enter searches (its count shows). (Stage 10.8h, FX4) waited
      // for, not read once: the composing text is typing too (the box's input), and Esc ends the composition with the box
      // empty again — under load more than FIND_DEBOUNCE (250 ms) apart, the composing text's search runs in between
      // ("no match"), and the empty box's, 250 ms later, clears the count
      await page.eval(`window.__findKeys = []; document.getElementById("find-q").addEventListener("keydown", (e) => __findKeys.push(e.key + ":" + e.isComposing))`);
      await page.send("Input.imeSetComposition", { text: "찾", selectionStart: 1, selectionEnd: 1 });
      await page.key("Enter", "Enter", 13);
      await page.key("Escape", "Escape", 27);
      await page.until(`__findKeys.length === 2`, "the keys while composing");
      await page.until(`!document.getElementById("find").hidden && document.getElementById("find-q").value === "" && document.getElementById("find-count").textContent === ""`, "the bar open, its box and count empty");
      expect(await page.eval<string[]>("__findKeys")).toEqual(["Enter:true", "Escape:true"]);
      await page.send("Input.insertText", { text: "찾기" });
      await page.until(`document.getElementById("find-q").value === "찾기"`, "the composed text whole");
      await page.key("Enter", "Enter", 13);
      await page.until(`document.getElementById("find-count").textContent !== "" && !document.getElementById("find").hidden`, "Enter searched once committed");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("find").hidden && ${layers(0)}`, "the find bar closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
