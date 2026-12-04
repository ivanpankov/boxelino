import { describe, expect, it } from 'vitest';
import { GUIDE_URL, openGuide } from '../src/app/guide';

describe('opening the user guide', () => {
  it('asks for a new tab with no handle on the app, at the published address', () => {
    const opened: unknown[][] = [];
    openGuide({ open: (...args: unknown[]) => (opened.push(args), null) });
    expect(opened).toEqual([[GUIDE_URL, '_blank', 'noopener']]);
    expect(GUIDE_URL).toBe('https://ivanpankov.github.io/boxelino/');
  });
});
