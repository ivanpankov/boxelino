import { describe, expect, it } from 'vitest';
import {
  ChecklistState,
  checklistActionLabel,
  checklistItemName,
  selectAllState,
} from '../src/ui/TextureChecklistDialog';

describe('the texture checklist dialog', () => {
  it('names the button with the verb alone while none is ticked, and with the count after', () => {
    expect(checklistActionLabel('Remove', 0)).toBe('Remove');
    expect(checklistActionLabel('Remove', 1)).toBe('Remove 1');
    expect(checklistActionLabel('Export', 12)).toBe('Export 12');
  });

  it('shows Select all as clear, mixed or ticked', () => {
    expect(selectAllState(0, 3)).toEqual({ checked: false, indeterminate: false });
    expect(selectAllState(2, 3)).toEqual({ checked: false, indeterminate: true });
    expect(selectAllState(3, 3)).toEqual({ checked: true, indeterminate: false });
  });

  it('does not show an empty list as all ticked', () => {
    expect(selectAllState(0, 0)).toEqual({ checked: false, indeterminate: false });
  });
});

describe('the checklist by group', () => {
  const items = [
    { group: 'Metal' as string | undefined },
    { group: 'Wood' },
    { group: undefined },
    { group: 'Wood' },
    { group: 'Roofing' },
    { group: 'Wood', unavailable: 'already in Textures' },
  ];

  it('lists the groups known first, then own ones by name, then Other, each with its items by position', () => {
    const state = new ChecklistState(items);
    expect(state.groups.map((g) => g.label)).toEqual(['Wood', 'Metal', 'Roofing', 'Other']);
    expect(state.groups[0]!.indexes).toEqual([1, 3, 5]);
    expect(state.groups[3]!.indexes).toEqual([2]);
  });

  it('ticks a whole group, and shows the group as mixed when only part of it is ticked', () => {
    const state = new ChecklistState(items);
    const wood = state.groups[0]!;
    expect(state.groupState(wood)).toEqual({ checked: false, indeterminate: false, disabled: false });
    state.tick(1, true);
    expect(state.groupState(wood)).toEqual({ checked: false, indeterminate: true, disabled: false });
    state.tickGroup(wood, true);
    // The group counts only what can be ticked: the one that is already there does not keep it mixed.
    expect(state.groupState(wood)).toEqual({ checked: true, indeterminate: false, disabled: false });
    expect(state.chosen()).toEqual([1, 3]);
    state.tickGroup(wood, false);
    expect(state.chosen()).toEqual([]);
  });

  it('counts the ticked ones for the button', () => {
    const state = new ChecklistState(items);
    state.tickGroup(state.groups[0]!, true);
    expect(state.count()).toBe(2);
    expect(checklistActionLabel('Add', state.count())).toBe('Add 2');
  });

  it('skips an unavailable item on Select all, and when it is clicked', () => {
    const state = new ChecklistState(items);
    state.tickAll(true);
    expect(state.chosen()).toEqual([0, 1, 2, 3, 4]);
    expect(state.allState()).toEqual({ checked: true, indeterminate: false, disabled: false });
    state.tick(5, true);
    expect(state.isTicked(5)).toBe(false);
    state.tickAll(false);
    expect(state.count()).toBe(0);
  });

  it('disables the box of a group or list that has nothing to tick', () => {
    const state = new ChecklistState([{ group: 'Wood', unavailable: 'already in Textures' }]);
    expect(state.groupState(state.groups[0]!).disabled).toBe(true);
    expect(state.allState().disabled).toBe(true);
    expect(state.allState().checked).toBe(false);
  });

  it('gives the chosen positions in the order the items were given, whatever the order they were ticked in', () => {
    const state = new ChecklistState(items);
    state.tick(4, true);
    state.tick(0, true);
    expect(state.chosen()).toEqual([0, 4]);
  });

  it('names a box with its reason when it cannot be ticked', () => {
    expect(checklistItemName({ name: 'Oak' })).toBe('Oak');
    expect(checklistItemName({ name: 'Oak', unavailable: 'already in Textures' })).toBe('Oak, already in Textures');
  });
});
