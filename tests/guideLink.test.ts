import { describe, expect, it } from 'vitest';
import { SITE_URL } from '../guide/.vitepress/site';
import { GUIDE_URL, openGuide } from '../src/app/guide';

describe('opening the user guide', () => {
  it('asks for a new tab with no handle on the app, at the published address', () => {
    const opened: unknown[][] = [];
    openGuide({ open: (...args: unknown[]) => (opened.push(args), null) });
    expect(opened).toEqual([[GUIDE_URL, '_blank', 'noopener']]);
    expect(GUIDE_URL).toBe('https://ivanpankov.github.io/boxelino/');
  });

  it('is the address the guide is built for', () => {
    expect(GUIDE_URL).toBe(SITE_URL);
  });
});
