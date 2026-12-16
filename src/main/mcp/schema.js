// src/main/mcp/schema.js - tool argument schemas: short builders for the JSON
// Schema clients are shown, and the check each call's arguments go through.

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description, extra = {}) => ({ type: 'number', description, ...extra });
const int = (description, extra = {}) => ({ type: 'integer', description, ...extra });
const bool = (description, extra = {}) => ({ type: 'boolean', description, ...extra });
const list = (items, description, extra = {}) => ({ type: 'array', items, description, ...extra });
const oneOf = (values, description, extra = {}) => ({ type: 'string', enum: values, description, ...extra });
const object = (properties, required = [], description) => ({
  type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false, ...(description ? { description } : {})
});

const typeOf = (value) => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

/**
 * Checks `value` against a schema made with the builders above, filling in
 * defaults. Throws with what is wrong and what was expected, so whoever made
 * the call can correct it.
 */
function check(schema, value, where = '') {
  const at = where || 'arguments';
  if (value === undefined || value === null) {
    if (schema.default !== undefined) return schema.default;
    if (schema.type === 'object' && !where) value = {};
    else throw new Error(`${at} is missing`);
  }
  // Post ids are numbers to some models and text to others.
  if (schema.type === 'string' && Number.isFinite(value)) value = String(value);
  const type = typeOf(value);
  if (schema.type === 'object') {
    if (type !== 'object') throw new Error(`${at} must be an object`);
    const known = schema.properties;
    const extra = Object.keys(value).filter(key => !Object.hasOwn(known, key));
    if (extra.length) throw new Error(`Unknown argument ${extra.join(', ')}. This takes: ${Object.keys(known).join(', ') || 'nothing'}`);
    const out = {};
    for (const [key, sub] of Object.entries(known)) {
      const path = where ? `${where}.${key}` : key;
      if (value[key] === undefined || value[key] === null) {
        if (sub.default !== undefined) out[key] = sub.default;
        else if (schema.required?.includes(key)) throw new Error(`${path} is required: ${sub.description || sub.type}`);
        continue;
      }
      out[key] = check(sub, value[key], path);
    }
    return out;
  }
  if (schema.type === 'array') {
    if (type !== 'array') throw new Error(`${at} must be a list`);
    if (schema.minItems && value.length < schema.minItems) throw new Error(`${at} is empty`);
    if (schema.maxItems && value.length > schema.maxItems) throw new Error(`${at} has ${value.length} items; the most is ${schema.maxItems}`);
    return value.map((item, i) => check(schema.items, item, `${at}[${i}]`));
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    if (type !== 'number' || !Number.isFinite(value)) throw new Error(`${at} must be a number`);
    if (schema.type === 'integer' && !Number.isInteger(value)) throw new Error(`${at} must be a whole number`);
    if (schema.minimum !== undefined && value < schema.minimum) throw new Error(`${at} must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) throw new Error(`${at} must be at most ${schema.maximum}`);
    return value;
  }
  if (type !== schema.type) throw new Error(`${at} must be a ${schema.type}`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${at} must be one of: ${schema.enum.join(', ')}`);
  if (schema.type === 'string' && schema.maxLength && value.length > schema.maxLength) throw new Error(`${at} is too long`);
  return value;
}

module.exports = { str, num, int, bool, list, oneOf, object, check };
