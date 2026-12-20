import { describe, expect, it } from 'vitest';
import { checklistActionLabel, selectAllState } from '../src/ui/TextureChecklistDialog';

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
