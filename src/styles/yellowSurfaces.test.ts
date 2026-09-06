import { describe, expect, it } from 'vitest';
// Read through Vite rather than the filesystem: this suite runs in jsdom, where
// there are no node built-ins to reach for.
import CSS from '@/styles/globals.css?raw';

/** Both are light surfaces. Text on them is only ever legible in ink. */
const YELLOWS = ['var(--saffron)', 'var(--meta-lime)'];

interface Rule { selector: string; body: string }

function rulesPaintingYellow(): Rule[] {
  const found: Rule[] = [];
  for (const match of CSS.matchAll(/(?<sel>[^{}@]+)\{(?<body>[^{}]*)\}/g)) {
    const body = match.groups!.body;
    const backgrounds = [...body.matchAll(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/g)].map((m) => m[1]);
    if (!backgrounds.some((declaration) => YELLOWS.some((yellow) => declaration.includes(yellow)))) continue;
    // The last line of the selector, so a rule inside @media reads cleanly.
    found.push({ selector: match.groups!.sel.trim().split('\n').at(-1)!.trim(), body });
  }
  return found;
}

describe('yellow surfaces', () => {
  it('finds the rules it is meant to be guarding', () => {
    // A rename that silently matched nothing would make this suite pass for the
    // wrong reason.
    expect(rulesPaintingYellow().length).toBeGreaterThan(10);
  });

  /**
   * "Watch these pools" sat in the rebalance rail, which sets `color:
   * var(--paper)` on its dark background. The button painted itself saffron and
   * said nothing about text, so it inherited near-white and rendered at a 1.4:1
   * contrast ratio.
   *
   * A rule cannot know what it will be nested inside, so the fix is not to find
   * the bad pairings but to remove the chance of one: paint a light surface and
   * you state its foreground too.
   */
  it('never leaves the text colour to inheritance', () => {
    const inheriting = rulesPaintingYellow()
      .filter((rule) => !/(?:^|;)\s*color\s*:/.test(rule.body))
      .map((rule) => rule.selector);
    expect(inheriting).toEqual([]);
  });

  it('never puts white on yellow', () => {
    const white = rulesPaintingYellow()
      .filter((rule) => /(?:^|;)\s*color\s*:\s*(#fff|#ffffff|white|var\(--paper\)|rgba?\(\s*255)/i.test(rule.body))
      .map((rule) => rule.selector);
    expect(white).toEqual([]);
  });
});
