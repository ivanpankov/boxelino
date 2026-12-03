/**
 * The small subset of JSON Schema the agent tools use, and a checker for it. The schemas go to the AI
 * service as they are, and the checker runs on every tool input before the tool does, whatever the
 * host: the service's own checks are not relied on.
 */
export interface JsonSchema {
  type: 'object' | 'number' | 'integer' | 'string' | 'boolean' | 'array';
  description?: string;
  /** object */
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: readonly string[];
  additionalProperties?: false;
  /** number, integer */
  minimum?: number;
  maximum?: number;
  /** string */
  enum?: readonly string[];
  /** array */
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
}

/** Every keyword the checker understands. A schema using any other one is a mistake (tests/agentTools.test.ts). */
export const SUPPORTED_KEYWORDS: ReadonlySet<string> = new Set([
  'type',
  'description',
  'properties',
  'required',
  'additionalProperties',
  'minimum',
  'maximum',
  'enum',
  'items',
  'minItems',
  'maxItems',
]);

/** Checks `value` against `schema`. Returns null when it fits, else a message naming the first problem. */
export function validate(schema: JsonSchema, value: unknown, path = 'input'): string | null {
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path} must be an object`;
      const record = value as Record<string, unknown>;
      for (const key of schema.required ?? []) if (record[key] === undefined) return `${path}.${key} is required`;
      for (const [key, v] of Object.entries(record)) {
        const property = schema.properties?.[key];
        if (!property) {
          if (schema.additionalProperties === false) return `${path}.${key} is not an expected property`;
          continue;
        }
        if (v === undefined) continue;
        const error = validate(property, v, `${path}.${key}`);
        if (error) return error;
      }
      return null;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} must be a number`;
      if (schema.type === 'integer' && !Number.isInteger(value)) return `${path} must be a whole number`;
      if (schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}`;
      if (schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}`;
      return null;
    }
    case 'string': {
      if (typeof value !== 'string') return `${path} must be a string`;
      if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of ${schema.enum.join(', ')}`;
      return null;
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} must be true or false`;
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be a list`;
      if (schema.minItems !== undefined && value.length < schema.minItems)
        return `${path} must have at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}`;
      if (schema.maxItems !== undefined && value.length > schema.maxItems)
        return `${path} must have at most ${schema.maxItems} item${schema.maxItems === 1 ? '' : 's'}`;
      if (schema.items) {
        for (let i = 0; i < value.length; i++) {
          const error = validate(schema.items, value[i], `${path}[${i}]`);
          if (error) return error;
        }
      }
      return null;
    }
  }
}

/** Keywords in `schema` (or nested in it) that the checker does not understand. */
export function unsupportedKeywords(schema: object, path = ''): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) out.push(`${path}${key}`);
    if (key === 'items' && value && typeof value === 'object') out.push(...unsupportedKeywords(value, `${path}items.`));
    if (key === 'properties' && value && typeof value === 'object')
      for (const [name, property] of Object.entries(value as Record<string, object>))
        out.push(...unsupportedKeywords(property, `${path}properties.${name}.`));
  }
  return out;
}
