import { describe, expect, it } from 'vitest';
import { createNavigationTools } from '../src/tools/NavigationTool';
import { PAN_CURSOR, PAN_ICON } from '../src/tools/panCursor';

/** The Pan tool's pointer. How it looks in a browser is checked by eye. */
describe('Pan pointer', () => {
  const parts = /^url\("data:image\/svg\+xml,([^"]+)"\) (\d+) (\d+), (\w+)$/.exec(PAN_CURSOR)!;
  const svg = decodeURIComponent(parts[1]!);

  it('is a 32 px SVG acting at its centre, with the system move pointer to fall back on', () => {
    expect(svg).toContain('width="32" height="32"');
    expect(parts.slice(2)).toEqual(['16', '16', 'move']);
  });

  it('is the Pan tool pointer, drawn as the Pan toolbar icon', () => {
    const pan = createNavigationTools().find((t) => t.id === 'pan')!;
    expect(pan.cursor).toBe(PAN_CURSOR);
    expect(pan.icon).toBe(PAN_ICON);
    expect(svg).toContain(PAN_ICON);
  });

  it('draws white under dark', () => {
    expect(svg.indexOf('#fff')).toBeLessThan(svg.indexOf('#111827'));
    expect(PAN_ICON).not.toMatch(/stroke|fill/);
  });
});
