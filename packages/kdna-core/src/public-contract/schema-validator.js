'use strict';

// Pure-JS JSON Schema Draft 2020-12 validator engine.
// Zero eval / zero new Function / zero Node built-ins (strict-CSP & browser safe).

function deepImmHeight(value, depth = 0, stack = null, seen = null, verifiedImm = null, seenHeights = null) {
  if (depth > 64) return -1;
  if (value === null || typeof value !== 'object') return 0;
  if (!Object.isFrozen(value)) return -1;
  if (verifiedImm !== null && depth <= 56 && verifiedImm.has(value)) return 8;
  const s = seen ?? new Set();
  if (s.has(value)) {
    const ch = seenHeights !== null ? seenHeights.get(value) : undefined;
    if (ch !== undefined) return depth + ch <= 64 ? ch : -1;
    return 0;
  }
  const proto = Object.getPrototypeOf(value);
  let maxChild = 0;
  if (Array.isArray(value)) {
    if (proto !== Array.prototype || Object.getOwnPropertySymbols(value).length !== 0) return -1;
    if (Object.getOwnPropertyNames(value).length !== value.length + 1) return -1;
    for (let i = 0; i < value.length; i++) {
      const desc = Object.getOwnPropertyDescriptor(value, i);
      if (!desc || !Object.hasOwn(desc, 'value')) return -1;
      const item = desc.value;
      if (item !== null && typeof item === 'object') {
        if (stack === null) stack = new Set();
        if (stack.has(value)) return -1;
        stack.add(value);
        const h = deepImmHeight(item, depth + 1, stack, s, verifiedImm, seenHeights);
        stack.delete(value);
        if (h < 0) return -1;
        if (h + 1 > maxChild) maxChild = h + 1;
      }
    }
    s.add(value);
    if (seenHeights !== null) seenHeights.set(value, maxChild);
    return maxChild;
  }
  if ((proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(value).length !== 0) {
    return -1;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !Object.hasOwn(desc, 'value')) return -1;
    const prop = desc.value;
    if (prop !== null && typeof prop === 'object') {
      if (stack === null) stack = new Set();
      if (stack.has(value)) return -1;
      stack.add(value);
      const h = deepImmHeight(prop, depth + 1, stack, s, verifiedImm, seenHeights);
      stack.delete(value);
      if (h < 0) return -1;
      if (h + 1 > maxChild) maxChild = h + 1;
    }
  }
  s.add(value);
  if (seenHeights !== null) seenHeights.set(value, maxChild);
  return maxChild;
}

function isScalarAscii(data) {
  if (data.length === 0) return false;
  for (let i = 0; i < data.length; i++) {
    const c = data.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function ucs2length(str) {
  const len = str.length;
  let length = 0;
  let pos = 0;
  while (pos < len) {
    length++;
    const value = str.charCodeAt(pos++);
    if (value >= 0xd800 && value <= 0xdbff && pos < len) {
      const extra = str.charCodeAt(pos);
      if ((extra & 0xfc00) === 0xdc00) pos++;
    }
  }
  return length;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const arrA = Array.isArray(a);
    const arrB = Array.isArray(b);
    if (arrA !== arrB) return false;
    if (arrA) {
      const len = a.length;
      if (len !== b.length) return false;
      for (let i = 0; i < len; i++) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    const keys = Object.keys(a);
    const len = keys.length;
    if (len !== Object.keys(b).length) return false;
    for (let i = 0; i < len; i++) {
      const k = keys[i];
      if (!Object.hasOwn(b, k) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function escapePointer(segment) {
  return String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
}

function matchesSingleType(data, type) {
  if (type === 'object') return typeof data === 'object' && data !== null && !Array.isArray(data);
  if (type === 'array') return Array.isArray(data);
  if (type === 'string') return typeof data === 'string';
  if (type === 'boolean') return typeof data === 'boolean';
  if (type === 'null') return data === null;
  if (type === 'number') return typeof data === 'number' && Number.isFinite(data);
  if (type === 'integer') return typeof data === 'number' && Number.isFinite(data) && Math.floor(data) === data;
  return false;
}

function matchesType(data, type) {
  if (typeof type === 'string') return matchesSingleType(data, type);
  if (Array.isArray(type)) {
    for (let i = 0; i < type.length; i++) {
      if (matchesSingleType(data, type[i])) return true;
    }
    return false;
  }
  return true;
}

function createValidator(rootSchema, defs, options = {}, shared = null) {
  const allErrors = options.allErrors !== false;
  const cacheImmutable = options.cacheImmutable !== false;
  const regExpFactory = options.regExp || ((p, f) => new RegExp(p, f));
  const regexCache = shared ? shared.regexCache : new Map();

  function getRegex(pattern) {
    let re = regexCache.get(pattern);
    if (!re) {
      re = regExpFactory(pattern, 'u');
      regexCache.set(pattern, re);
    }
    return re;
  }

  function resolveRef(ref) {
    if (typeof ref !== 'string') return undefined;
    if (ref.startsWith('#/$defs/')) return defs[ref.slice(8)];
    if (ref.startsWith('#/definitions/')) return defs[ref.slice(14)];
    return undefined;
  }

  const metaCache = shared ? shared.metaCache : new WeakMap();
  const boundedImm = shared ? shared.boundedImm : new WeakSet();
  const expansionTargetSchema = resolveRef('#/$defs/ExpansionTarget');
  const irReadNodeSchema = resolveRef('#/$defs/IRReadNode');
  let localImm = null;
  let localDeepImm = null;
  let trackLocalImm = false;
  let collectDeepImm = false;
  let notDepth = 0;
  function getMeta(schema) {
    let m = metaCache.get(schema);
    if (m) return m;
    const isPureRef = schema.$ref !== undefined && Object.keys(schema).length === 1;
    const refTarget = schema.$ref !== undefined ? resolveRef(schema.$ref) : undefined;
    const hasConst = Object.hasOwn(schema, 'const');
    let propKeys = null;
    let propSchemas = null;
    if (schema.properties !== undefined) {
      propKeys = Object.keys(schema.properties);
      propSchemas = propKeys.map((k) => schema.properties[k]);
    }
    const addPropsSchema =
      schema.additionalProperties !== undefined && schema.additionalProperties !== true
        ? schema.additionalProperties
        : undefined;
    const needsKeys =
      schema.maxProperties !== undefined ||
      schema.minProperties !== undefined ||
      addPropsSchema !== undefined;
    const regex = schema.pattern !== undefined ? getRegex(schema.pattern) : null;
    const isScalarPattern =
      !options.regExp &&
      schema.pattern === '^[^\\u0000-\\u001f\\u007f-\\u009f\\ud800-\\udfff]+$';
    m = {
      isPureRef,
      refTarget,
      hasConst,
      propKeys,
      propSchemas,
      addPropsSchema,
      needsKeys,
      regex,
      isScalarPattern,
      rootImm: null,
    };
    metaCache.set(schema, m);
    return m;
  }

  function checkFast(schema, data) {
    if (schema === true) return true;
    if (schema === false) return false;
    if (!schema || typeof schema !== 'object') return true;
    const m = getMeta(schema);
    if (m.isPureRef) return checkFast(m.refTarget, data);
    if (notDepth === 0 && data !== null && typeof data === 'object' && Object.isFrozen(data)) {
      if (m.rootImm !== null && m.rootImm.has(data)) {
        if (collectDeepImm && boundedImm.has(data)) {
          if (localDeepImm === null) localDeepImm = new Set();
          localDeepImm.add(data);
        }
        return true;
      }
      if (localImm !== null) {
        const imm = localImm.get(schema);
        if (imm !== undefined && imm.has(data)) return true;
      }
    }
    if (schema.$ref !== undefined) {
      if (!checkFast(m.refTarget, data)) return false;
    }
    if (schema.type !== undefined && !matchesType(data, schema.type)) return false;
    if (m.hasConst && !deepEqual(data, schema.const)) return false;
    if (schema.enum !== undefined) {
      const list = schema.enum;
      let found = false;
      for (let i = 0; i < list.length; i++) {
        if (deepEqual(data, list[i])) {
          found = true;
          break;
        }
      }
      if (!found) return false;
    }
    if (typeof data === 'number' && Number.isFinite(data)) {
      if (schema.minimum !== undefined && data < schema.minimum) return false;
      if (schema.maximum !== undefined && data > schema.maximum) return false;
      if (schema.exclusiveMinimum !== undefined && data <= schema.exclusiveMinimum) return false;
      if (schema.exclusiveMaximum !== undefined && data >= schema.exclusiveMaximum) return false;
      if (schema.multipleOf !== undefined) {
        const res = data / schema.multipleOf;
        if (!Number.isFinite(res) || Math.abs(res - Math.round(res)) > 1e-12) return false;
      }
    } else if (typeof data === 'string') {
      const minL = schema.minLength;
      const maxL = schema.maxLength;
      if (minL !== undefined && data.length < minL) return false;
      if (
        (maxL !== undefined && data.length > maxL) ||
        (minL !== undefined && minL > 1 && data.length < minL * 2)
      ) {
        const len = ucs2length(data);
        if (maxL !== undefined && len > maxL) return false;
        if (minL !== undefined && len < minL) return false;
      }
      if (m.regex !== null) {
        if (!(m.isScalarPattern && isScalarAscii(data)) && !m.regex.test(data)) return false;
      }
    } else if (Array.isArray(data)) {
      const len = data.length;
      if (schema.maxItems !== undefined && len > schema.maxItems) return false;
      if (schema.minItems !== undefined && len < schema.minItems) return false;
      const start = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0;
      if (schema.prefixItems !== undefined) {
        const pItems = schema.prefixItems;
        const limit = Math.min(len, pItems.length);
        for (let i = 0; i < limit; i++) {
          if (!checkFast(pItems[i], data[i])) return false;
        }
      }
      if (schema.items !== undefined) {
        if (schema.items === false) {
          if (len > start) return false;
        } else if (schema.items !== true) {
          for (let i = start; i < len; i++) {
            if (!checkFast(schema.items, data[i])) return false;
          }
        }
      }
      if (schema.uniqueItems === true && len > 1) {
        let allPrim = true;
        for (let i = 0; i < len; i++) {
          const t = typeof data[i];
          if (data[i] !== null && t !== 'string' && t !== 'number' && t !== 'boolean') {
            allPrim = false;
            break;
          }
        }
        if (allPrim) {
          const seen = new Set();
          for (let i = 0; i < len; i++) {
            const val = data[i];
            if (seen.has(val)) return false;
            seen.add(val);
          }
        } else {
          for (let i = len - 1; i > 0; i--) {
            for (let j = i - 1; j >= 0; j--) {
              if (deepEqual(data[i], data[j])) return false;
            }
          }
        }
      }
    } else if (data && typeof data === 'object') {
      if (m.needsKeys) {
        const keys = Object.keys(data);
        const keyCount = keys.length;
        if (schema.maxProperties !== undefined && keyCount > schema.maxProperties) return false;
        if (schema.minProperties !== undefined && keyCount < schema.minProperties) return false;
        if (m.addPropsSchema !== undefined) {
          const props = schema.properties;
          for (let i = 0; i < keyCount; i++) {
            const key = keys[i];
            if (props && Object.hasOwn(props, key)) continue;
            if (m.addPropsSchema === false) return false;
            if (!checkFast(m.addPropsSchema, data[key])) return false;
          }
        }
      }
      if (schema.required !== undefined) {
        const req = schema.required;
        for (let i = 0; i < req.length; i++) {
          const key = req[i];
          if (!Object.hasOwn(data, key) || data[key] === undefined) return false;
        }
      }
      if (m.propKeys !== null) {
        const pk = m.propKeys;
        const ps = m.propSchemas;
        for (let i = 0; i < pk.length; i++) {
          const key = pk[i];
          if (Object.hasOwn(data, key) && data[key] !== undefined) {
            if (!checkFast(ps[i], data[key])) return false;
          }
        }
      }
    }
    if (schema.not !== undefined) {
      notDepth++;
      let negated;
      try {
        negated = checkFast(schema.not, data);
      } finally {
        notDepth--;
      }
      if (negated) return false;
    }
    if (schema.anyOf !== undefined) {
      const list = schema.anyOf;
      let matched = false;
      for (let i = 0; i < list.length; i++) {
        if (checkFast(list[i], data)) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    }
    if (schema.oneOf !== undefined) {
      const list = schema.oneOf;
      let matchCount = 0;
      for (let i = 0; i < list.length; i++) {
        if (checkFast(list[i], data)) {
          matchCount++;
          if (matchCount > 1) return false;
        }
      }
      if (matchCount !== 1) return false;
    }
    if (schema.allOf !== undefined) {
      const list = schema.allOf;
      for (let i = 0; i < list.length; i++) {
        if (!checkFast(list[i], data)) return false;
      }
    }
    if (schema.if !== undefined) {
      if (checkFast(schema.if, data)) {
        if (schema.then !== undefined && !checkFast(schema.then, data)) return false;
      } else if (schema.else !== undefined && !checkFast(schema.else, data)) {
        return false;
      }
    }
    if (
      notDepth === 0 &&
      trackLocalImm &&
      data !== null &&
      typeof data === 'object' &&
      Object.isFrozen(data)
    ) {
      if (localImm === null) localImm = new Map();
      let imm = localImm.get(schema);
      if (imm === undefined) {
        imm = new Set();
        localImm.set(schema, imm);
      }
      imm.add(data);
    }
    return true;
  }

  function checkNode(schema, data, instancePath, schemaPath, errors, collect) {
    if (schema === true) return true;
    if (schema === false) {
      if (errors) {
        errors.push({
          instancePath,
          schemaPath,
          keyword: 'false schema',
          params: {},
          message: 'boolean schema is false',
        });
      }
      return false;
    }
    if (!schema || typeof schema !== 'object') return true;

    let valid = true;
    const fail = (keyword, params, message, sp = schemaPath + '/' + keyword) => {
      valid = false;
      if (errors) errors.push({ instancePath, schemaPath: sp, keyword, params, message });
      return collect;
    };

    if (schema.$ref !== undefined) {
      const target = resolveRef(schema.$ref);
      const nextSp = schemaPath === '#' && schema.$ref === rootSchema?.$ref ? '#' : schema.$ref;
      if (!checkNode(target, data, instancePath, nextSp, errors, collect)) {
        valid = false;
        if (!collect) return false;
      }
    }

    if (schema.type !== undefined) {
      if (!matchesType(data, schema.type)) {
        const typeStr = Array.isArray(schema.type) ? schema.type.join(',') : schema.type;
        if (!fail('type', { type: schema.type }, 'must be ' + typeStr)) return false;
      }
    }

    if (Object.hasOwn(schema, 'const')) {
      if (!deepEqual(data, schema.const)) {
        if (!fail('const', { allowedValue: schema.const }, 'must be equal to constant')) return false;
      }
    }

    if (schema.enum !== undefined) {
      let found = false;
      const list = schema.enum;
      for (let i = 0; i < list.length; i++) {
        if (deepEqual(data, list[i])) {
          found = true;
          break;
        }
      }
      if (!found) {
        if (!fail('enum', { allowedValues: list }, 'must be equal to one of the allowed values')) return false;
      }
    }

    if (typeof data === 'number' && Number.isFinite(data)) {
      if (schema.minimum !== undefined && data < schema.minimum) {
        if (!fail('minimum', { comparison: '>=', limit: schema.minimum }, 'must be >= ' + schema.minimum)) return false;
      }
      if (schema.maximum !== undefined && data > schema.maximum) {
        if (!fail('maximum', { comparison: '<=', limit: schema.maximum }, 'must be <= ' + schema.maximum)) return false;
      }
      if (schema.exclusiveMinimum !== undefined && data <= schema.exclusiveMinimum) {
        if (!fail('exclusiveMinimum', { comparison: '>', limit: schema.exclusiveMinimum }, 'must be > ' + schema.exclusiveMinimum)) return false;
      }
      if (schema.exclusiveMaximum !== undefined && data >= schema.exclusiveMaximum) {
        if (!fail('exclusiveMaximum', { comparison: '<', limit: schema.exclusiveMaximum }, 'must be < ' + schema.exclusiveMaximum)) return false;
      }
      if (schema.multipleOf !== undefined) {
        const res = data / schema.multipleOf;
        if (!Number.isFinite(res) || Math.abs(res - Math.round(res)) > 1e-12) {
          if (!fail('multipleOf', { multipleOf: schema.multipleOf }, 'must be multiple of ' + schema.multipleOf)) return false;
        }
      }
    } else if (typeof data === 'string') {
      if (schema.minLength !== undefined || schema.maxLength !== undefined) {
        const len = ucs2length(data);
        if (schema.maxLength !== undefined && len > schema.maxLength) {
          if (!fail('maxLength', { limit: schema.maxLength }, 'must NOT have more than ' + schema.maxLength + ' characters')) return false;
        }
        if (schema.minLength !== undefined && len < schema.minLength) {
          if (!fail('minLength', { limit: schema.minLength }, 'must NOT have fewer than ' + schema.minLength + ' characters')) return false;
        }
      }
      if (schema.pattern !== undefined) {
        if (!getRegex(schema.pattern).test(data)) {
          if (!fail('pattern', { pattern: schema.pattern }, 'must match pattern "' + schema.pattern + '"')) return false;
        }
      }
    } else if (Array.isArray(data)) {
      const len = data.length;
      if (schema.maxItems !== undefined && len > schema.maxItems) {
        if (!fail('maxItems', { limit: schema.maxItems }, 'must NOT have more than ' + schema.maxItems + ' items')) return false;
      }
      if (schema.minItems !== undefined && len < schema.minItems) {
        if (!fail('minItems', { limit: schema.minItems }, 'must NOT have fewer than ' + schema.minItems + ' items')) return false;
      }
      if (schema.prefixItems !== undefined) {
        const pItems = schema.prefixItems;
        const limit = Math.min(len, pItems.length);
        for (let i = 0; i < limit; i++) {
          if (!checkNode(pItems[i], data[i], instancePath + '/' + i, schemaPath + '/prefixItems/' + i, errors, collect)) {
            valid = false;
            if (!collect) return false;
          }
        }
      }
      if (schema.items !== undefined) {
        const start = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0;
        if (schema.items === false) {
          if (len > start) {
            if (!fail('items', { limit: start }, 'must NOT have more than ' + start + ' items')) return false;
          }
        } else if (schema.items !== true) {
          for (let i = start; i < len; i++) {
            if (!checkNode(schema.items, data[i], instancePath + '/' + i, schemaPath + '/items', errors, collect)) {
              valid = false;
              if (!collect) return false;
            }
          }
        }
      }
      if (schema.uniqueItems === true && len > 1) {
        let dupI = -1;
        let dupJ = -1;
        let allPrim = true;
        for (let i = 0; i < len; i++) {
          const t = typeof data[i];
          if (data[i] !== null && t !== 'string' && t !== 'number' && t !== 'boolean') {
            allPrim = false;
            break;
          }
        }
        if (allPrim) {
          const seen = new Map();
          for (let i = 0; i < len; i++) {
            const val = data[i];
            const prev = seen.get(val);
            if (prev !== undefined) {
              dupJ = prev;
              dupI = i;
              break;
            }
            seen.set(val, i);
          }
        } else {
          outer: for (let i = len - 1; i > 0; i--) {
            for (let j = i - 1; j >= 0; j--) {
              if (deepEqual(data[i], data[j])) {
                dupI = i;
                dupJ = j;
                break outer;
              }
            }
          }
        }
        if (dupI !== -1) {
          if (
            !fail(
              'uniqueItems',
              { i: dupI, j: dupJ },
              'must NOT have duplicate items (items ## ' + dupJ + ' and ' + dupI + ' are identical)',
            )
          ) {
            return false;
          }
        }
      }
    } else if (data && typeof data === 'object') {
      const keys = Object.keys(data);
      const keyCount = keys.length;
      if (schema.maxProperties !== undefined && keyCount > schema.maxProperties) {
        if (!fail('maxProperties', { limit: schema.maxProperties }, 'must NOT have more than ' + schema.maxProperties + ' properties')) return false;
      }
      if (schema.minProperties !== undefined && keyCount < schema.minProperties) {
        if (!fail('minProperties', { limit: schema.minProperties }, 'must NOT have fewer than ' + schema.minProperties + ' properties')) return false;
      }
      if (schema.required !== undefined) {
        const req = schema.required;
        for (let i = 0; i < req.length; i++) {
          const key = req[i];
          if (!Object.hasOwn(data, key) || data[key] === undefined) {
            if (!fail('required', { missingProperty: key }, "must have required property '" + key + "'")) return false;
          }
        }
      }
      if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
        const props = schema.properties;
        for (let i = 0; i < keyCount; i++) {
          const key = keys[i];
          if (props && Object.hasOwn(props, key)) continue;
          if (schema.additionalProperties === false) {
            if (!fail('additionalProperties', { additionalProperty: key }, 'must NOT have additional properties')) return false;
          } else {
            if (
              !checkNode(
                schema.additionalProperties,
                data[key],
                instancePath + '/' + escapePointer(key),
                schemaPath + '/additionalProperties',
                errors,
                collect,
              )
            ) {
              valid = false;
              if (!collect) return false;
            }
          }
        }
      }
      if (schema.properties !== undefined) {
        const props = schema.properties;
        const propKeys = Object.keys(props);
        for (let i = 0; i < propKeys.length; i++) {
          const key = propKeys[i];
          if (Object.hasOwn(data, key) && data[key] !== undefined) {
            if (
              !checkNode(
                props[key],
                data[key],
                instancePath + '/' + escapePointer(key),
                schemaPath + '/properties/' + escapePointer(key),
                errors,
                collect,
              )
            ) {
              valid = false;
              if (!collect) return false;
            }
          }
        }
      }
    }

    if (schema.not !== undefined) {
      if (checkNode(schema.not, data, instancePath, schemaPath + '/not', null, false)) {
        if (!fail('not', {}, 'must NOT be valid')) return false;
      }
    }

    if (schema.anyOf !== undefined) {
      const list = schema.anyOf;
      let matched = false;
      const subErrors = errors ? [] : null;
      for (let i = 0; i < list.length; i++) {
        if (checkNode(list[i], data, instancePath, schemaPath + '/anyOf/' + i, subErrors, false)) {
          matched = true;
          break;
        }
      }
      if (!matched) {
        if (errors && subErrors) {
          for (let i = 0; i < subErrors.length; i++) errors.push(subErrors[i]);
        }
        if (!fail('anyOf', {}, 'must match a schema in anyOf')) return false;
      }
    }

    if (schema.oneOf !== undefined) {
      const list = schema.oneOf;
      let matchCount = 0;
      let passing = null;
      const subErrors = errors ? [] : null;
      for (let i = 0; i < list.length; i++) {
        if (checkNode(list[i], data, instancePath, schemaPath + '/oneOf/' + i, subErrors, false)) {
          matchCount++;
          passing = passing === null ? i : Array.isArray(passing) ? [...passing, i] : [passing, i];
          if (matchCount > 1 && !collect) break;
        }
      }
      if (matchCount !== 1) {
        if (matchCount === 0 && errors && subErrors) {
          for (let i = 0; i < subErrors.length; i++) errors.push(subErrors[i]);
        }
        if (!fail('oneOf', { passingSchemas: matchCount > 1 ? passing : null }, 'must match exactly one schema in oneOf')) return false;
      }
    }

    if (schema.allOf !== undefined) {
      const list = schema.allOf;
      for (let i = 0; i < list.length; i++) {
        if (!checkNode(list[i], data, instancePath, schemaPath + '/allOf/' + i, errors, collect)) {
          valid = false;
          if (!collect) return false;
        }
      }
    }

    if (schema.if !== undefined) {
      const condValid = checkNode(schema.if, data, instancePath, schemaPath + '/if', null, false);
      if (condValid) {
        if (schema.then !== undefined) {
          if (!checkNode(schema.then, data, instancePath, schemaPath + '/then', errors, collect)) {
            if (!fail('if', { failingKeyword: 'then' }, 'must match "then" schema')) return false;
          }
        }
      } else if (schema.else !== undefined) {
        if (!checkNode(schema.else, data, instancePath, schemaPath + '/else', errors, collect)) {
          if (!fail('if', { failingKeyword: 'else' }, 'must match "else" schema')) return false;
        }
      }
    }

    return valid;
  }

  const rootMeta = rootSchema && typeof rootSchema === 'object' ? getMeta(rootSchema) : null;
  const immKey =
    rootMeta && rootMeta.isPureRef && rootMeta.refTarget !== undefined ? rootMeta.refTarget : rootSchema;
  const immMeta = immKey && typeof immKey === 'object' ? getMeta(immKey) : null;

  function validate(data) {
    const isFrozenObj = data !== null && typeof data === 'object' && Object.isFrozen(data);
    if (isFrozenObj && immMeta !== null && immMeta.rootImm !== null && immMeta.rootImm.has(data)) {
      validate.errors = null;
      return true;
    }
    const prevImm = localImm;
    const prevDeepImm = localDeepImm;
    const prevTrack = trackLocalImm;
    const prevCollect = collectDeepImm;
    const prevNot = notDepth;
    localImm = null;
    localDeepImm = null;
    trackLocalImm = isFrozenObj && cacheImmutable;
    collectDeepImm = isFrozenObj && cacheImmutable;
    notDepth = 0;
    let fastOk;
    let runImm;
    let runDeepImm;
    try {
      fastOk = checkFast(rootSchema, data);
      runImm = localImm;
      runDeepImm = localDeepImm;
    } finally {
      localImm = prevImm;
      localDeepImm = prevDeepImm;
      trackLocalImm = prevTrack;
      collectDeepImm = prevCollect;
      notDepth = prevNot;
    }
    if (fastOk) {
      if (isFrozenObj && cacheImmutable && immMeta !== null) {
        const seenHeights = new Map();
        const h = deepImmHeight(data, 0, null, null, runDeepImm, seenHeights);
        if (h >= 0) {
          if (immMeta.rootImm === null) immMeta.rootImm = new WeakSet();
          immMeta.rootImm.add(data);
          if (h <= 8) boundedImm.add(data);
          if (runImm !== null) {
            for (const [subSchema, subSet] of runImm) {
              if (subSchema === immKey) continue;
              const isTargetSchema =
                subSchema === expansionTargetSchema || subSchema === irReadNodeSchema;
              let sm = null;
              for (const sub of subSet) {
                if (!isTargetSchema && (!Array.isArray(sub) || sub.length < 4)) continue;
                const sh = seenHeights.get(sub);
                if (sh === undefined) continue;
                if (sm === null) {
                  sm = getMeta(subSchema);
                  if (sm.rootImm === null) sm.rootImm = new WeakSet();
                }
                sm.rootImm.add(sub);
                if (sh <= 8) boundedImm.add(sub);
              }
            }
          }
        }
      }
      validate.errors = null;
      return true;
    }
    const errors = [];
    const ok = checkNode(rootSchema, data, '', '#', errors, allErrors);
    validate.errors = ok ? null : errors;
    return ok;
  }
  validate.errors = null;
  return validate;
}

function createValidators(defs, names, options = {}) {
  const out = {};
  const shared = {
    regexCache: new Map(),
    metaCache: new WeakMap(),
    immCache: new WeakMap(),
    boundedImm: new WeakSet(),
  };
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    out[name] = createValidator({ $ref: '#/$defs/' + name }, defs, options, shared);
  }
  return out;
}

module.exports = { createValidator, createValidators };
