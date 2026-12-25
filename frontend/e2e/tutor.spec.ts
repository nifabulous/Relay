import { test, expect } from "@playwright/test";

test.describe("Tutor floating surface geometry", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/tutor/availability", (route) =>
      route.fulfill({ json: { available: true } }),
    );
    await page.goto("/app");
    await page.getByRole("button", { name: /tutor/i }).click();
    await expect(page.getByRole("log")).toBeVisible();
  });

  test("stays between the simulation banner and bottom navigation on mobile", async ({ page }) => {
    test.skip((await page.viewportSize())?.width! >= 1024, "mobile sheet assertion");

    const panel = page.locator(".tutor-floating-panel");
    const banner = page.locator(".sim-banner");
    const navigation = page.locator('[aria-label="Mobile navigation"]');
    const panelBox = await panel.boundingBox();
    const bannerBox = await banner.boundingBox();
    const navigationBox = await navigation.boundingBox();

    expect(panelBox).not.toBeNull();
    expect(bannerBox).not.toBeNull();
    expect(navigationBox).not.toBeNull();
    expect(panelBox!.y).toBeGreaterThanOrEqual(bannerBox!.y + bannerBox!.height);
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(navigationBox!.y);
  });

  test("respects the banner and navigation at a constrained mobile height", async ({ page }) => {
    test.skip((await page.viewportSize())?.width! >= 1024, "mobile sheet assertion");
    await page.setViewportSize({ width: 390, height: 360 });
    await page.reload();
    await page.getByRole("button", { name: /tutor/i }).click();
    await expect(page.getByRole("log")).toBeVisible();

    const panel = page.locator(".tutor-floating-panel");
    const banner = page.locator(".sim-banner");
    const navigation = page.locator('[aria-label="Mobile navigation"]');
    const panelBox = await panel.boundingBox();
    const bannerBox = await banner.boundingBox();
    const navigationBox = await navigation.boundingBox();

    expect(panelBox).not.toBeNull();
    expect(bannerBox).not.toBeNull();
    expect(navigationBox).not.toBeNull();
    expect(panelBox!.y).toBeGreaterThanOrEqual(bannerBox!.y + bannerBox!.height);
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(navigationBox!.y);
  });

  test("keeps the desktop panel below the banner and outside the navigation rail", async ({ page }) => {
    test.skip((await page.viewportSize())?.width! < 1024, "desktop panel assertion");

    const panel = page.locator(".tutor-floating-panel");
    const banner = page.locator(".sim-banner");
    const navigation = page.locator('[aria-label="Primary navigation"]');
    const panelBox = await panel.boundingBox();
    const bannerBox = await banner.boundingBox();
    const navigationBox = await navigation.boundingBox();
    const viewport = page.viewportSize();

    expect(panelBox).not.toBeNull();
    expect(bannerBox).not.toBeNull();
    expect(navigationBox).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(panelBox!.y).toBeGreaterThanOrEqual(bannerBox!.y + bannerBox!.height);
    expect(panelBox!.x).toBeGreaterThanOrEqual(navigationBox!.x + navigationBox!.width);
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(viewport!.height);
  });
});

test.describe("Tutor unavailable notice", () => {
  const MESSAGE = "Tutor availability could not be confirmed. Refresh to try again.";

  for (const viewport of [
    { width: 280, height: 700 },
    { width: 390, height: 844 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ]) {
    test(`shows its full text and leaves page content reachable at ${viewport.width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "sets its own viewports, so one project covers it");
      await page.setViewportSize(viewport);
      await page.route("**/api/tutor/availability", (route) => route.abort());
      await page.goto("/app");

      const notice = page.locator(".tutor-fab__reason");
      await expect(notice).toHaveText(MESSAGE);
      const clipped = await notice.evaluate(
        (el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
      );
      expect(clipped).toBe(false);

      // Scroll every scroll container to its end, then compare the last painted
      // content of the page with the top of the floating cluster.
      await expect(page.locator("main .overview__heading")).toBeVisible();
      await page.waitForLoadState("networkidle");
      const gap = await page.evaluate(() => {
        const main = document.querySelector("main")!;
        main.scrollTop = main.scrollHeight;
        window.scrollTo(0, document.documentElement.scrollHeight);
        const contentBottom = Math.max(
          ...[...main.querySelectorAll("*")]
            .map((el) => el.getBoundingClientRect())
            .filter((box) => box.width > 1 && box.height > 1)
            .map((box) => box.bottom),
        );
        return document.querySelector(".tutor-fab-cluster")!.getBoundingClientRect().top - contentBottom;
      });
      expect(gap).toBeGreaterThanOrEqual(0);
    });
  }
});
