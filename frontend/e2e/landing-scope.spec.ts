import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Every workspace on the landing tokens, checked as rendered. Unit tests read
 * the stylesheets; this covers what only a browser can answer: the font each
 * element ends up with, whether the new metrics overflow, and the contrast of
 * the pairs that actually paint. Add a route here when its workspace migrates.
 */
const ROUTES: Array<{ path: string; ready: string }> = [
  { path: "/app/", ready: ".overview__heading" },
  { path: "/app/settings", ready: ".settings h1" },
  { path: "/app/explore", ready: ".explore h1" },
  { path: "/app/explore/banks", ready: ".bank-directory__table tbody tr" },
  { path: "/app/explore/banks/CITIUS33XXX", ready: ".bank-route" },
  { path: "/app/explore/schemes", ready: ".schemes-page h1" },
  { path: "/app/explore/glossary", ready: ".glossary-entry" },
  { path: "/app/explore/ssi-quality", ready: ".ssi-quality__table-wrap" },
  { path: "/app/explore/atlas", ready: ".atlas h1" },
];

/** Text elements inside the scope that did not end up in Geist. */
async function textOutsideGeist(page: Page) {
  return page.locator("main .surface-landing").evaluate((root) => {
    const offenders = new Set<string>();
    for (const element of [root, ...root.querySelectorAll("*")]) {
      const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (!hasText || element.closest("svg")) continue;
      const family = getComputedStyle(element).fontFamily;
      if (!/^"?Geist/.test(family)) offenders.add(`${element.tagName.toLowerCase()}.${element.className}: ${family}`);
    }
    return [...offenders];
  });
}

test.describe("Landing scope, as rendered", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "sets its own viewports and themes, so one project covers it");
  });

  for (const { path, ready } of ROUTES) {
    test(`${path} uses Geist and does not overflow at 390px or 1440px`, async ({ page }) => {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await expect(page.locator(ready).first()).toBeVisible();
        expect(await textOutsideGeist(page), `${width}px`).toEqual([]);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${width}px`).toBeLessThanOrEqual(0);
      }
    });

    test(`${path} meets AA contrast in light, dark and black`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await expect(page.locator(ready).first()).toBeVisible();
      for (const theme of ["light", "dark", "black"]) {
        await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
        const { violations } = await new AxeBuilder({ page }).include("main").withRules(["color-contrast"]).analyze();
        const failing = violations.flatMap(({ nodes }) =>
          nodes.map(({ target, any }) => `${target.join(" ")}: ${any[0]?.data?.contrastRatio}`),
        );
        expect(failing, theme).toEqual([]);
      }
    });
  }
});
