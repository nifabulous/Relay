/// <reference types="node" />
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { declarationsOf } from "../test/css";

/**
 * The app and the landing page are separate bundles with one palette
 * (DESIGN.md "Colour"). Each has its own token file, because the landing page
 * must not load app code. This holds the two files equal, theme by theme.
 */
const here = dirname(fileURLToPath(import.meta.url));
const APP_CSS = readFileSync(resolve(here, "tokens.css"), "utf8");
const LANDING_CSS = readFileSync(resolve(here, "../landing/client/styles/tokens.css"), "utf8");

/** App token: the landing token it must equal. */
const SAME: Record<string, string> = {
  "--color-action": "--acc",
  "--color-action-hover": "--accInk",
  "--color-action-pressed": "--accInk",
  "--color-action-surface": "--accBg",
  "--color-action-border": "--accLine",
  "--color-on-action": "--surface",
  "--color-on-danger": "--surface",
  "--color-action-fill": "--accFill",
  "--color-action-fill-hover": "--accFillHover",
  "--color-on-action-fill": "--onAcc",
  "--shade-action-fill": "--priShade",
  "--color-control": "--ghost",
  "--color-control-hover": "--ghostHover",
  "--color-ink-strong": "--ink",
  "--color-ink": "--ink2",
  "--color-ink-muted": "--muted",
  "--color-canvas": "--bg",
  "--color-surface": "--surface",
  "--color-surface-2": "--tint",
  "--color-surface-3": "--cell",
  "--color-border": "--line",
  "--color-border-strong": "--line2",
  "--color-floating-border": "--n500",
  "--color-success": "--ok",
  "--color-success-bg": "--tint",
  "--color-success-border": "--line2",
  "--color-warning": "--warn",
  "--color-warning-bg": "--tint",
  "--color-warning-border": "--line2",
  "--color-danger": "--bad",
  "--color-danger-bg": "--badBg",
  "--color-danger-border": "--badLine",
  "--font-ui": "--font-sans",
  "--font-mono": "--font-mono",
};

/** Tokens for things the landing page does not have. */
const APP_ONLY = ["--color-danger-hover"];

function theme(css: string, selector: string | null) {
  const tokens = { ...declarationsOf(css, ":root"), ...(selector ? declarationsOf(css, selector) : {}) };
  const follow = (value: string): string => {
    const target = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    return target && target in tokens ? follow(tokens[target]) : value;
  };
  return (name: string) => follow(tokens[name] ?? `${name} is not defined`).toLowerCase();
}

describe("the app and the landing page share one palette", () => {
  it("maps every colour token the app defines", () => {
    const colours = Object.keys(declarationsOf(APP_CSS, ":root")).filter((name) => /^--(color|shade)-/.test(name));
    expect(colours.filter((name) => !(name in SAME))).toEqual(APP_ONLY);
  });

  it.each([
    ["light", null],
    ["dark", ':root[data-theme="dark"]'],
    ["black", ':root[data-theme="black"]'],
  ])("%s values are equal", (_name, selector) => {
    const app = theme(APP_CSS, selector);
    const landing = theme(LANDING_CSS, selector);
    const differ = Object.entries(SAME)
      .filter(([ours, theirs]) => app(ours) !== landing(theirs))
      .map(([ours, theirs]) => `${ours} ${app(ours)} / ${theirs} ${landing(theirs)}`);
    expect(differ).toEqual([]);
  });
});
