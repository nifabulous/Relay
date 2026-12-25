import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentsConfig = JSON.parse(
  readFileSync(resolve(process.cwd(), "components.json"), "utf8"),
) as {
  aliases: Record<string, string>;
};
const tsconfig = JSON.parse(
  readFileSync(resolve(process.cwd(), "tsconfig.json"), "utf8"),
) as {
  compilerOptions: { paths: Record<string, string[]> };
};
const globalCss = readFileSync(
  resolve(process.cwd(), "src/design-system/global.css"),
  "utf8",
);
const fontsCss = readFileSync(
  resolve(process.cwd(), "src/design-system/fonts.css"),
  "utf8",
);
const indexHtml = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
const cossThemeCss = readFileSync(
  resolve(process.cwd(), "src/design-system/coss-theme.css"),
  "utf8",
);
const bundleCheckScript = readFileSync(
  resolve(process.cwd(), "scripts/check-bundle.mjs"),
  "utf8",
);
const builtRelayHtmlPath = resolve(
  process.cwd(),
  "../app/static/relay/index.html",
);

describe("Tailwind foundation", () => {
  it("imports theme and utilities without importing Preflight", () => {
    expect(globalCss).toContain('@import "tailwindcss/theme.css"');
    expect(globalCss).toContain('@import "tailwindcss/utilities.css"');
    expect(globalCss).not.toContain('@import "tailwindcss"');
    expect(globalCss).not.toContain("preflight.css");
    expect(globalCss).toContain("source(none)");
    expect(cossThemeCss).toContain('--font-sans: var(--coss-font-sans)');
    expect(cossThemeCss).toContain('--font-heading: var(--coss-font-heading)');
    expect(cossThemeCss).toContain('--font-mono: var(--coss-font-mono)');
    expect(cossThemeCss).toContain('@custom-variant relay-dark');
    expect(cossThemeCss).toContain('[data-theme="dark"]');
    // The OLED theme renders a dark canvas, so relay-dark: utilities must
    // activate under data-theme="black" too — a dark-only matcher silently
    // skips them there.
    expect(cossThemeCss).toContain('[data-theme="black"]');
    expect(cossThemeCss).not.toMatch(/\.dark\b/);
    expect(globalCss).toContain(":focus-visible");
    expect(globalCss).toContain("outline: 2px solid var(--color-action)");
    expect(globalCss).toContain("outline-offset: 2px");
  });

  it("keeps Relay base rules after the Tailwind layer imports", () => {
    const utilityImport = globalCss.indexOf("tailwindcss/utilities.css");
    const relayBaseRule = globalCss.indexOf("box-sizing");

    expect(utilityImport).toBeGreaterThanOrEqual(0);
    expect(relayBaseRule).toBeGreaterThan(utilityImport);
  });

  it("does not duplicate the anchor no-underline base rule on hover", () => {
    expect(globalCss).not.toContain("a:not(.relay-btn):hover");
  });

  it("self-hosts Geist and Geist Mono, and requests nothing from another origin", () => {
    expect(globalCss).toContain('@import "./fonts.css";');
    for (const file of ["geist/400", "geist/500", "geist/600", "geist/700", "geist-mono/400", "geist-mono/500", "geist-mono/600"]) {
      expect(fontsCss).toContain(`@import "@fontsource/${file}.css";`);
    }
    expect(indexHtml).not.toMatch(/(?:href|src)="(?:https?:)?\/\//);
  });

  // The single-subset files (latin-400.css) carry no unicode-range. Two of the same weight are then the same face,
  // and the later one wins for every character: latin-ext, which has no basic Latin letters.
  it("imports only font files that split their subsets by unicode-range", () => {
    const imports = [...fontsCss.matchAll(/@import "@fontsource\/([^"]+)"/g)].map((match) => match[1]);
    expect(imports).toHaveLength(7);
    for (const file of imports) {
      const css = readFileSync(resolve(process.cwd(), "node_modules/@fontsource", file), "utf8");
      const faces = css.match(/@font-face/g) ?? [];
      expect(faces.length, file).toBeGreaterThan(1);
      expect(css.match(/unicode-range/g), file).toHaveLength(faces.length);
    }
  });

  it("sets the theme before the app loads, so the first paint is in the right one", () => {
    const app = indexHtml.indexOf('src="/src/main.tsx"');
    const themeBootstrap = indexHtml.indexOf('var theme = "system";');

    expect(app).toBeGreaterThanOrEqual(0);
    expect(themeBootstrap).toBeGreaterThanOrEqual(0);
    expect(themeBootstrap).toBeLessThan(app);
  });

  it("exposes the standard Coss radius alias", () => {
    expect(cossThemeCss).toContain("--radius: var(--radius-control);");
  });

  it("opts Tailwind source discovery into the Coss directory", () => {
    expect(globalCss).toContain("source(none)");
    expect(globalCss).toContain('@source "./coss"');
    expect(globalCss).not.toContain('@source not "../**/*.ts"');
    expect(globalCss).not.toContain('@source not "../**/*.tsx"');
  });

    it("keeps the established default gzip bundle contract", () => {
        const configuredBudget = Number(
            bundleCheckScript.match(/const BUDGET_BYTES = (\d+);/)?.[1],
        );
        expect(configuredBudget).toBe(215040);
        expect(bundleCheckScript).toMatch(/gzipSync\(raw\);/);
    expect(bundleCheckScript).not.toContain("level: 9");
    if (existsSync(builtRelayHtmlPath)) {
      expect(
        bundleCheckScript.includes("referenced eager asset not found"),
      ).toBe(true);
    }
  });

  it("keeps registry output and TypeScript aliases aligned", () => {
    expect(componentsConfig.aliases.components).toBe("@/design-system/coss");
    expect(componentsConfig.aliases.ui).toBe("@/design-system/coss");
    expect(componentsConfig.aliases.utils).toBe("@/lib/coss/cn");
    expect(tsconfig.compilerOptions.paths["@/*"]).toEqual(["./src/*"]);
  });
});
