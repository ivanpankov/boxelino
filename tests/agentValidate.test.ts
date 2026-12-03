import { describe, expect, it } from 'vitest';
import { ModelApi } from '../src/agent/ModelApi';
import { runTool } from '../src/agent/tools';
import { type JsonSchema, unsupportedKeywords, validate } from '../src/agent/validate';
import { headlessHost } from './helpers';

const point: JsonSchema = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const schema: JsonSchema = {
  type: 'object',
  properties: {
    at: point,
    count: { type: 'integer', minimum: 1, maximum: 10 },
    size: { type: 'number', minimum: 0 },
    side: { type: 'string', enum: ['front', 'back'] },
    closed: { type: 'boolean' },
    path: { type: 'array', items: point, minItems: 2 },
  },
  required: ['at'],
  additionalProperties: false,
};

describe('validate', () => {
  it('accepts input that fits, with optional properties left out', () => {
    expect(validate(schema, { at: [0, 0, 0] })).toBeNull();
    expect(
      validate(schema, {
        at: [1, 2, 3],
        count: 3,
        size: 0,
        side: 'back',
        closed: true,
        path: [
          [0, 0, 0],
          [1, 1, 1],
        ],
      }),
    ).toBeNull();
  });

  it('names the first problem: wrong types', () => {
    expect(validate(schema, 'box')).toBe('input must be an object');
    expect(validate(schema, [])).toBe('input must be an object');
    expect(validate(schema, { at: [0, 0, 0], closed: 'yes' })).toBe('input.closed must be true or false');
    expect(validate(schema, { at: [0, 0, 0], side: 3 })).toBe('input.side must be a string');
    expect(validate(schema, { at: [0, 0, 0], size: '2' })).toBe('input.size must be a number');
    expect(validate(schema, { at: [0, 0, 0], size: Number.NaN })).toBe('input.size must be a number');
    expect(validate(schema, { at: [0, 0, 0], count: 2.5 })).toBe('input.count must be a whole number');
    expect(validate(schema, { at: { x: 0 } })).toBe('input.at must be a list');
    expect(validate(schema, { at: [0, 'a', 0] })).toBe('input.at[1] must be a number');
  });

  it('names the first problem: missing, extra, out of range, not in the list', () => {
    expect(validate(schema, {})).toBe('input.at is required');
    expect(validate(schema, { at: [0, 0, 0], colour: 'red' })).toBe('input.colour is not an expected property');
    expect(validate(schema, { at: [0, 0, 0], count: 0 })).toBe('input.count must be at least 1');
    expect(validate(schema, { at: [0, 0, 0], count: 11 })).toBe('input.count must be at most 10');
    expect(validate(schema, { at: [0, 0, 0], size: -1 })).toBe('input.size must be at least 0');
    expect(validate(schema, { at: [0, 0, 0], side: 'top' })).toBe('input.side must be one of front, back');
  });

  it('checks that points have exactly three numbers, also inside lists', () => {
    expect(validate(schema, { at: [0, 0] })).toBe('input.at must have at least 3 items');
    expect(validate(schema, { at: [0, 0, 0, 0] })).toBe('input.at must have at most 3 items');
    expect(validate(schema, { at: [0, 0, 0], path: [[0, 0, 0]] })).toBe('input.path must have at least 2 items');
    expect(
      validate(schema, {
        at: [0, 0, 0],
        path: [
          [0, 0, 0],
          [1, 1],
        ],
      }),
    ).toBe('input.path[1] must have at least 3 items');
  });

  it('lists keywords it does not understand', () => {
    expect(unsupportedKeywords(schema)).toEqual([]);
    expect(
      unsupportedKeywords({ type: 'object', properties: { a: { type: 'string', pattern: '^#' } }, oneOf: [] }),
    ).toEqual(['properties.a.pattern', 'oneOf']);
  });
});

describe('runTool', () => {
  const api = () => new ModelApi(headlessHost());

  it('turns invalid input into an error result and never throws', async () => {
    const a = api();
    await expect(
      runTool(a, 'draw_rectangle', { corner: [0, 0], side_a: [1, 0, 0], side_b: [0, 1, 0] }),
    ).resolves.toEqual({
      ok: false,
      error: 'input.corner must have at least 3 items',
    });
    await expect(runTool(a, 'draw_rectangle', null)).resolves.toMatchObject({ ok: false });
    await expect(runTool(a, 'draw_rectangle', 'a box')).resolves.toEqual({
      ok: false,
      error: 'input must be an object',
    });
    await expect(runTool(a, 'push_pull', { face: 1, distance: 10, extra: true })).resolves.toEqual({
      ok: false,
      error: 'input.extra is not an expected property',
    });
    await expect(runTool(a, 'draw_circle', { center: [0, 0, 0], normal: [0, 0, 1], radius: -5 })).resolves.toEqual({
      ok: false,
      error: 'input.radius must be at least 0',
    });
  });

  it('reports an unknown tool', async () => {
    await expect(runTool(api(), 'make_coffee', {})).resolves.toEqual({
      ok: false,
      error: 'There is no tool called make_coffee',
    });
  });

  it('runs a tool whose input fits, and treats a missing input as empty', async () => {
    const result = await runTool(api(), 'get_model_summary', undefined);
    expect(result).toMatchObject({ ok: true, value: { counts: { faces: 0 } } });
  });
});
