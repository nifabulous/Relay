import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { CURRICULUM } from "../src/features/learn/curriculum";
import { contrastRatio } from "../src/test/contrast";
import { onceInDesktopProject } from "./helpers/once";

const MODULE_IDS = CURRICULUM.map((module) => module.id);

/**
 * Every app route, checked as rendered. Unit tests read the stylesheets; this
 * covers what only a browser can answer: the font each element ends up with,
 * whether the content overflows, and the contrast of the pairs that actually
 * paint. Add new routes here.
 */
const ROUTES: Array<{ path: string; ready: string }> = [
  { path: "/app/", ready: ".overview__heading" },
  { path: "/app/settings", ready: ".settings h1" },
  { path: "/app/explore", ready: ".explore h1" },
  { path: "/app/explore/banks", ready: ".bank-directory__table tbody tr" },
  { path: "/app/explore/banks/CITIUS33XXX", ready: ".bank-route" },
  // Banks with settlement instructions, one for each provenance label. They have few currencies on purpose: axe cannot
  // measure currency tabs that are scrolled out of view.
  { path: "/app/explore/banks/ABNGGHACXXX", ready: ".ssi-provenance--unverified" },
  { path: "/app/explore/banks/HABBPKKAXXX", ready: ".ssi-provenance--archived" },
  { path: "/app/explore/banks/GTBINGLAXXX", ready: ".ssi-provenance--illustrative" },
  { path: "/app/explore/schemes", ready: ".schemes-page h1" },
  { path: "/app/explore/glossary", ready: ".glossary-entry" },
  { path: "/app/explore/ssi-quality", ready: ".ssi-quality__table-wrap" },
  { path: "/app/explore/atlas", ready: ".atlas h1" },
  { path: "/app/learn", ready: ".learn-curriculum" },
  { path: "/app/learn/practice", ready: ".practice-page h1" },
  { path: "/app/learn/cases/canada-us-supplier", ready: ".learn-page h1" },
  ...MODULE_IDS.map((id) => ({ path: `/app/learn/${id}`, ready: ".lab-content" })),
  { path: "/app/operate/prepare", ready: ".prepare-payment h1" },
  { path: "/app/operate/tracking", ready: ".tracking-page h1" },
  { path: "/app/operate/tools", ready: ".tool-index h1" },
  { path: "/app/operate/fees", ready: ".fee-page h1" },
  { path: "/app/operate/screening", ready: ".screening-page h1" },
  { path: "/app/operate/value-date", ready: ".value-date-page h1" },
  { path: "/app/operate/stp", ready: ".stp-page h1" },
];

/** Some pages wait on a slow endpoint: SSI quality reads every instruction. On a busy machine 5 seconds is too few. */
const READY_TIMEOUT = 20_000;

/** Text elements inside a root that did not end up in Geist. */
async function textOutsideGeist(root: Locator) {
  return root.evaluate((root) => {
    const offenders = new Set<string>();
    for (const element of [root, ...root.querySelectorAll("*")]) {
      const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (!hasText || element.closest("svg, script, style")) continue;
      const family = getComputedStyle(element).fontFamily;
      if (!/^"?Geist/.test(family)) offenders.add(`${element.tagName.toLowerCase()}.${element.className}: ${family}`);
    }
    return [...offenders];
  });
}

/** An opaque computed colour, `rgb(r, g, b)`, as hex. Throws on a translucent one, which has no contrast of its own. */
function toHex(colour: string) {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(colour);
  if (!channels) throw new Error(`not an opaque colour: ${colour}`);
  return `#${channels.slice(1).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Switches theme and waits for the colours to settle. A transition reports its start value until the next frame, even
 * one that reduced motion cuts to 0.01ms, so on a busy machine axe could read new text on the old background.
 */
async function setTheme(page: Page, theme: string) {
  await page.evaluate(async (value) => {
    document.documentElement.setAttribute("data-theme", value);
    const transitions = document.getAnimations().filter((animation) => animation instanceof CSSTransition);
    await Promise.allSettled(transitions.map(({ finished }) => finished));
  }, theme);
}

async function expectContrastInEveryTheme(page: Page, selector: string) {
  for (const theme of ["light", "dark", "black"]) {
    await setTheme(page, theme);
    const { violations, incomplete, passes } = await new AxeBuilder({ page })
      .include(selector)
      .withRules(["color-contrast"])
      .analyze();
    const failing = violations.flatMap(({ nodes }) =>
      nodes.map(({ target, any }) => `${target.join(" ")}: ${any[0]?.data?.contrastRatio}`),
    );
    expect(failing, theme).toEqual([]);
    // Axe reports what it cannot measure as incomplete, not as a violation. Two kinds are expected: arrows and ticks
    // hidden from assistive technology, and text one character long. contrast.test.ts measures the colours of both
    // from the stylesheets. Anything else has to be looked at.
    const undecided: string[] = [];
    for (const { target, any } of incomplete.flatMap(({ nodes }) => nodes)) {
      const css = target.join(" ");
      const reason = any[0]?.data?.messageKey;
      if (reason === "shortTextContent") continue;
      const decorative = await page.locator(css).first().evaluate((node) => node.closest('[aria-hidden="true"]') !== null);
      if (!decorative) undecided.push(`${css}: ${reason}`);
    }
    expect(undecided, theme).toEqual([]);
    expect(passes.length, `${theme}: axe measured nothing in ${selector}`).toBeGreaterThan(0);
  }
}

test.describe("App design, as rendered", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    onceInDesktopProject(testInfo);
    // Complete every module, so no lab is locked behind another.
    await page.addInitScript((completedModuleIds) => {
      localStorage.setItem("relay:progress", JSON.stringify({ schemaVersion: 1, completedModuleIds }));
      localStorage.setItem("relay:legacy-imported", "1");
    }, MODULE_IDS);
  });

  for (const { path, ready } of ROUTES) {
    test(`${path} uses Geist and does not overflow at 390px or 1440px`, async ({ page }) => {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await expect(page.locator(ready).first()).toBeVisible({ timeout: READY_TIMEOUT });
        expect(await textOutsideGeist(page.locator("body")), `${width}px`).toEqual([]);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${width}px`).toBeLessThanOrEqual(0);
      }
    });

    test(`${path} meets AA contrast in light, dark and black`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await expect(page.locator(ready).first()).toBeVisible({ timeout: READY_TIMEOUT });
      await expectContrastInEveryTheme(page, "main");
    });
  }

  // The checks above read the declared family. This one asks which font files the browser painted with, so a
  // missing or renamed web font cannot hide behind a fallback.
  test("text is painted with the self-hosted Geist fonts, not a fallback", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "reads painted fonts through the Chrome DevTools Protocol");
    const elsewhere: string[] = [];
    page.on("request", (request) => {
      const { protocol, host } = new URL(request.url());
      if (protocol.startsWith("http") && host !== "127.0.0.1:8000") elsewhere.push(request.url());
    });
    await page.goto("/app/explore/ssi-quality");
    await expect(page.locator(".ssi-quality strong.mono").first()).toBeVisible({ timeout: READY_TIMEOUT });
    await page.evaluate(() =>
      Promise.all(["400 16px Geist", '400 16px "Geist Mono"', '700 16px "Geist Mono"'].map((font) => document.fonts.load(font))),
    );
    const client = await page.context().newCDPSession(page);
    await client.send("DOM.enable");
    await client.send("CSS.enable");
    const { root } = await client.send("DOM.getDocument");
    // Each weight is its own file, and names itself, such as "Geist Mono SemiBold".
    for (const [selector, family] of [
      [".ssi-quality p.measure", /^Geist(?! Mono)/],
      [".ssi-quality strong.mono", /^Geist Mono/],
    ] as const) {
      const { nodeId } = await client.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      const { fonts } = await client.send("CSS.getPlatformFontsForNode", { nodeId });
      expect(fonts.map(({ familyName, isCustomFont }) => ({ familyName, isCustomFont })), selector).toEqual([
        { familyName: expect.stringMatching(family), isCustomFont: true },
      ]);
    }
    expect(elsewhere, "requests to another origin").toEqual([]);
  });

  test("the Prepare route preview keeps every word whole", async ({ page }) => {
    for (const width of [390, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/app/operate/prepare");
      const preview = page.locator(".prepare-payment__route-preview");
      await expect(preview).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const split = await preview.evaluate((element) => {
        const words: string[] = [];
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const match of node.textContent!.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(node, match.index);
            range.setEnd(node, match.index + match[0].length);
            if (new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1) words.push(match[0]);
          }
        }
        return words;
      });
      expect(split, `${width}px`).toEqual([]);
    }
  });

  // Axe does not score icons. A status is text, icon and colour together, so the icon has to be visible.
  test("status chip icons stand out from the chip in light, dark and black", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/app/explore/banks/CITIUS33XXX");
    const chip = page.locator(".status-chip").first();
    await expect(chip).toBeVisible();
    for (const theme of ["light", "dark", "black"]) {
      await setTheme(page, theme);
      // No one page shows every status, so give this chip each one in turn. The styles depend only on the class.
      for (const status of ["success", "warning", "danger", "muted", "action"]) {
        const [chipFill, disc, glyph] = await chip.evaluate((element, name) => {
          element.className = `status-chip status-chip--${name}`;
          const icon = element.querySelector(".status-chip__icon")!;
          return [
            getComputedStyle(element).backgroundColor,
            getComputedStyle(icon).backgroundColor,
            getComputedStyle(icon.querySelector("svg")!).stroke,
          ];
        }, status);
        expect(contrastRatio(toHex(disc), toHex(chipFill)), `${theme} ${status}: disc on chip`).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(toHex(glyph), toHex(disc)), `${theme} ${status}: glyph on disc`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  // Select popups render on <body>, outside <main>.
  test("an open select popup matches the page it belongs to", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/app/explore/ssi-quality");
    await page.getByRole("combobox").first().click();
    const popup = page.locator(".relay-select__popup");
    await expect(popup.getByRole("option").first()).toBeVisible();
    expect(await textOutsideGeist(popup)).toEqual([]);
    await expectContrastInEveryTheme(page, ".relay-select__popup");
  });
});
