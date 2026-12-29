import {test, expect} from "@playwright/test";
import {installApi} from "./_fixtures";
import {inspectLayout, layouts, prepareLayout} from "../german-layout-check";

for (const lang of ["de","en"]) for (const width of layouts) {
  test("DE08 review " + lang + " " + width, async ({page}) => {
    test.setTimeout(90000);
    const name = "review-" + lang + "-" + width;
    const de = lang === "de";
    const errors: string[] = [];
    await prepareLayout(page,width,lang);
    await installApi(page,"team-owner",errors);
    await page.goto("/review");
    await expect(page.locator("html")).toHaveAttribute("lang",lang);
    await expect(page.locator('[data-inbox-view-tab="MY_REVIEWS"]')).toHaveText(de ? "Mir zugewiesen" : "Assigned to me");
    const trigger = page.locator("[data-inbox-more-views]");
    await expect(trigger).toContainText(de ? "Weitere Ansichten" : "More views");
    const controls = "[data-inbox-view-tab], [data-review-hub-tabs-scroll] a, .review-tool-tile__title, [data-inbox-more-views] .app-listbox__value-text";
    const reference = page.locator("[data-inbox-row-ref]").first();
    await expect(reference).toBeVisible();
    await inspectLayout(page,name+"-initial",controls);
    const lines = await reference.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size;
    });
    expect.soft(lines, "Fixture reference wraps excessively").toBeLessThanOrEqual(3);
    await trigger.click();
    const options = page.getByRole("option");
    await expect(options).toHaveCount(11);
    const late = options.filter({hasText: de ? "Überfällig" : "Overdue"}).first();
    await expect(late).toContainText(de ? "Die Prüffrist ist abgelaufen." : "Past a review deadline.");
    if (de) await expect(page.getByRole("listbox")).not.toContainText(/Needs attention|Past a review|High priority|Paused reviews/);
    await inspectLayout(page,name+"-open",'[role="listbox"], .app-listbox__option-label, .app-listbox__option-desc');
    if (width === 390) {
      for (const w of [375, 320, 390]) {
        await page.setViewportSize({width: w, height: 780});
        await expect.poll(async () => {
          const box = await page.getByRole("listbox").boundingBox();
          return !!box && box.x >= 0 && box.x + box.width <= w + 1;
        }).toBe(true);
      }
    }
    await late.click();
    await expect(page.locator('[data-inbox-view="OVERDUE"]')).toBeVisible();
    await expect(trigger).toContainText(de ? "Überfällig" : "Overdue");
    await inspectLayout(page,name+"-selected",controls);
    expect(errors).toEqual([]);
  });
}
