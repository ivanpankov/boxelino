import { describe, expect, it } from 'vitest';
import { createNavigationTools } from '../src/tools/NavigationTool';
import { ORBIT_CURSOR, ORBIT_ICON } from '../src/tools/orbitCursor';

/** How the pointer and the icon look in a browser is checked by eye. */
describe('Orbit pointer and icon', () => {
  const parts = /^url\("data:image\/svg\+xml,([^"]+)"\) (\d+) (\d+), (\w+)$/.exec(ORBIT_CURSOR)!;
  const svg = decodeURIComponent(parts[1]!);
  const orbit = createNavigationTools().find((t) => t.id === 'orbit')!;
  const geometry = (source: string) => source.match(/ (?:d|cx|cy|r)="[^"]*"/g)!;

  it('is a 32 px SVG acting at its centre, with the system grab hand to fall back on', () => {
    expect(svg).toContain('width="32" height="32"');
    expect(parts.slice(2)).toEqual(['16', '16', 'grab']);
  });

  it('are the Orbit tool pointer and icon', () => {
    expect(orbit.cursor).toBe(ORBIT_CURSOR);
    expect(orbit.icon).toBe(ORBIT_ICON);
  });

  it('draw the same shapes, the pointer over a white halo and the icon in the text colour', () => {
    // The pointer has every shape twice: white, then dark.
    expect(geometry(svg)).toEqual([...geometry(ORBIT_ICON), ...geometry(ORBIT_ICON)]);
    expect(svg.indexOf('#111827')).toBeGreaterThan(svg.lastIndexOf('#fff'));
    expect(ORBIT_ICON).toContain('fill="currentColor"');
    expect(ORBIT_ICON).not.toContain('#');
  });
});
