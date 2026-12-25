import postcss, { type AtRule, type Container, type Document, type Rule } from "postcss";

/**
 * Reads a stylesheet for tests that check what it declares. jsdom does no
 * layout and drops much of what it cannot parse, so those tests read the source.
 */
export interface CssRule {
  selector: string;
  /** The at-rules around the rule, outermost first, e.g. `@media (max-width: 1023px)`. Empty at top level. */
  within: string[];
  /** The value each property ends up with in this rule. */
  declarations: Record<string, string>;
}

function enclosingAtRules(rule: Rule): string[] {
  const preludes: string[] = [];
  let parent: Container | Document | undefined = rule.parent;
  while (parent && parent.type !== "root") {
    if (parent.type === "atrule") {
      const { name, params } = parent as AtRule;
      preludes.unshift(`@${name} ${params}`.trim());
    }
    parent = parent.parent as Container | Document | undefined;
  }
  return preludes;
}

export function cssRules(css: string): CssRule[] {
  const rules: CssRule[] = [];
  postcss.parse(css).walkRules((rule) => {
    const declarations: Record<string, string> = {};
    rule.each((node) => {
      if (node.type === "decl") declarations[node.prop] = node.important ? `${node.value} !important` : node.value;
    });
    rules.push({ selector: rule.selector, within: enclosingAtRules(rule), declarations });
  });
  return rules;
}

/**
 * The declarations of the one rule with exactly this selector, at top level or
 * directly inside `within`. Throws unless there is exactly one, so an assertion
 * can never read a different block from the one it names.
 */
export function declarationsOf(css: string, selector: string, within?: string): Record<string, string> {
  const matches = cssRules(css).filter(
    (rule) => rule.selector === selector && rule.within.join(" ") === (within ?? ""),
  );
  if (matches.length !== 1) {
    throw new Error(`expected one rule for ${within ? `${within} ` : ""}${selector}, found ${matches.length}`);
  }
  return matches[0].declarations;
}

/** Every custom property a value reads, including ones with a fallback and ones inside a fallback. */
export function tokensRead(value: string): string[] {
  return [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]);
}
