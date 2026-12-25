/// <reference types="node" />
// tsconfig's `types` array is deliberately narrow, so node builtins are not
// ambient. This test reads the shipped stylesheet from disk, so it pulls the
// node types in explicitly — the same mechanism src/vite-env.d.ts uses for
// vite/client. (Node-only APIs; this file never ships to the browser.)
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, it, expect } from "vitest";

import { contrastRatio, luminance } from "../test/contrast";
import { cssRules, tokensRead } from "../test/css";

/**
 * WCAG 2.2 AA contrast verification for semantic color tokens.
 *
 * DESIGN.md: "All text and interactive boundaries meet WCAG 2.2 AA contrast."
 *
 * Token values are PARSED OUT OF tokens.css rather than mirrored as a
 * TypeScript literal. The mirror this file used to carry could silently
 * disagree with the shipped stylesheet, and adding a second (dark) palette
 * would have doubled that risk. Parsing means the test cannot pass against
 * values the app does not actually ship.
 */

// ─── tokens.css parsing ─────────────────────────────────────────────────────

// Read the stylesheet exactly as shipped. Note the indirection through
// fileURLToPath: under the jsdom environment the global `URL` is jsdom's, and
// readFileSync rejects it ("The URL must be of scheme file"), so the URL has to
// be converted to a plain path first. Anchoring on import.meta.url rather than
// process.cwd() keeps this correct regardless of where vitest is invoked from.
const CSS = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");
const COSS_THEME_CSS = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "coss-theme.css"),
  "utf8",
);
const FLOATING_CSS = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../features/tutor/FloatingTutorLauncher.css"),
  "utf8",
);
const TUTOR_PANEL_CSS = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../features/tutor/TutorPanel.css"),
  "utf8",
);

/**
 * Return the body of the block whose opening selector matches `opener`,
 * using brace matching so nested blocks (a selector inside @media) are kept.
 * Throws when the selector is absent — an absent dark block must surface as a
 * failure, never as a silent fallback to the light palette.
 */
function blockBody(css: string, opener: RegExp): string {
  const match = opener.exec(css);
  if (!match) throw new Error(`tokens.css: no block matching ${opener}`);

  const open = css.indexOf("{", match.index);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  throw new Error(`tokens.css: unbalanced braces after ${opener}`);
}

type Tokens = Record<string, string>;

function declarations(body: string): Tokens {
  const out: Tokens = {};
  const decl = /(--[\w-]+)\s*:\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = decl.exec(body)) !== null) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

// The complete light palette lives on the bare, column-0 `:root`. Anchoring to
// the start of a line is what distinguishes it from the indented `:root`
// blocks nested inside the media queries.
const LIGHT = declarations(blockBody(CSS, /^:root\s*\{/m));

// Dark, as reached by the OS preference. Guarded with :not([data-theme="light"])
// so an explicit light choice wins over a dark OS.
const DARK_MEDIA = declarations(
  blockBody(
    blockBody(CSS, /^@media \(prefers-color-scheme: dark\)\s*\{/m),
    /:root:not\(\[data-theme="light"\]\)\s*\{/,
  ),
);

// Dark, as reached by an explicit choice. Parsed LAZILY: if this block is
// missing the toggle is broken, but the palette itself is still measurable, so
// that must fail the one parity test rather than collapsing the whole file.
function darkExplicit(): Tokens {
  return declarations(blockBody(CSS, /^:root\[data-theme="dark"\]\s*\{/m));
}

// The OLED variant: an explicit-only palette with neutral true-black surfaces.
// It has no OS media counterpart, so there is no parity twin — it is measured
// directly against the same AA pairs as the dark palette below.
const BLACK_EXPLICIT = declarations(
  blockBody(CSS, /^:root\[data-theme="black"\]\s*\{/m),
);
/** A theme's tokens as the cascade leaves them: its redefinitions over light, with each var() alias followed. */
function resolved(theme: Tokens): Tokens {
  const merged: Tokens = { ...LIGHT, ...theme };
  const follow = (value: string): string => {
    const target = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    return target && merged[target] !== undefined ? follow(merged[target]) : value;
  };
  return Object.fromEntries(Object.entries(merged).map(([name, value]) => [name, follow(value)]));
}

const BLACK = resolved(BLACK_EXPLICIT);

/**
 * How the cascade actually resolves: a dark block redefines only the tokens
 * that change, everything else falls through to the bare `:root`. Resolving
 * the same way means a pairing is checked against the value that really paints.
 */
const DARK = resolved(DARK_MEDIA);

const THEMES: Array<[string, Tokens]> = [
  ["light", resolved({})],
  ["dark", DARK],
  ["black", BLACK],
];

/** Paint a hex or rgba() colour over an opaque hex backdrop, returning #rrggbb. */
function composite(colour: string, backdrop: string): string {
  if (/^#[0-9a-f]{6}$/i.test(colour)) return colour;
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(colour);
  if (!m || !/^#[0-9a-f]{6}$/i.test(backdrop)) throw new Error(`cannot composite ${colour} over ${backdrop}`);
  const alpha = m[4] === undefined ? 1 : Number(m[4]);
  const under = [1, 3, 5].map((i) => parseInt(backdrop.slice(i, i + 2), 16));
  const mixed = [1, 2, 3].map((i, k) => Math.round(Number(m[i]) * alpha + under[k] * (1 - alpha)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** Contrast of one token on another. A translucent background is measured as it paints over the card surface. */
function ratio(scope: Tokens, fg: string, bg: string): number {
  const fgHex = scope[fg];
  if (!/^#[0-9a-f]{6}$/i.test(fgHex ?? "")) throw new Error(`not a hex token: ${fg}=${fgHex}`);
  if (scope[bg] === undefined) throw new Error(`no such token: ${bg}`);
  return contrastRatio(fgHex, composite(scope[bg], scope["--color-surface"]));
}

// ─── Light palette (the shipped palette — must not move) ────────────────────

describe("WCAG 2.2 AA contrast for semantic tokens", () => {
  it("success text on success-bg meets 4.5:1", () => {
    expect(ratio(LIGHT, "--color-success", "--color-success-bg")).toBeGreaterThanOrEqual(4.5);
  });

  it("warning text on warning-bg meets 4.5:1", () => {
    expect(ratio(LIGHT, "--color-warning", "--color-warning-bg")).toBeGreaterThanOrEqual(4.5);
  });

  it("danger text on danger-bg meets 4.5:1", () => {
    expect(ratio(LIGHT, "--color-danger", "--color-danger-bg")).toBeGreaterThanOrEqual(4.5);
  });

  it("ink-muted on surface-3 meets 4.5:1", () => {
    expect(ratio(LIGHT, "--color-ink-muted", "--color-surface-3")).toBeGreaterThanOrEqual(4.5);
  });

  it("ink-strong on surface meets 7:1 (AAA)", () => {
    expect(ratio(LIGHT, "--color-ink-strong", "--color-surface")).toBeGreaterThanOrEqual(7);
  });

  it("action text on action-surface meets 4.5:1 (preferred StatusChip)", () => {
    // Regression guard for the `--action` modifier used by the `preferred`
    // StatusChip. The action blue on its tinted surface is the chip's
    // foreground/background pair; ~5.43:1 today, AA requires 4.5:1.
    expect(ratio(LIGHT, "--color-action", "--color-action-surface")).toBeGreaterThanOrEqual(4.5);
  });

  /**
   * The light palette is the shipped palette. Adding dark must not move it by
   * a single byte, and "it still passes AA" is too weak a check to prove that
   * — a value can change and still clear 4.5:1. So pin the exact hexes.
   *
   * If you are here because this failed: adding or changing a colour on the
   * bare :root is a deliberate design decision, not a drive-by. Update this
   * map only alongside that decision.
   */
  it("pins every light colour token to its shipped value", () => {
    const lightColors = Object.fromEntries(
      Object.entries(LIGHT).filter(([token]) => token.startsWith("--color-")),
    );

    expect(lightColors).toEqual({
      "--color-action": "#533afd",
      "--color-action-hover": "#472cdd",
      "--color-action-pressed": "#472cdd",
      "--color-action-surface": "#f5f6fe",
      "--color-action-border": "#d8deff",
      "--color-on-action": "#ffffff",
      "--color-on-danger": "#ffffff",
      "--color-danger-hover": "#a80038",
      "--color-action-fill": "#533afd",
      "--color-action-fill-hover": "#472cdd",
      "--color-on-action-fill": "#ffffff",
      "--color-control": "rgba(2, 23, 50, .05)",
      "--color-control-hover": "rgba(2, 23, 50, .09)",
      "--color-ink-strong": "#021732",
      "--color-ink": "#4d5f76",
      "--color-ink-muted": "#5f6f85",
      "--color-canvas": "#f9fafc",
      "--color-surface": "#ffffff",
      "--color-surface-2": "#f4f7fa",
      "--color-surface-3": "#eef1f6",
      "--color-border": "#e5eaf1",
      "--color-border-strong": "#d1d8e1",
      "--color-floating-border": "#5f6f85",
      "--color-success": "#0a7d52",
      "--color-success-bg": "#f4f7fa",
      "--color-success-border": "#d1d8e1",
      "--color-warning": "#a35200",
      "--color-warning-bg": "#f4f7fa",
      "--color-warning-border": "#d1d8e1",
      "--color-danger": "#ce0045",
      "--color-danger-bg": "#fff5f8",
      "--color-danger-border": "#e8b8c8",
    });
  });
});

// ─── Dark palette ───────────────────────────────────────────────────────────

const DARK_TEXT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["--color-ink-strong", "--color-canvas"],
  ["--color-ink-strong", "--color-surface"],
  ["--color-ink-strong", "--color-surface-2"],
  ["--color-ink-strong", "--color-surface-3"],
  ["--color-ink", "--color-canvas"],
  ["--color-ink", "--color-surface"],
  ["--color-ink", "--color-surface-2"],
  ["--color-ink", "--color-surface-3"],
  ["--color-ink-muted", "--color-canvas"],
  ["--color-ink-muted", "--color-surface"],
  ["--color-ink-muted", "--color-surface-2"],
  ["--color-ink-muted", "--color-surface-3"],
  ["--color-action", "--color-canvas"],
  ["--color-action", "--color-surface"],
  ["--color-action", "--color-action-surface"],
  ["--color-on-action", "--color-action"],
  ["--color-success", "--color-success-bg"],
  ["--color-warning", "--color-warning-bg"],
  ["--color-danger", "--color-danger-bg"],
];

describe("WCAG 2.2 AA contrast for the dark palette", () => {
  it.each(DARK_TEXT_PAIRS)("dark %s on %s meets 4.5:1", (fg, bg) => {
    expect(ratio(DARK, fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("ink-strong on surface still meets 7:1 (AAA), as in light", () => {
    expect(ratio(DARK, "--color-ink-strong", "--color-surface")).toBeGreaterThanOrEqual(7);
  });
});

// ─── Black (OLED) palette ───────────────────────────────────────────────────

describe("WCAG 2.2 AA contrast for the black palette", () => {
  // Same pairs, same bar: the OLED variant changes the neutrals, not the rules.
  it.each(DARK_TEXT_PAIRS)("black %s on %s meets 4.5:1", (fg, bg) => {
    expect(ratio(BLACK, fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  // The black block may only REDEFINE tokens that exist in light — a token
  // reachable solely in the OLED theme would render nothing in the others.
  it("never introduces a token that exists only in black", () => {
    const blackOnly = Object.keys(BLACK_EXPLICIT).filter((token) => !(token in LIGHT));
    expect(blackOnly).toEqual([]);
  });
});

// ─── Hairlines ──────────────────────────────────────────────────────────────

/**
 * Not a text ratio, so AA does not apply. DESIGN.md bans decorative shadows and
 * makes hairlines the structure: they are what separates a card from the page.
 * They are quiet on purpose, but no quieter in dark or black than in light,
 * where they were chosen.
 */
describe("hairlines separate panels in every theme", () => {
  const visible = (tokens: Tokens, line: string, on: string) => ratio(tokens, line, on);
  const [, light] = THEMES[0];

  describe.each(THEMES)("%s theme", (_name, tokens) => {
    it.each(["--color-canvas", "--color-surface"])("on %s", (backdrop) => {
      expect(visible(tokens, "--color-border", backdrop)).toBeGreaterThanOrEqual(
        visible(light, "--color-border", "--color-canvas") - 0.02,
      );
      expect(visible(tokens, "--color-border-strong", backdrop)).toBeGreaterThan(
        visible(tokens, "--color-border", backdrop),
      );
    });
  });
});

// ─── Structural guards on the selector strategy ─────────────────────────────

describe("dark palette selector structure", () => {
  /**
   * THE bug this two-block structure exists to prevent. A token whose only
   * dark definition sits inside `@media (prefers-color-scheme: dark)` looks
   * perfect to anyone developing on a dark OS — and silently keeps its LIGHT
   * value for anyone who picks dark from the toggle on a light OS. The failure
   * is invisible in the common case, which is exactly why it needs a test.
   */
  it("defines the same tokens, with the same values, in both dark blocks", () => {
    expect(darkExplicit()).toEqual(DARK_MEDIA);
  });

  /**
   * A dark-only token has no light value to fall back to, so it resolves to
   * nothing in light mode and whatever it lands on renders unstyled.
   */
  it("never introduces a token that exists only in dark", () => {
    const darkOnly = Object.keys(DARK_MEDIA).filter((token) => !(token in LIGHT));
    expect(darkOnly).toEqual([]);
  });
});

describe("hover states", () => {
  // The landing page has no destructive action, so its palette has no step for one.
  it.each(THEMES)("%s theme destructive button changes on hover", (_name, tokens) => {
    expect(ratio(tokens, "--color-danger-hover", "--color-danger")).toBeGreaterThan(1.2);
  });
});

describe("Coss token bridge", () => {
  it("maps semantic aliases to Relay tokens without hard-coded theme values", () => {
    expect(CSS).toContain("--background: var(--color-canvas);");
    expect(CSS).toContain("--primary: var(--color-action);");
    expect(CSS).toContain("--border: var(--color-border);");
    expect(CSS).toContain("--ring: var(--color-action);");
    expect(CSS).toContain("--coss-radius-sm: var(--radius-control);");
    expect(CSS).toContain("--coss-radius-md: var(--radius-control);");
    expect(CSS).toContain("--coss-radius-lg: var(--radius-region);");
    expect(CSS).toContain("--coss-radius-xl: var(--radius-region);");
    expect(CSS).toContain("--coss-font-sans: var(--font-ui);");
    expect(CSS).toContain("--coss-font-heading: var(--font-ui);");
    expect(CSS).toContain("--coss-font-mono: var(--font-mono);");
    expect(CSS).toContain("--success: var(--color-success);");
    expect(CSS).toContain("--warning: var(--color-warning);");
    expect(CSS).toContain("--info: var(--color-action);");
  });

  it("keeps the Relay light and dark token blocks present", () => {
    expect(CSS).toMatch(/^:root\s*\{/m);
    expect(CSS).toContain('@media (prefers-color-scheme: dark)');
    expect(CSS).toMatch(/^:root\[data-theme="dark"\]\s*\{/m);
  });

  it("maps the Coss theme namespace back to the semantic bridge", () => {
    expect(COSS_THEME_CSS).toContain("--font-sans: var(--coss-font-sans);");
    expect(COSS_THEME_CSS).toContain("--font-heading: var(--coss-font-heading);");
    expect(COSS_THEME_CSS).toContain("--font-mono: var(--coss-font-mono);");
    expect(COSS_THEME_CSS).toContain('@custom-variant relay-dark');
    expect(COSS_THEME_CSS).toContain('[data-theme="dark"]');
  });
});

// ── Review fix: CT2 ─────────────────────────────────────────────────────────

describe("floating surface elevation", () => {
  /*
   * A drop shadow only reads as depth when it is darker than its backdrop. The
   * first approved elevation used a shadow that was lighter than the dark
   * canvas, so it could not work, and its review saw a light-mode board only.
   * On dark, elevation lifts the surface instead.
   */
  it("dark elevation lifts the surface rather than casting a lighter shadow", () => {
    for (const tokens of [DARK, BLACK]) {
      expect(luminance(tokens["--color-surface-2"])).toBeGreaterThan(luminance(tokens["--color-surface"]));
      expect(luminance(tokens["--color-surface"])).toBeGreaterThan(luminance(tokens["--color-canvas"]));
    }
  });

  it("a shadow colour is only usable where it is darker than the canvas", () => {
    const [, red, green, blue] = /box-shadow: 0 2px 8px rgba\((\d+), (\d+), (\d+), 0\.10\)/.exec(FLOATING_CSS)!;
    const shadow = luminance(`#${[red, green, blue].map((c) => Number(c).toString(16).padStart(2, "0")).join("")}`);
    expect(luminance(LIGHT["--color-canvas"])).toBeGreaterThan(shadow); // light: valid
    expect(luminance(DARK["--color-canvas"])).toBeLessThan(shadow); // dark: inverted
  });

  it("uses the approved high-contrast boundary on the actual floating selectors", () => {
    expect(FLOATING_CSS).toMatch(
      /\.tutor-fab[\s\S]*?border:\s*1px solid var\(--color-floating-border\)/,
    );
    expect(FLOATING_CSS).toMatch(
      /\.tutor-floating-panel[\s\S]*?border:\s*1px solid var\(--color-floating-border\)/,
    );
    expect(FLOATING_CSS).toMatch(
      /\.tutor-floating-panel__close[\s\S]*?border:\s*1px solid var\(--color-floating-border\)/,
    );
    expect(TUTOR_PANEL_CSS).toMatch(
      /\.tutor-panel__feedback-button[\s\S]*?border:\s*1px solid var\(--color-floating-border\)/,
    );
    expect(TUTOR_PANEL_CSS).toMatch(
      /\.tutor-panel__input[\s\S]*?border:\s*1px solid var\(--color-floating-border\)/,
    );
    for (const [name, tokens] of THEMES) {
      for (const backdrop of ["--color-canvas", "--color-surface", "--color-surface-2"]) {
        expect(ratio(tokens, "--color-floating-border", backdrop), `${name} on ${backdrop}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("caps the mobile tutor sheet so the page behind remains usable", () => {
    const mobileCss = FLOATING_CSS.split("@media (min-width: 1024px)")[0];
    expect(mobileCss).toMatch(/top:\s*auto;/);
    expect(mobileCss).toMatch(/height:\s*min\([\s\S]*70dvh[\s\S]*var\(--sim-banner-height\)/);
    expect(mobileCss).toMatch(/max-height:\s*calc\([\s\S]*var\(--sim-banner-height\)/);
  });
});

describe("text pairs in every theme", () => {
  const TEXT_PAIRS: Array<[string, string, number]> = [
    ["--color-on-action-fill", "--color-action-fill", 4.5], // primary button
    ["--color-on-action-fill", "--color-action-fill-hover", 4.5],
    ["--color-ink-strong", "--color-control", 4.5], // secondary button
    ["--color-ink-strong", "--color-control-hover", 4.5],
    // Status chips, and the route's status text on the page canvas.
    ["--color-success", "--color-canvas", 4.5],
    ["--color-warning", "--color-canvas", 4.5],
    ["--color-warning", "--color-surface", 4.5],
    ["--color-danger", "--color-canvas", 4.5],
    ["--color-ink-muted", "--color-canvas", 4.5],
    ["--color-ink", "--color-canvas", 4.5],
    ["--color-ink-strong", "--color-canvas", 4.5],
    ["--color-ink-strong", "--color-surface", 4.5],
    ["--color-ink", "--color-surface", 4.5],
    ["--color-ink", "--color-surface-2", 4.5],
    ["--color-ink-muted", "--color-surface", 4.5],
    ["--color-ink-muted", "--color-surface-2", 4.5],
    ["--color-action", "--color-surface", 4.5], // links and action text
    ["--color-action", "--color-canvas", 4.5],
    ["--color-action-hover", "--color-surface", 4.5],
    ["--color-on-action", "--color-action", 4.5], // fills
    ["--color-on-danger", "--color-danger", 4.5],
    ["--color-on-danger", "--color-danger-hover", 4.5],
    ["--color-success", "--color-success-bg", 4.5],
    ["--color-warning", "--color-warning-bg", 4.5],
    ["--color-danger", "--color-surface", 4.5],
    ["--foreground", "--background", 4.5],
    ["--card-foreground", "--card", 4.5],
    ["--popover-foreground", "--popover", 4.5],
    ["--secondary-foreground", "--secondary", 4.5],
    ["--muted-foreground", "--card", 4.5],
    ["--accent-foreground", "--card", 4.5],
    ["--primary-foreground", "--primary", 4.5],
    ["--destructive-foreground", "--destructive", 4.5],
    ["--success-foreground", "--success", 4.5],
    ["--warning-foreground", "--warning", 4.5],
    ["--info-foreground", "--info", 4.5],
    ["--destructive", "--card", 4.5],
    ["--color-on-action", "--color-action-hover", 4.5], // fill hover
    ["--color-on-action", "--color-action-pressed", 4.5], // fill pressed
    ["--color-success", "--color-surface", 4.5],
  ];

  describe.each(THEMES)("%s theme", (_name, tokens) => {
    it.each(TEXT_PAIRS)("%s on %s is at least %f:1", (fg, bg, min) => {
      expect(ratio(tokens, fg, bg)).toBeGreaterThanOrEqual(min);
    });
  });

  // Shell chrome (app-shell/AppShell.css, global.css .sim-banner) and the Tutor launcher cluster and panel
  // (FloatingTutorLauncher.css, TutorPanel.css). Pairs already listed above
  // (for example ink-muted on surface for the brand sub-line, rail eyebrow, nav links and mobile links) are
  // not repeated; the ones named here are those the surfaces use that nothing else measured.
  const SHELL_TUTOR_TEXT_PAIRS: Array<[string, string, number, string]> = [
    ["--color-warning", "--color-warning-bg", 4.5, "sim banner text"],
    ["--color-ink-strong", "--color-surface", 4.5, "brand name on the top bar"],
    ["--color-ink", "--secondary", 4.5, "Preferences trigger"],
    ["--color-ink-strong", "--color-surface-2", 4.5, "rail link hover; Tutor button on the dark raised surface"],
    ["--color-ink", "--color-surface-2", 4.5, "Tutor close button hover on the dark raised surface"],
    ["--color-ink-muted", "--color-surface-2", 4.5, "Tutor close button on the dark raised surface"],
    ["--color-ink", "--color-canvas", 4.5, "Tutor question input"],
    ["--color-ink-muted", "--color-canvas", 4.5, "Tutor labels beside the input"],
    ["--color-ink", "--color-warning-bg", 4.5, "Tutor failure notice body"],
    ["--color-warning", "--color-warning-bg", 4.5, "Tutor clarification notice"],
  ];

  describe.each(THEMES)("%s theme shell chrome and Tutor text pairs", (_name, tokens) => {
    it.each(SHELL_TUTOR_TEXT_PAIRS)("%s on %s is at least %f:1 (%s)", (fg, bg, min) => {
      expect(ratio(tokens, fg, bg)).toBeGreaterThanOrEqual(min);
    });

    // --color-action-surface is translucent in dark and black, so it paints over whatever sits under it:
    // the top bar, rail, menu and mobile nav (--surface), or the raised Tutor surface (--surface-2).
    // Measure the composite over both backdrops.
    const OVER_ACTION_SURFACE: Array<[string, string]> = [
      ["--color-ink", "Preferences trigger and menu item, hover or expanded"],
      ["--color-ink-muted", "Preferences item hint over the hover tint"],
      ["--color-action", "active rail link, active mobile link, checked Preferences item"],
      ["--color-ink-strong", "Tutor button while expanded"],
    ];
    describe.each(["--color-surface", "--color-surface-2"])("over %s", (backdrop) => {
      it.each(OVER_ACTION_SURFACE)("%s on --color-action-surface is at least 4.5:1 (%s)", (fg) => {
        expect(tokens[fg]).toMatch(/^#[0-9a-f]{6}$/i);
        expect(
          contrastRatio(tokens[fg], composite(tokens["--color-action-surface"], tokens[backdrop])),
        ).toBeGreaterThanOrEqual(4.5);
      });
    });

    // The Tutor safety notice paints a translucent danger-bg over the panel surface.
    it("danger on danger-bg (composited over the surface, Tutor safety notice) is at least 4.5:1", () => {
      expect(tokens["--color-danger"]).toMatch(/^#[0-9a-f]{6}$/i);
      expect(
        contrastRatio(tokens["--color-danger"], composite(tokens["--color-danger-bg"], tokens["--color-surface"])),
      ).toBeGreaterThanOrEqual(4.5);
    });
  });

  // Workspaces. Their stylesheets are read, not described: a colour, surface or pair added to one later has to be
  // measured here before this passes.
  const FEATURES = resolve(dirname(fileURLToPath(import.meta.url)), "../features");
  const cssIn = (dir: string): string[] =>
    readdirSync(join(FEATURES, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return cssIn(path);
      return entry.name.endsWith(".css") ? [path] : [];
    });
  const tokenName = (value = "") => /^var\((--[\w-]+)(?:,.*)?\)(?:\s*!important)?$/.exec(value)?.[1];
  const colourRules = (files: string[]) =>
    files.flatMap((file) =>
      cssRules(readFileSync(join(FEATURES, file), "utf8")).map(({ selector, within, declarations }) => ({
        where: [file, ...within, selector].join(" "),
        values: Object.values(declarations).join("; "),
        color: declarations.color,
        background: declarations["background-color"] ?? declarations.background,
      })),
    );

  // Surfaces that hold text. A translucent one is painted over the card surface.
  const TEXT_SURFACES = [
    "--color-canvas",
    "--color-surface",
    "--color-surface-2",
    "--color-surface-3",
    "--color-action-surface",
    "--color-success-bg",
    "--color-warning-bg",
    "--color-danger-bg",
  ];
  // Fills with no text on them: progress bars, dividers and status dots.
  const GRAPHIC_FILLS = ["--color-border", "--color-border-strong", "--color-success", "--color-warning"];
  // The one text colour made for a single fill. It is unreadable on a surface by design, so it is measured on
  // the action fill and its states instead of on every surface.
  const ON_FILL = "--color-on-action";
  const ACTION_FILLS = ["--color-action", "--color-action-hover", "--color-action-pressed"];

  // `exempt` lists rules WCAG 1.4.3 does not cover: separators drawn as text, inactive controls, and colours
  // set while the element is empty. `textless` lists backgrounds outside the tokens above that hold no text.
  const WORKSPACES: Array<{ name: string; files: string[]; exempt: string[]; textless?: string[] }> = [
    {
      name: "overview",
      files: cssIn("overview"),
      exempt: ["overview/OverviewLaunchpad.css .overview-launchpad__task-meta > span + span::before"],
    },
    {
      name: "explore",
      // ExplorePage also imports the lab stylesheet.
      files: [...cssIn("explore"), "learn/labs/LabContent.css"],
      // A letter with no terms under it: aria-hidden, not a link.
      exempt: ["explore/ExplorePage.css .glossary-index__letter--disabled"],
    },
    {
      name: "learn",
      files: cssIn("learn"),
      exempt: [
        // Holds its tick only once complete, when the next rule gives it the success fill.
        "learn/LearnPage.css .lab-completion__indicator",
        // The arrow between two steps.
        "learn/components/LabComponents.css .lab-step-indicator__arrow",
      ],
      textless: [
        "learn/cases/CaseDesk.css @media (min-width: 1024px) .case-workflow__step--complete:not(:last-child)::after",
        "learn/cases/CaseDesk.css .case-workflow__status-mark",
        "learn/cases/ReferenceSheet.css .reference-sheet__overlay",
      ],
    },
    {
      name: "operate",
      files: cssIn("operate"),
      exempt: [],
      textless: [
        "operate/tracking/TrackingPage.css .tracking-timeline__dot span",
        // Dots on the value-date calendar.
        "operate/tools/OperateTools.css .value-date-page__legend-dot--non-business,\n.value-date-page__day--non-business .value-date-page__day-dot",
        "operate/tools/OperateTools.css .value-date-page__day--settlement .value-date-page__day-dot",
        // The sticky action bar: the card surface at 94%, holding one button with its own fill.
        "operate/prepare/PreparePaymentPage.css @media (max-width: 767px) .prepare-payment__actions",
      ],
    },
  ];

  describe.each(WORKSPACES)("$name workspace stylesheets", ({ files, exempt, textless = [] }) => {
    const rules = colourRules(files);

    it("use only colour tokens this block accounts for", () => {
      expect(rules.length).toBeGreaterThan(50);
      const known = [...TEXT_SURFACES, ...GRAPHIC_FILLS, ...ACTION_FILLS];
      const unaccounted = rules
        .filter(({ background }) => background && !["none", "transparent", "inherit"].includes(background))
        .filter(({ where }) => !textless.includes(where))
        .filter(({ background }) => !known.includes(tokenName(background) ?? ""))
        .map(({ where, background }) => `${where}: ${background}`);
      expect(unaccounted).toEqual([]);
      const literals = rules.filter(({ values }) => /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(values));
      expect(literals.map(({ where }) => where)).toEqual([]);
      const selectors = rules.map(({ where }) => where);
      expect([...exempt, ...textless].filter((where) => !selectors.includes(where))).toEqual([]);
    });

    it("use only tokens that exist", () => {
      const names = new Set(rules.flatMap(({ values }) => tokensRead(values)));
      expect([...names].filter((token) => !(token in LIGHT)).sort()).toEqual([]);
    });

    describe.each(THEMES)("%s theme", (_name, tokens) => {
      const backdrops = TEXT_SURFACES.map((surface): [string, string] => [
        surface,
        composite(tokens[surface], tokens["--color-surface"]),
      ]);

      it("every text colour is at least 4.5:1 on every surface that holds text", () => {
        const colours = new Set(
          rules
            .filter(({ color, where }) => color && color !== "inherit" && !exempt.includes(where))
            .map(({ color, where }) => tokenName(color) ?? `${where}: ${color}`)
            .filter((token) => token !== ON_FILL),
        );
        expect(colours.size).toBeGreaterThan(2);
        const failures = [...colours].flatMap((fg) =>
          backdrops
            .map(([label, bg]) => ({ pair: `${fg} on ${label}`, ratio: contrastRatio(tokens[fg], bg) }))
            .filter(({ ratio: value }) => !(value >= 4.5)),
        );
        expect(failures).toEqual([]);
      });

      it("every rule that sets both text and background is at least 4.5:1", () => {
        const pairs = rules.filter(
          ({ color, background, where }) => tokenName(color) && tokenName(background) && !exempt.includes(where),
        );
        expect(pairs.length).toBeGreaterThan(5);
        const failures = pairs
          .map(({ where, color, background }) => ({
            where,
            ratio: contrastRatio(
              tokens[tokenName(color)!],
              composite(tokens[tokenName(background)!], tokens["--color-surface"]),
            ),
          }))
          .filter(({ ratio: value }) => !(value >= 4.5));
        expect(failures).toEqual([]);
      });
    });
  });

  // The workspaces above are feature stylesheets. The shell and shared component styles have no such list, so check
  // the whole app: a misspelt token with a fallback paints the fallback in every theme and nothing else notices.
  it("every token an app stylesheet reads is global, apart from the ones named here", () => {
    // A token set on one element reaches only what is inside it, so each is named with the rule that sets it for
    // every rule that reads it. FloatingTutorLauncher.test.tsx checks these values.
    const LOCAL = ["app-shell/AppShell.css .app-shell__main: --tutor-reserve"];
    const SRC = resolve(FEATURES, "..");
    const rules = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".css") && !path.startsWith("landing"))
      .flatMap((path) => cssRules(readFileSync(join(SRC, path), "utf8")).map((rule) => ({ path, ...rule })));
    const global = new Set(
      rules.filter(({ selector }) => selector === ":root").flatMap(({ declarations }) => Object.keys(declarations)),
    );
    expect(global.size).toBeGreaterThan(80);
    const notGlobal = rules.flatMap(({ path, selector, declarations }) =>
      tokensRead(Object.values(declarations).join(" "))
        .filter((token) => !global.has(token))
        // The controls inside .app-shell__main inherit from it, so they count as the same place.
        .map((token) => `${path} ${selector.split(" ")[0]}: ${token}`),
    );
    expect([...new Set(notGlobal)]).toEqual(LOCAL);
  });

  it.each(THEMES)("%s theme text on the action fill is at least 4.5:1 in every state", (_name, tokens) => {
    // Success is a fill for text only on completed step markers.
    for (const fill of [...ACTION_FILLS, "--color-success"]) {
      expect(contrastRatio(tokens[ON_FILL], tokens[fill]), fill).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Translucent backgrounds (dark --badBg is rgba) paint over the canvas, so measure the composite.
  const PAIRS_OVER_CANVAS: Array<[string, string, number]> = [
    ["--color-danger", "--color-danger-bg", 4.5], // danger notices and alerts
  ];

  describe.each(THEMES)("%s theme pairs over the canvas", (_name, tokens) => {
    it.each(PAIRS_OVER_CANVAS)("%s on %s (composited over the canvas) is at least %f:1", (fg, bg, min) => {
      const fgHex = tokens[fg];
      expect(fgHex).toMatch(/^#[0-9a-f]{6}$/i);
      expect(contrastRatio(fgHex, composite(tokens[bg], tokens["--color-canvas"]))).toBeGreaterThanOrEqual(min);
    });
  });
});
