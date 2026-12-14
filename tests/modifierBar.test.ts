import { describe, expect, it } from 'vitest';
import { ModifierBarVisibility } from '../src/app/ModifierBarVisibility';
import { FlagOverrides, type FlagControl, TOUCH_TOGGLES, controlsFor } from '../src/input/touchToggles';
import type { ModifierState } from '../src/input/types';

/** The flags a bar forces, as the input sees them: a flag is set or (null) left to the keyboard. */
function overrides() {
  const set = new Map<keyof ModifierState, boolean>();
  const flags = new FlagOverrides((flag, value) => (value === null ? set.delete(flag) : set.set(flag, value)));
  return { set, flags };
}

const flagControl = (id: string) =>
  controlsFor(['selectModes', 'eraserModes', 'paintModes', 'copy', 'noSnap']).find(
    (c): c is FlagControl => c.id === id && c.kind === 'flag',
  )!;

describe('FlagOverrides', () => {
  it('forces a flag on until it is tapped off', () => {
    const { set, flags } = overrides();
    const copy = flagControl('copy');
    flags.toggle(copy, TOUCH_TOGGLES.copy);
    expect(set.get('copy')).toBe(true);
    expect(flags.isOn(copy)).toBe(true);
    flags.toggle(copy, TOUCH_TOGGLES.copy);
    expect(set.has('copy')).toBe(false); // back to what the keyboard says
    expect(flags.isOn(copy)).toBe(false);
  });

  it('turns the others of a group off when one is turned on', () => {
    const { set, flags } = overrides();
    const modes = TOUCH_TOGGLES.selectModes;
    flags.toggle(flagControl('add'), modes);
    flags.toggle(flagControl('subtract'), modes);
    expect([...set]).toEqual([['selectSubtract', true]]);
    expect(flags.isOn(flagControl('add'))).toBe(false);
  });

  it('lets the flags of paint modes stand together: Fill with Replace replaces connected faces', () => {
    const { set, flags } = overrides();
    flags.toggle(flagControl('fill'), TOUCH_TOGGLES.paintModes);
    flags.toggle(flagControl('replace'), TOUCH_TOGGLES.paintModes);
    expect([...set.keys()].sort()).toEqual(['fill', 'replace']);
  });

  it('lets go of everything on reset, which a tool switch does', () => {
    const { set, flags } = overrides();
    flags.toggle(flagControl('copy'), TOUCH_TOGGLES.copy);
    flags.toggle(flagControl('noSnap'), TOUCH_TOGGLES.noSnap);
    flags.toggle(flagControl('hide'), TOUCH_TOGGLES.eraserModes);
    flags.reset();
    expect(set.size).toBe(0);
    expect(flags.isOn(flagControl('copy'))).toBe(false);
  });
});

describe('ModifierBarVisibility', () => {
  function prefs(initial?: string) {
    const store = new Map<string, string>(initial ? [['boxelino.modifierBar', initial]] : []);
    return { store, get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => void store.set(k, v) };
  }

  it('is left to the device: hidden for a mouse, shown for a coarse pointer', () => {
    expect(new ModifierBarVisibility(prefs(), () => false).visible).toBe(false);
    expect(new ModifierBarVisibility(prefs(), () => true).visible).toBe(true);
  });

  it('shows once a finger or a pen has been seen, and says so', () => {
    const v = new ModifierBarVisibility(prefs(), () => false);
    let changes = 0;
    v.onChange = () => changes++;
    v.touchSeen();
    v.touchSeen();
    expect([v.visible, changes]).toEqual([true, 1]);
  });

  it('follows the View menu over the device, and remembers the choice', () => {
    const p = prefs();
    const v = new ModifierBarVisibility(p, () => true);
    v.choose(false);
    v.touchSeen();
    expect(v.visible).toBe(false);
    expect(p.store.get('boxelino.modifierBar')).toBe('off');
    expect(new ModifierBarVisibility(p, () => true).visible).toBe(false);
    expect(new ModifierBarVisibility(prefs('on'), () => false).visible).toBe(true);
  });

  it('ignores a damaged setting', () => {
    expect(new ModifierBarVisibility(prefs('maybe'), () => false).visible).toBe(false);
  });
});
