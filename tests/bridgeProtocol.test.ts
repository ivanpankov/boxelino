import { describe, expect, it } from 'vitest';
import { DEFAULT_BRIDGE_PORT, toolSetHash } from '../src/agent/bridgeProtocol';
import { AGENT_TOOLS } from '../src/agent/tools';

describe('bridge protocol', () => {
  it('uses port 47321 by default', () => {
    expect(DEFAULT_BRIDGE_PORT).toBe(47321);
  });

  it('hashes the tool set to the same short string every time', () => {
    const hash = toolSetHash(AGENT_TOOLS);
    expect(hash).toMatch(/^[0-9a-f]{8}$/);
    expect(toolSetHash(AGENT_TOOLS)).toBe(hash);
    expect(toolSetHash([...AGENT_TOOLS])).toBe(hash);
  });

  it("changes when one tool's description changes", () => {
    const changed = AGENT_TOOLS.map((tool, i) => (i === 5 ? { ...tool, description: `${tool.description} ` } : tool));
    expect(toolSetHash(changed)).not.toBe(toolSetHash(AGENT_TOOLS));
  });

  it("changes when one tool's schema changes", () => {
    const changed = AGENT_TOOLS.map((tool, i) =>
      i === 9 ? { ...tool, input_schema: { ...tool.input_schema, required: [] } } : tool,
    );
    expect(toolSetHash(changed)).not.toBe(toolSetHash(AGENT_TOOLS));
  });

  it('changes when tools are reordered, added or removed', () => {
    const base = toolSetHash(AGENT_TOOLS);
    expect(toolSetHash([...AGENT_TOOLS].reverse())).not.toBe(base);
    expect(toolSetHash(AGENT_TOOLS.slice(1))).not.toBe(base);
    expect(toolSetHash([...AGENT_TOOLS, { name: 'x', description: 'y', input_schema: {} }])).not.toBe(base);
  });
});
