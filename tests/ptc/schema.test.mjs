import assert from 'node:assert/strict'
import test from 'node:test'
import { withSessionPermissions } from '../../components/tools/run-code.js'
import { normalizeJsonSchema } from '../../components/tools/schema.js'

test('run_code selects stable declarations by session without mutating the shared entry', () => {
  const fields = Object.freeze({ code: {}, description: {}, sandbox_permissions: {}, justification: {} })
  const entry = Object.freeze({
    name: 'run_code', host: 'bound', description: 'Run a program.', execute() {},
    parameters: { type: 'object', properties: fields, required: ['code', 'description'] },
  })
  const policy = { defaultMode: 'danger-full-access', resolve: ({ session }) => ({ mode: session.mode }) }
  const ctx = { tools: { setRoot: root => root }, get: name => name === 'sandboxPolicy' ? policy : undefined }
  const root = withSessionPermissions(ctx).setRoot({ getAll: () => [entry] })
  const agent = { session: { mode: 'danger-full-access' } }
  const restricted = { session: { mode: 'read-only' } }
  const [full] = root.getAll(agent)
  const [guided] = root.getAll(restricted)
  assert.equal(root.get('run_code', agent), full)
  assert.equal(full.origin, guided)
  assert.equal(guided.origin, entry)
  assert.equal(guided.parameters, entry.parameters)
  assert.equal(guided.description, entry.description)
  assert.equal(full.execute, entry.execute)
  assert.equal(full.host, 'bound')
  assert.deepEqual(full.parameters, { ...entry.parameters, properties: { code: {}, description: {} } })
  assert.equal(root.get('run_code', restricted), guided)
  assert.equal(root.getAll()[0], entry)
  assert.equal(root.get('grep', agent), undefined)
  agent.session.mode = 'workspace-write'
  assert.equal(root.getAll(agent)[0], guided)
  agent.session.mode = 'danger-full-access'
  assert.equal(root.getAll(agent)[0], full)
  assert.equal(entry.parameters.properties, fields)
})

test('run_code reads the current instructions lazily and leaves unknown or ambiguous text intact', () => {
  const runtime = { programFormat: 'scoped-repl' }
  const services = { ptcRuntime: runtime, sandboxPolicy: { resolve: () => ({ mode: 'read-only' }) } }
  const ctx = { tools: { setRoot: root => root }, get: key => services[key] }
  const entry = {
    name: 'run_code',
    get description() {
      assert.ok(runtime.executionInstructions, 'must not read instructions during registration')
      return `Run. ${runtime.executionInstructions} Keep host policy.`
    },
  }
  const root = withSessionPermissions(ctx).setRoot({ getAll: () => [entry] })
  const guided = root.get('run_code', { session: {} })
  const text = [
    'The program contains TypeScript REPL statements; syntax.',
    'Use the raw form of a template literal only for short text.',
    'The program runs in strict mode: state.',
    'Use await import(...) for modules; environment.',
    'Timeout and cancellation results say whether retained variables were preserved or cleared.',
    'Await tools and cleanup before the program ends; unfinished tools reject.',
  ].join(' ')
  runtime.executionInstructions = text
  assert.match(guided.description, /syntax\.\n\nAwait tools and cleanup/)
  runtime.programFormat = 'function-body'
  assert.equal(guided.description, entry.description)
  runtime.programFormat = 'scoped-repl'
  for (const changed of [text.replace('strict mode', 'a new mode'), `${text} ${text}`, 'New runtime.']) {
    runtime.executionInstructions = changed
    assert.equal(guided.description, entry.description)
  }
})

test('only unwraps this PTC entry for recovery and reads runtime controls lazily', () => {
  let properties
  const entry = {
    name: 'run_code', description: 'Run a program.',
    get parameters() {
      assert.ok(properties, 'runtime controls must not be read on mount')
      return { properties }
    },
  }
  const unrelated = { name: 'other', origin: { name: 'other' } }
  const tools = {
    setRoot: root => root,
    getAll: scope => [{ origin: root.get('run_code', scope) }, unrelated],
  }
  const policy = { resolve: () => ({ mode: 'danger-full-access' }) }
  const local = withSessionPermissions({ tools, get: () => policy })
  const root = local.setRoot({ getAll: () => [entry] })
  const agent = { session: {} }
  const full = root.get('run_code', agent)
  properties = { code: {}, description: {} }
  assert.deepEqual(full.parameters.properties, properties)
  properties = { ...properties, timeoutMs: { type: 'number' } }
  assert.deepEqual(full.parameters.properties, properties)
  const [program, other] = local.getAll(agent)
  assert.equal(program, entry)
  assert.equal(other, unrelated)
  const noPolicy = withSessionPermissions({ tools, get: () => undefined })
  assert.equal(noPolicy.setRoot({ getAll: () => [entry] }).get('run_code', agent), entry)
})

const SUBSET_KEYS = new Set([
  'type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const',
  'description', 'title', 'default', 'examples',
])

function assertSubsetKeys(node, path = '$') {
  if (typeof node !== 'object' || node === null) return
  for (const key of Object.keys(node)) {
    assert.ok(SUBSET_KEYS.has(key), `${path}.${key} is outside the DSH subset`)
  }
  if (node.properties !== undefined) {
    for (const [key, child] of Object.entries(node.properties)) assertSubsetKeys(child, `${path}.properties.${key}`)
  }
  for (const [index, branch] of (node.oneOf ?? []).entries()) assertSubsetKeys(branch, `${path}.oneOf[${index}]`)
  if (node.items !== undefined) assertSubsetKeys(node.items, `${path}.items`)
  if (node.required !== undefined) {
    for (const name of node.required) assert.ok(Object.hasOwn(node.properties ?? {}, name), `${path}.required names missing property ${name}`)
  }
}

test('drops Draft-07 keywords while keeping structure and annotations', () => {
  const raw = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    description: 'Search documents',
    properties: {
      query: { type: 'string', description: 'Search text', minLength: 1, maxLength: 200, pattern: '.+' },
      limit: { type: 'integer', minimum: 1, maximum: 50, exclusiveMinimum: 0, exclusiveMaximum: 51, multipleOf: 5, default: 10 },
      tags: { type: 'array', items: { type: 'string' }, minItems: 0, maxItems: 5, uniqueItems: true },
      mode: { type: 'string', enum: ['fast', 'deep'] },
    },
    required: ['query', 'limit'],
    additionalProperties: { type: 'string' },
  }

  const result = normalizeJsonSchema(raw)
  assertSubsetKeys(result)
  assert.deepEqual(result, {
    type: 'object',
    description: 'Search documents',
    properties: {
      query: { type: 'string', description: 'Search text' },
      limit: { type: 'integer', default: 10 },
      tags: { type: 'array', items: { type: 'string' } },
      mode: { type: 'string', enum: ['fast', 'deep'] },
    },
    required: ['query', 'limit'],
  })
})

test('resolves local refs and keeps sibling annotations', () => {
  const raw = {
    type: 'object',
    $defs: {
      Page: {
        type: 'object',
        properties: { cursor: { type: 'string' } },
        required: ['cursor'],
      },
    },
    properties: {
      page: { $ref: '#/$defs/Page', description: 'Page cursor' },
      missing: { $ref: '#/$defs/Unknown' },
    },
  }

  const result = normalizeJsonSchema(raw)
  assertSubsetKeys(result)
  assert.deepEqual(result.properties.page, {
    type: 'object',
    properties: { cursor: { type: 'string' } },
    required: ['cursor'],
    description: 'Page cursor',
  })
  assert.deepEqual(result.properties.missing, {})
})

test('recursive refs degrade at the cycle instead of recursing', () => {
  const raw = {
    type: 'object',
    $defs: {
      Node: {
        type: 'object',
        properties: { next: { $ref: '#/$defs/Node' } },
      },
    },
    properties: { root: { $ref: '#/$defs/Node' } },
  }

  const result = normalizeJsonSchema(raw)
  assertSubsetKeys(result)
  assert.deepEqual(result.properties.root, {
    type: 'object',
    properties: { next: {} },
  })
})

test('maps anyOf, type arrays, and nullable to oneOf unions', () => {
  assert.deepEqual(
    normalizeJsonSchema({ anyOf: [{ type: 'string' }, { type: 'null' }], description: 'value' }),
    { description: 'value', oneOf: [{ type: 'string' }, { type: 'null' }] },
  )
  assert.deepEqual(
    normalizeJsonSchema({ type: ['string', 'integer'], enum: ['a', 1, 2] }),
    { oneOf: [{ type: 'string', enum: ['a'] }, { type: 'integer', enum: [1, 2] }] },
  )
  assert.deepEqual(
    normalizeJsonSchema({ type: 'string', nullable: true }),
    { oneOf: [{ type: 'string' }, { type: 'null' }] },
  )
  assert.deepEqual(normalizeJsonSchema({ anyOf: [{ type: 'number' }] }), { type: 'number' })
})

test('merges allOf object schemas', () => {
  const result = normalizeJsonSchema({
    allOf: [
      { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
      { type: 'object', properties: { b: { type: 'number' } }, required: ['b'], additionalProperties: false },
    ],
  })
  assertSubsetKeys(result)
  assert.deepEqual(result, {
    type: 'object',
    properties: { a: { type: 'string' }, b: { type: 'number' } },
    required: ['a', 'b'],
    additionalProperties: false,
  })
})

test('maps tuple items to a union item schema', () => {
  const result = normalizeJsonSchema({ type: 'array', items: [{ type: 'string' }, { type: 'number' }] })
  assertSubsetKeys(result)
  assert.deepEqual(result, {
    type: 'array',
    items: { oneOf: [{ type: 'string' }, { type: 'number' }] },
  })
  assert.deepEqual(normalizeJsonSchema({ type: 'array', prefixItems: [{ type: 'boolean' }] }), {
    type: 'array',
    items: { type: 'boolean' },
  })
})

test('keeps required properties even when properties omits them', () => {
  const result = normalizeJsonSchema({ type: 'object', properties: { a: { type: 'string' } }, required: ['a', 'x', 'x', 7] })
  assertSubsetKeys(result)
  assert.deepEqual(result, {
    type: 'object',
    properties: { a: { type: 'string' }, x: {} },
    required: ['a', 'x'],
  })
})

test('infers scalar types for enum and const without a declared type', () => {
  assert.deepEqual(
    normalizeJsonSchema({ enum: ['a', 'b', null] }),
    { oneOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'null', enum: [null] }] },
  )
  assert.deepEqual(normalizeJsonSchema({ const: 3 }), { type: 'integer', const: 3 })
  assert.deepEqual(normalizeJsonSchema({ type: 'string', const: 3, enum: ['a', 'b'] }), { type: 'string', enum: ['a', 'b'] })
  assert.deepEqual(normalizeJsonSchema({ type: 'string', enum: ['a', 1, 'b'] }), { type: 'string', enum: ['a', 'b'] })
})

test('drops non-lossless annotations and non-string descriptions', () => {
  const result = normalizeJsonSchema({
    type: 'object',
    description: 7,
    title: { text: 'title' },
    default: Number.NaN,
    examples: [{ ok: true }, { bad: Number.POSITIVE_INFINITY }],
    properties: {
      kept: { type: 'string', title: 'Kept', default: 'x', examples: ['y'] },
    },
  })
  assert.deepEqual(result, {
    type: 'object',
    properties: { kept: { type: 'string', title: 'Kept', default: 'x', examples: ['y'] } },
  })
})

test('preserves property names that collide with Object.prototype members', () => {
  const raw = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"},"constructor":{"type":"number"}}}')
  const result = normalizeJsonSchema(raw)
  assertSubsetKeys(result)
  assert.equal(Object.getPrototypeOf(result.properties), Object.prototype)
  assert.ok(Object.hasOwn(result.properties, '__proto__'))
  assert.deepEqual(result.properties.__proto__, { type: 'string' })
  assert.deepEqual(result.properties.constructor, { type: 'number' })
  assert.equal({}.polluted, undefined)
})

test('is idempotent over already normalized schemas', () => {
  const samples = [
    { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
    { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'null' }] } },
    { oneOf: [{ type: 'object', properties: { x: { type: 'integer' } } }, { type: 'null' }] },
    { description: 'anything' },
  ]
  for (const sample of samples) {
    const once = normalizeJsonSchema(sample)
    assert.deepEqual(normalizeJsonSchema(once), once)
  }
})

test('malformed and deeply nested inputs degrade without throwing', () => {
  for (const input of [null, true, false, 1, 'text', [], {}, { type: 'object', properties: 7 }]) {
    assert.doesNotThrow(() => normalizeJsonSchema(input))
  }
  let deep = { type: 'string' }
  for (let index = 0; index < 200; index++) deep = { type: 'object', properties: { child: deep } }
  const result = normalizeJsonSchema(deep)
  assert.equal(result.type, 'object')
  let cursor = result
  for (let index = 0; index < 200; index++) {
    if (cursor.properties?.child === undefined) break
    cursor = cursor.properties.child
  }
  assert.deepEqual(cursor, {})

  const circular = { type: 'object' }
  circular.properties = { self: circular }
  assert.doesNotThrow(() => normalizeJsonSchema(circular))
})
