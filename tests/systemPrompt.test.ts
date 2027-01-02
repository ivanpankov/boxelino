import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BRIDGE_INSTRUCTIONS, SYSTEM_PROMPT, WORKING_NOTES } from '../src/agent/systemPrompt';

describe('system prompt and bridge instructions', () => {
  it('keeps the in-app system prompt byte-identical to the recorded text', () => {
    // Recorded from the single-string prompt on 2026-11-21, before WORKING_NOTES was split out, and
    // again on 2026-12-03, when only the product name in it had changed, and on 2026-12-09, when the
    // Materials note (textures) was added to WORKING_NOTES, and on the same day the fillet note, and on
    // 2026-12-15, when the note on painting a group (repaint_contents) was added to the Materials notes, and
    // on 2026-12-20, when the textures note began to say that the list is the person's own, and on
    // 2027-01-02, when the note on loop_cut was added.
    expect(SYSTEM_PROMPT.length).toBe(3259);
    expect(createHash('sha256').update(SYSTEM_PROMPT).digest('hex')).toBe(
      '252de5b3dbbb64cb421e3d8bafde037337093b5b9400dbcd5f1fa1b390f50918',
    );
    expect(SYSTEM_PROMPT).toContain(WORKING_NOTES);
  });

  it('gives the bridge the same working notes and units', () => {
    expect(BRIDGE_INSTRUCTIONS).toContain(WORKING_NOTES);
    expect(BRIDGE_INSTRUCTIONS).toContain('millimetres');
    expect(BRIDGE_INSTRUCTIONS).toContain('Z is up');
  });

  it('tells both hosts that textures exist and how to use them, with no per-session data', () => {
    for (const text of [SYSTEM_PROMPT, BRIDGE_INSTRUCTIONS]) {
      for (const word of ['list_textures', 'create_material', 'paint', 'capture_view']) expect(text).toContain(word);
    }
    const notes = WORKING_NOTES.slice(WORKING_NOTES.indexOf('Materials\n'), WORKING_NOTES.indexOf('How to work'));
    expect(notes).not.toMatch(/\d{4}-\d{2}-\d{2}|m\d+\b/); // no date, no material id
  });

  it('tells the bridge client to read the selection and the edit context itself', () => {
    expect(BRIDGE_INSTRUCTIONS).toContain('get_selection');
    expect(BRIDGE_INSTRUCTIONS).toContain('get_model_summary');
    expect(BRIDGE_INSTRUCTIONS).toContain('edit context');
  });

  it('never mentions the context note or the pane in the bridge instructions', () => {
    expect(BRIDGE_INSTRUCTIONS).not.toContain('<context>');
    expect(BRIDGE_INSTRUCTIONS.toLowerCase()).not.toContain('pane');
    expect(BRIDGE_INSTRUCTIONS).not.toContain('whole reply');
  });
});
