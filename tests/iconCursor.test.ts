import { describe, expect, it } from 'vitest';
import { createTools } from '../src/tools/catalog';
import { iconCursor } from '../src/tools/iconCursor';
import { MOVE_CURSOR } from '../src/tools/moveCursor';
import { ORBIT_CURSOR } from '../src/tools/orbitCursor';
import { PAN_CURSOR } from '../src/tools/panCursor';
import { ROTATE_CURSOR } from '../src/tools/rotateCursor';
import type { ToolPointerEvent } from '../src/input/types';
import { NO_MODIFIERS } from './helpers';

/** Icon pointers. How they look in a browser is checked by eye. */
describe('Icon pointers', () => {
  const tools = Object.values(createTools()).flat();
  const WITH_ICON = {
    line: 'crosshair',
    eraser: 'not-allowed',
    pushpull: 'crosshair',
    align: 'crosshair',
    rectangle: 'crosshair',
    circle: 'crosshair',
    polygon: 'crosshair',
    arc: 'crosshair',
    tape: 'crosshair',
    protractor: 'crosshair',
    dimension: 'crosshair',
    offset: 'crosshair',
    fillet: 'crosshair',
    loopCut: 'crosshair',
    followMe: 'crosshair', // Sweep (stored id)
    text: 'crosshair',
    section: 'crosshair',
    paint: 'cell',
    scale: 'nesw-resize',
  };
  const parse = (cursor: string) => {
    const parts = /^url\("data:image\/svg\+xml,([^"]+)"\) (\d+) (\d+), ([\w-]+)$/.exec(cursor)!;
    return { svg: decodeURIComponent(parts[1]!), hotspot: [parts[2], parts[3]], fallback: parts[4] };
  };

  it.each(Object.entries(WITH_ICON))('%s shows its own toolbar icon as its pointer', (id, fallback) => {
    const tool = tools.find((t) => t.id === id)!;
    expect(tool.cursor).toBe(iconCursor(tool.icon, fallback));
    const pointer = parse(tool.cursor);
    expect(pointer.svg).toContain(tool.icon);
    expect(pointer.fallback).toBe(fallback);
    // An icon that brought its own colour or line width would lose the pointer's dark and white.
    expect(tool.icon).not.toMatch(/stroke|fill/);
  });

  it('leaves the other tools their own pointers', () => {
    const others = tools.filter((t) => !(t.id in WITH_ICON));
    expect(Object.fromEntries(others.map((t) => [t.id, t.cursor]))).toEqual({
      select: 'default',
      move: MOVE_CURSOR,
      rotate: ROTATE_CURSOR,
      orbit: ORBIT_CURSOR,
      pan: PAN_CURSOR,
      zoom: 'zoom-in',
    });
  });

  it('leaves the system cross to Paint Bucket while it picks up a material', () => {
    const paint = tools.find((t) => t.id === 'paint')!;
    paint.onPointerMove({ modifiers: { ...NO_MODIFIERS, sample: true }, pick: null } as ToolPointerEvent);
    expect(paint.cursor).toBe('crosshair');
  });

  it('is a 32 px SVG acting in the open middle of its cross', () => {
    const { svg, hotspot } = parse(iconCursor('<path d="M4 4h16"/>', 'crosshair'));
    expect(svg).toContain('width="32" height="32"');
    expect(hotspot).toEqual(['9', '9']);
    expect(/ d="(M14 9[^"]*)"/.exec(svg)![1]).toBe('M14 9L18 9M9 14L9 18M4 9L0 9M9 4L9 0');
  });

  it('draws white under dark, and keeps a faint part of the icon solid in the white', () => {
    const faint = '<path d="M4 8l8-4" opacity=".5"/>';
    const { svg } = parse(iconCursor(faint, 'crosshair'));
    expect(svg.indexOf('#fff')).toBeLessThan(svg.indexOf('#111827'));
    expect(svg.match(/opacity/g)).toHaveLength(1);
    expect(svg.indexOf(faint)).toBeGreaterThan(svg.indexOf('#111827'));
  });
});
