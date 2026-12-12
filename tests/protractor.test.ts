import { beforeEach, describe, expect, it } from 'vitest';
import { ProtractorTool } from '../src/tools/ProtractorTool';
import { routeKey } from '../src/input/vcbKeys';
import { parseSlope } from '../src/units/parse';
import { P, World } from './helpers';

let w: World;
let tool: ProtractorTool;

beforeEach(() => {
  w = new World('top');
  tool = new ProtractorTool();
  w.use(tool);
});

function guide() {
  const g = [...w.model.root.guides.values()][0];
  if (g?.kind !== 'line') throw new Error('expected a guide line');
  return g;
}

describe('Protractor', () => {
  it('makes a guide line through the centre at a typed angle', () => {
    w.click(P(500, 500));
    w.click(P(1500, 500)); // reference along +x
    expect(tool.onVcbInput('45')).toBe(true);
    const g = guide();
    expect(g.origin.distanceTo(P(500, 500))).toBeLessThan(1e-6);
    expect(g.dir.x).toBeCloseTo(Math.SQRT1_2, 6);
    expect(g.dir.y).toBeCloseTo(Math.SQRT1_2, 6);
    w.history.undo();
    expect(w.model.root.guides.size).toBe(0);
  });

  it('takes a slope as rise:run', () => {
    w.click(P(0, 0));
    w.click(P(1000, 0));
    expect(tool.onVcbInput('1:1')).toBe(true);
    expect(guide().dir.y).toBeCloseTo(Math.SQRT1_2, 6);
    expect(parseSlope('1:0')).toBeNull();
    expect(parseSlope('3 : 4')).toBeCloseTo(0.75);
  });

  it('takes 1:2 typed key by key, as the keyboard sends it', () => {
    w.click(P(0, 0));
    w.click(P(1000, 0));
    let text = '';
    for (const key of '1:2') if (routeKey(key, text.length > 0) === 'vcb') text += key;
    expect(text).toBe('1:2');
    expect(tool.onVcbInput(text)).toBe(true);
    const g = guide();
    expect((Math.atan2(g.dir.y, g.dir.x) * 180) / Math.PI).toBeCloseTo(26.565, 2);
  });

  it('snaps the clicked angle to 15° steps near the protractor', () => {
    w.click(P(500, 500));
    w.click(P(1500, 500));
    w.hoverAt(P(500 + 100, 500 + 60)); // about 31° and close to the centre
    w.click(P(500 + 100, 500 + 60));
    const g = guide();
    expect((Math.atan2(g.dir.y, g.dir.x) * 180) / Math.PI).toBeCloseTo(30, 3);
  });

  it('takes the clicked angle as it is while Alt is held, near the protractor too', () => {
    w.click(P(500, 500));
    w.click(P(1500, 500));
    const at = P(500 + 100, 500 + 60); // about 31° and close to the centre
    w.hoverAt(at, { noSnap: true });
    expect(tool.vcbValue()).toBe('31.0°');
    w.click(at, { modifiers: { noSnap: true } });
    const g = guide();
    expect((Math.atan2(g.dir.y, g.dir.x) * 180) / Math.PI).toBeCloseTo(30.964, 2);
  });

  it('rejects a typed angle before the reference is set', () => {
    w.click(P(0, 0));
    expect(tool.onVcbInput('30')).toBe(false);
  });
});
