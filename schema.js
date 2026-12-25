/**
 * Projects an external JSON Schema (for example an MCP server's `inputSchema`)
 * onto the enforced subset of `@deepseek-ai/dsh-tools`: one scalar `type` or
 * `oneOf`, object `properties`/`required`/boolean `additionalProperties`,
 * array `items`, scalar `enum`/`const`, and the description/title/default/
 * examples annotations. Unsupported constraints are dropped; structure,
 * property names, requiredness, and annotations stay.
 */

const SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const MAX_DEPTH = 64

/** Read one own schema keyword; inherited properties are never consulted. */
function own(source, key) {
  return Object.hasOwn(source, key) ? source[key] : undefined
}

function isRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Assign a JSON member without invoking `__proto__`'s setter. */
function setMember(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

function isLosslessJsonValue(value, depth = 0, active = new WeakSet()) {
  if (depth > MAX_DEPTH) return false
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0)
  if (typeof value !== 'object') return false
  if (active.has(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (Array.isArray(value)) {
    if (prototype !== Array.prototype) return false
    if (Reflect.ownKeys(value).length !== value.length + 1) return false
    active.add(value)
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index) || !isLosslessJsonValue(value[index], depth + 1, active)) {
        active.delete(value)
        return false
      }
    }
    active.delete(value)
    return true
  }
  if (prototype !== Object.prototype && prototype !== null) return false
  active.add(value)
  for (const key of Object.keys(value)) {
    if (!isLosslessJsonValue(value[key], depth + 1, active)) {
      active.delete(value)
      return false
    }
  }
  active.delete(value)
  return true
}

function matchesType(type, value) {
  switch (type) {
    case 'string': return typeof value === 'string'
    case 'number': return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)
    case 'integer': return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0) && Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    default: return false
  }
}

function scalarTypeOf(value) {
  if (typeof value === 'string') return 'string'
  if (typeof value === 'boolean') return 'boolean'
  if (value === null) return 'null'
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) {
    return Number.isInteger(value) ? 'integer' : 'number'
  }
  return undefined
}

function readAnnotations(source) {
  const annotations = {}
  if (typeof own(source, 'description') === 'string') annotations.description = source.description
  if (typeof own(source, 'title') === 'string') annotations.title = source.title
  if (Object.hasOwn(source, 'default') && isLosslessJsonValue(source.default)) annotations.default = source.default
  if (Object.hasOwn(source, 'examples') && isLosslessJsonValue(source.examples)) annotations.examples = source.examples
  return annotations
}

function hasConstraints(node) {
  for (const key of ['type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const']) {
    if (Object.hasOwn(node, key)) return true
  }
  return false
}

function withAnnotations(node, annotations) {
  return Object.keys(annotations).length === 0 ? node : { ...node, ...annotations }
}

function unionOf(branches, annotations) {
  const constrained = branches.filter(hasConstraints)
  if (constrained.length === 0) return { ...annotations }
  if (constrained.length === 1) return withAnnotations(constrained[0], annotations)
  return { ...annotations, oneOf: constrained }
}

function withNullability(node, annotations) {
  if (!hasConstraints(node) || node.type === 'null') return node
  if (Array.isArray(node.oneOf)) {
    const alreadyNullable = node.oneOf.some(isPlainNullBranch)
    if (alreadyNullable) return node
    return { ...node, oneOf: [...node.oneOf, { type: 'null' }] }
  }
  if (Array.isArray(node.enum) && node.enum.includes(null)) return node
  if (Object.hasOwn(node, 'const') && node.const === null) return node
  return { ...annotations, oneOf: [node, { type: 'null' }] }
}

function isPlainNullBranch(branch) {
  if (branch.type !== 'null') return false
  return Object.keys(branch).every(key => key === 'type'
    || key === 'description' || key === 'title' || key === 'default' || key === 'examples')
}

/** Resolve a local JSON Pointer reference against the root document. */
function resolvePointer(root, reference) {
  if (reference === '#') return root
  if (!reference.startsWith('#/')) return undefined
  let current = root
  try {
    for (const part of reference.slice(2).split('/')) {
      const token = decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~')
      if (current === null || typeof current !== 'object' || !Object.hasOwn(current, token)) return undefined
      current = current[token]
    }
  } catch {
    return undefined
  }
  return current
}

function normalizeScalar(raw, type, annotations) {
  const node = { ...annotations, type }
  const enumValues = Array.isArray(raw.enum) ? raw.enum.filter(entry => matchesType(type, entry)) : undefined
  let includeEnum = enumValues !== undefined && enumValues.length > 0
  const hasConst = Object.hasOwn(raw, 'const') && matchesType(type, raw.const)
  if (hasConst && includeEnum && !enumValues.includes(raw.const)) {
    includeEnum = false
  }
  if (includeEnum) node.enum = enumValues.slice()
  if (hasConst) node.const = raw.const
  return node
}

function inferScalar(raw, annotations) {
  if (Object.hasOwn(raw, 'const')) {
    const type = scalarTypeOf(raw.const)
    if (type !== undefined) return { ...annotations, type, const: raw.const }
  }
  if (Array.isArray(raw.enum)) {
    const groups = new Map()
    for (const entry of raw.enum) {
      const type = scalarTypeOf(entry)
      if (type === undefined) continue
      const groupType = type === 'integer' ? 'number' : type
      const values = groups.get(groupType)
      if (values === undefined) groups.set(groupType, [entry])
      else values.push(entry)
    }
    const branches = [...groups].map(([type, values]) => ({ type, enum: values }))
    return unionOf(branches, annotations)
  }
  return { ...annotations }
}

function normalizeObject(raw, ctx, depth, annotations) {
  const properties = {}
  let hasProperties = false
  if (isRecord(raw.properties)) {
    hasProperties = true
    for (const [name, child] of Object.entries(raw.properties)) {
      setMember(properties, name, normalizeNode(child, ctx, depth + 1))
    }
  }
  const required = []
  if (Array.isArray(raw.required)) {
    for (const name of raw.required) {
      if (typeof name !== 'string' || required.includes(name)) continue
      required.push(name)
      if (!Object.hasOwn(properties, name)) {
        setMember(properties, name, {})
        hasProperties = true
      }
    }
  }
  const node = { ...annotations, type: 'object' }
  if (hasProperties) node.properties = properties
  if (required.length > 0) node.required = required
  if (typeof raw.additionalProperties === 'boolean') node.additionalProperties = raw.additionalProperties
  return node
}

function normalizeItems(raw, ctx, depth) {
  const tuple = Array.isArray(raw.items) ? raw.items : Array.isArray(raw.prefixItems) ? raw.prefixItems : undefined
  if (tuple !== undefined) {
    const branches = tuple.map(entry => normalizeNode(entry, ctx, depth + 1)).filter(hasConstraints)
    return unionOf(branches, {})
  }
  if (raw.items === undefined) return {}
  return normalizeNode(raw.items, ctx, depth + 1)
}

function normalizeArray(raw, ctx, depth, annotations) {
  const node = { ...annotations, type: 'array' }
  const items = normalizeItems(raw, ctx, depth)
  if (hasConstraints(items)) node.items = items
  return node
}

function normalizeTyped(raw, ctx, depth, annotations) {
  let type = typeof raw.type === 'string' && SCHEMA_TYPES.has(raw.type) ? raw.type : undefined
  if (type === undefined) {
    if (Object.hasOwn(raw, 'properties') || Object.hasOwn(raw, 'required') || Object.hasOwn(raw, 'additionalProperties')) type = 'object'
    else if (Object.hasOwn(raw, 'items') || Object.hasOwn(raw, 'prefixItems')) type = 'array'
  }
  if (type === undefined) return inferScalar(raw, annotations)
  if (type === 'object') return normalizeObject(raw, ctx, depth, annotations)
  if (type === 'array') return normalizeArray(raw, ctx, depth, annotations)
  return normalizeScalar(raw, type, annotations)
}

function normalizeTypeArray(raw, ctx, depth, annotations) {
  const types = []
  for (const entry of raw.type) {
    if (typeof entry === 'string' && SCHEMA_TYPES.has(entry) && !types.includes(entry)) types.push(entry)
  }
  if (raw.nullable === true && !types.includes('null')) types.push('null')
  const { nullable: _nullable, ...rest } = raw
  const branches = types.map(type => normalizeNode({ ...rest, type }, ctx, depth + 1))
  return unionOf(branches, annotations)
}

function normalizeCombinator(raw, ctx, depth, annotations) {
  const source = Array.isArray(raw.oneOf) ? raw.oneOf : Array.isArray(raw.anyOf) ? raw.anyOf : []
  return unionOf(source.map(branch => normalizeNode(branch, ctx, depth + 1)), annotations)
}

function mergeScalar(branches, type, annotations) {
  const node = { ...annotations, type }
  const constValues = branches.filter(branch => Object.hasOwn(branch, 'const')).map(branch => branch.const)
  const distinctConsts = new Set(constValues.map(value => JSON.stringify(value)))
  if (distinctConsts.size > 1) return node
  if (constValues.length > 0) node.const = constValues[0]
  const enumLists = branches.filter(branch => Array.isArray(branch.enum)).map(branch => branch.enum)
  if (enumLists.length > 0) {
    let allowed = enumLists[0].slice()
    for (const list of enumLists.slice(1)) allowed = allowed.filter(value => list.includes(value))
    if (Object.hasOwn(node, 'const')) allowed = allowed.filter(value => value === node.const)
    if (allowed.length > 0) node.enum = allowed
  }
  return node
}

function mergeObjects(branches, annotations) {
  const properties = {}
  const required = new Set()
  let closed = false
  for (const branch of branches) {
    if (branch.type !== 'object') return { ...annotations }
    if (branch.additionalProperties === false) closed = true
    for (const name of branch.required ?? []) required.add(name)
    for (const [name, child] of Object.entries(branch.properties ?? {})) {
      if (Object.hasOwn(properties, name)) setMember(properties, name, mergeAllOf([properties[name], child]))
      else setMember(properties, name, child)
    }
  }
  for (const name of required) {
    if (!Object.hasOwn(properties, name)) setMember(properties, name, {})
  }
  const node = { ...annotations, type: 'object' }
  if (Object.keys(properties).length > 0) node.properties = properties
  if (required.size > 0) node.required = [...required]
  if (closed) node.additionalProperties = false
  return node
}

function mergeArrays(branches, annotations) {
  const items = branches.filter(branch => branch.type === 'array' && branch.items !== undefined).map(branch => branch.items)
  if (branches.some(branch => branch.type !== 'array')) return { ...annotations }
  const node = { ...annotations, type: 'array' }
  if (items.length > 0) {
    const merged = mergeAllOf(items)
    if (hasConstraints(merged)) node.items = merged
  }
  return node
}

function mergeAllOf(branches) {
  const constrained = branches.filter(hasConstraints)
  if (constrained.length === 0) return {}
  if (constrained.length === 1) return constrained[0]
  if (constrained.some(branch => branch.oneOf !== undefined || branch.type === undefined)) return {}
  const type = constrained[0].type
  if (constrained.some(branch => branch.type !== type)) return {}
  if (type === 'object') return mergeObjects(constrained, {})
  if (type === 'array') return mergeArrays(constrained, {})
  return mergeScalar(constrained, type, {})
}

function normalizeAllOf(raw, ctx, depth, annotations) {
  const merged = mergeAllOf(raw.allOf.map(branch => normalizeNode(branch, ctx, depth + 1)))
  return withAnnotations(merged, annotations)
}

function normalizeNode(raw, ctx, depth) {
  if (!isRecord(raw) || depth > MAX_DEPTH) return {}
  if (ctx.active.has(raw)) return {}
  ctx.active.add(raw)
  try {
    const annotations = readAnnotations(raw)
    if (typeof raw.$ref === 'string') {
      const target = resolvePointer(ctx.root, raw.$ref)
      if (target === undefined) return { ...annotations }
      return withAnnotations(normalizeNode(target, ctx, depth + 1), annotations)
    }
    let node
    if (Array.isArray(raw.type)) node = normalizeTypeArray(raw, ctx, depth, annotations)
    else if (Array.isArray(raw.oneOf) || Array.isArray(raw.anyOf)) node = normalizeCombinator(raw, ctx, depth, annotations)
    else if (Array.isArray(raw.allOf)) node = normalizeAllOf(raw, ctx, depth, annotations)
    else node = normalizeTyped(raw, ctx, depth, annotations)
    return raw.nullable === true ? withNullability(node, annotations) : node
  } finally {
    ctx.active.delete(raw)
  }
}

/**
 * Normalize an external JSON Schema into the subset understood by DSH tool
 * definitions. Hostile or malformed input degrades to an annotation-only
 * schema at the offending node; it never throws.
 * @param schema - raw JSON Schema document.
 * @returns a schema accepted by `assertSupportedJsonSchema`.
 */
export function normalizeJsonSchema(schema) {
  const root = schema
  return normalizeNode(root, { root, active: new WeakSet() }, 0)
}
