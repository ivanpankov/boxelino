import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BRIDGE_INSTRUCTIONS, SYSTEM_PROMPT, WORKING_NOTES } from '../src/agent/systemPrompt';

describe('system prompt and bridge instructions', () => {
  it('keeps the in-app system prompt byte-identical to the recorded text', () => {
    // Recorded from the single-string prompt on 2026-11-21, before WORKING_NOTES was split out, and
    // again on 2026-12-03, when only the product name in it had changed.
    expect(SYSTEM_PROMPT.length).toBe(1992);
    expect(createHash('sha256').update(SYSTEM_PROMPT).digest('hex')).toBe(
      '23100a5c8a09442564a6d0975bdf3de06246c181f8fd6db7de1d25b5b9eeb0fc',
    );
    expect(SYSTEM_PROMPT).toContain(WORKING_NOTES);
  });

  it('gives the bridge the same working notes and units', () => {
    expect(BRIDGE_INSTRUCTIONS).toContain(WORKING_NOTES);
    expect(BRIDGE_INSTRUCTIONS).toContain('millimetres');
    expect(BRIDGE_INSTRUCTIONS).toContain('Z is up');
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
