import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** `src/style.css` as rules, for the tests that check it (comments removed). */
export interface CssRule {
  /** The at-rules around it, outermost first, for example `@media (forced-colors: active)`. */
  within: string[];
  selectors: string[];
  declarations: Map<string, string>;
}

export const CSS = readFileSync(join(__dirname, '../src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

export function parseCss(css: string, within: string[] = []): CssRule[] {
  const rules: CssRule[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    let depth = 1;
    let close = open;
    while (depth > 0) {
      close++;
      if (close >= css.length) throw new Error('Unclosed rule');
      if (css[close] === '{') depth++;
      else if (css[close] === '}') depth--;
    }
    const head = css.slice(i, open).trim();
    const body = css.slice(open + 1, close);
    if (head.startsWith('@')) rules.push(...parseCss(body, [...within, head]));
    else
      rules.push({
        within,
        selectors: splitSelectors(head),
        declarations: new Map(
          body
            .split(';')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]),
        ),
      });
    i = close + 1;
  }
  return rules;
}

/** Splits a selector list at its commas, but not at those inside `:is(…)` or `:not(…)`. */
function splitSelectors(head: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < head.length; i++) {
    if (head[i] === '(') depth++;
    else if (head[i] === ')') depth--;
    else if (head[i] === ',' && depth === 0) {
      out.push(head.slice(from, i));
      from = i + 1;
    }
  }
  out.push(head.slice(from));
  return out.map((s) => s.replace(/\s+/g, ' ').trim());
}

export const RULES = parseCss(CSS);

/** The rules inside the at-rules `within` (none: top level), that name `selector`. */
export function rulesFor(selector: string, within: string[] = []): CssRule[] {
  return RULES.filter((r) => r.within.join() === within.join() && r.selectors.includes(selector));
}
