import { describe, expect, it } from 'vitest';
import { ColourPick } from '../src/ui/panels/colourPick';

const OWN = '#c0392b';

describe('a colour pick', () => {
  it('previews each colour other than the material own', () => {
    const pick = new ColourPick(OWN);
    expect(pick.report('input', '#20d040')).toEqual([{ do: 'preview', color: '#20d040' }]);
    expect(pick.report('input', '#2040d0')).toEqual([{ do: 'preview', color: '#2040d0' }]);
    expect(pick.previewing).toBe('#2040d0');
  });

  it('does not repeat a colour it already shows', () => {
    const pick = new ColourPick(OWN);
    pick.report('input', '#20d040');
    expect(pick.report('input', '#20D040')).toEqual([]);
  });

  it('an input with the own colour (Esc in Chrome) ends the preview', () => {
    const pick = new ColourPick(OWN);
    pick.report('input', '#20d040');
    expect(pick.report('input', OWN.toUpperCase())).toEqual([{ do: 'end' }]);
    expect(pick.previewing).toBeNull();
    // Nothing is showing, so there is nothing more to end.
    expect(pick.report('input', OWN)).toEqual([]);
  });

  it('a change to another colour ends the preview and commits', () => {
    const pick = new ColourPick(OWN);
    pick.report('input', '#20d040');
    expect(pick.report('change', '#2040d0')).toEqual([{ do: 'end' }, { do: 'commit', color: '#2040d0' }]);
    expect(pick.previewing).toBeNull();
  });

  it('a change with no input before it commits alone', () => {
    expect(new ColourPick(OWN).report('change', '#2040d0')).toEqual([{ do: 'commit', color: '#2040d0' }]);
  });

  it('a change back to the own colour ends the preview and adds no step', () => {
    const pick = new ColourPick(OWN);
    pick.report('input', '#20d040');
    expect(pick.report('change', OWN)).toEqual([{ do: 'end' }]);
    expect(new ColourPick(OWN).report('change', OWN)).toEqual([]);
  });

  it('a blur or the field going away ends the preview, and a blur before a change still lets it commit', () => {
    for (const event of ['blur', 'gone'] as const) {
      const pick = new ColourPick(OWN);
      pick.report('input', '#20d040');
      expect(pick.report(event)).toEqual([{ do: 'end' }]);
      expect(pick.report(event)).toEqual([]);
    }
    const pick = new ColourPick(OWN);
    pick.report('input', '#20d040');
    pick.report('blur');
    expect(pick.report('change', '#20d040')).toEqual([{ do: 'commit', color: '#20d040' }]);
  });

  it('several picks in a row, each against the colour the material has by then', () => {
    const pick = new ColourPick(OWN);
    pick.report('input', '#20d040');
    expect(pick.report('change', '#20d040')).toEqual([{ do: 'end' }, { do: 'commit', color: '#20d040' }]);
    pick.own = '#20d040';
    // A second pick that goes back to the first colour is a cancel, not a change.
    expect(pick.report('input', '#ff0000')).toEqual([{ do: 'preview', color: '#ff0000' }]);
    expect(pick.report('input', '#20d040')).toEqual([{ do: 'end' }]);
    expect(pick.report('change', '#20d040')).toEqual([]);
    expect(pick.report('input', '#0000ff')).toEqual([{ do: 'preview', color: '#0000ff' }]);
    expect(pick.report('change', '#0000ff')).toEqual([{ do: 'end' }, { do: 'commit', color: '#0000ff' }]);
  });
});
