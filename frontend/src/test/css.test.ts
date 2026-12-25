import { describe, expect, it } from "vitest";
import { cssRules, declarationsOf, tokensRead } from "./css";

const CSS = `
/* .commented { color: red; } */
.a { color: var(--ink); background: var(--bg) }
@media (max-width: 1023px) { .a { color: blue } }
@supports (display: grid) { @media print { .b { margin: 0 !important; } } }
`;

describe("cssRules", () => {
  it("reads a last declaration that has no semicolon, and skips comments", () => {
    expect(cssRules(CSS)[0]).toEqual({
      selector: ".a",
      within: [],
      declarations: { color: "var(--ink)", background: "var(--bg)" },
    });
    expect(cssRules(CSS).some(({ selector }) => selector.includes("commented"))).toBe(false);
  });

  it("names the at-rules around a rule, outermost first", () => {
    const [, media, nested] = cssRules(CSS);
    expect(media.within).toEqual(["@media (max-width: 1023px)"]);
    expect(nested.within).toEqual(["@supports (display: grid)", "@media print"]);
    expect(nested.declarations).toEqual({ margin: "0 !important" });
  });
});

describe("declarationsOf", () => {
  it("tells a conditional rule from the unconditional one", () => {
    expect(declarationsOf(CSS, ".a").color).toBe("var(--ink)");
    expect(declarationsOf(CSS, ".a", "@media (max-width: 1023px)").color).toBe("blue");
  });

  it("refuses to guess when there is no such rule or more than one", () => {
    expect(() => declarationsOf(CSS, ".b")).toThrow("found 0");
    expect(() => declarationsOf(".c { top: 0 } .c { top: 1px }", ".c")).toThrow("found 2");
  });
});

describe("tokensRead", () => {
  it("includes tokens with a fallback and tokens inside one", () => {
    expect(tokensRead("var(--a, var(--b)) solid var( --c )")).toEqual(["--a", "--b", "--c"]);
  });
});
