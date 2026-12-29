import { expect, type Page } from "@playwright/test";
import { join } from "node:path";

export const layouts = [320, 375, 390, 640, 768, 1024, 1280, 1366, 1440, 1920];
export async function prepareLayout(page: Page, width: number, language: string) {
  await page.setViewportSize({width, height: width === 640 ? 400 : width < 768 ? 780 : 900});
  await page.addInitScript(lang => {
    localStorage.setItem("proovra-locale", lang);
    localStorage.setItem("proovra-locale-mode", "manual");
  }, language);
}
export async function inspectLayout(page: Page, name: string, controls: string) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const folder = process.env.PROOVRA_DE_GALLERY;
  if (folder) await page.screenshot({path: join(folder, name + ".png"), animations:"disabled", fullPage: !name.endsWith("-open")});
  const result = await page.evaluate(selector => {
    const issues: string[] = [];
    const excess = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth;
    if (excess > 2) issues.push("page overflow " + excess);
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    let visible = 0;
    for (const el of nodes) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden") continue;
      visible++;
      const css = getComputedStyle(el);
      const clipped = (el.scrollWidth > el.clientWidth + 2 && /hidden|clip/.test(css.overflowX)) ||
        (el.scrollHeight > el.clientHeight + 2 && /hidden|clip/.test(css.overflowY));
      const outside = el.matches('[role="listbox"]') && (box.left < -2 || box.right > innerWidth + 2);
      if (clipped || outside) issues.push(el.className + " " + el.innerText.slice(0, 60));
    }
    if (!visible) issues.push("No visible controls");
    return issues;
  }, controls);
  expect.soft(result, name).toEqual([]);
}
