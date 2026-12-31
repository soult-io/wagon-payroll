/** What a reader can see: contrast and small screens (PAY-304 item 3). */

import { expect, type Locator, type Page } from "@playwright/test";

/** What can be seen of `text` in `el`; the W-2 list holds a second, hidden copy of a row's texts for other widths. */
export const shownText = (el: Locator, text: string | RegExp, exact = false): Locator =>
  el.getByText(text, { exact }).filter({ visible: true });

/** The lowest contrast of any text and any list bullet in `el` with what is behind it (WCAG 2, relative luminance). */
export async function lowestContrast(el: Locator): Promise<number> {
  return el.evaluate((root) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no canvas");
    /** The colours painted over each other on white, as the browser mixes them. */
    const painted = (colours: string[]): number => {
      for (const c of ["#fff", ...colours]) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      const [r = 0, g = 0, b = 0] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratios: number[] = [];
    // A bullet has the colour of its item, whatever the paragraphs in it have.
    const coloured = new Set<Element>(Array.from(root.querySelectorAll("li")));
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement && node.textContent?.trim()) coloured.add(node.parentElement);
    }
    for (const parent of coloured) {
      const behind: string[] = [];
      for (let e: Element | null = parent; e; e = e.parentElement) {
        behind.unshift(getComputedStyle(e).backgroundColor);
      }
      const back = painted(behind);
      const text = painted([...behind, getComputedStyle(parent).color]);
      ratios.push((Math.max(back, text) + 0.05) / (Math.min(back, text) + 0.05));
    }
    if (ratios.length === 0) throw new Error("no text");
    return Math.min(...ratios);
  });
}

/** All of `el` is on the screen from left to right, and none of its text is cut off. */
export async function fits(page: Page, el: Locator, width: number): Promise<void> {
  const box = await el.boundingBox();
  if (!box) throw new Error("not shown");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  const cut = await el.evaluate((node) =>
    [node, ...Array.from(node.querySelectorAll("*"))]
      .filter(
        (e) =>
          getComputedStyle(e).display !== "inline" &&
          e.clientWidth > 1 && // text only for a screen reader
          e.scrollWidth > e.clientWidth + 1,
      )
      .map(
        (e) =>
          `${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""} ${e.scrollWidth} in ${e.clientWidth} px: ${(e.textContent ?? "").trim().slice(0, 60)}`,
      ),
  );
  expect(cut, "wider than their box").toEqual([]);
  expect(
    await page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      return scrollWidth - clientWidth;
    }),
    "the page doesn't scroll sideways",
  ).toBeLessThanOrEqual(0);
}
