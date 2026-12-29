import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeDeclarations } from '../../components/tools/permissions.js'

function pair(subject) {
  return {
    sandbox_permissions: { type: 'string', enum: ['workspace-write', 'danger-full-access'], description: `Retry ${subject}` },
    justification: { type: 'string', description: `Explain ${subject}` },
  }
}

const fields = { command: pair('command'), operation: pair('operation'), program: pair('program') }
const policy = { resolve: ({ session }) => ({ mode: session.mode }) }
const ctx = { get: name => name === 'sandboxPolicy' ? policy : undefined }
const full = { session: { mode: 'danger-full-access' } }

function tool(name, properties, required = []) {
  return Object.freeze({
    name, description: 'Keep ordinary sandbox denial instructions.', execute() {},
    parameters: Object.freeze({ type: 'object', properties: Object.freeze(properties), required: Object.freeze(required) }),
  })
}

test('native lookups preserve order, scoped visibility and identity across session switches', () => {
  const read = tool('read', { path: { type: 'string' } })
  const path = { type: 'string' }
  const write = tool('write', { path, ...structuredClone(fields.operation) }, ['path', 'justification', 'sandbox_permissions'])
  const other = { session: { mode: 'read-only' } }
  const agent = { session: { mode: 'danger-full-access' } }
  const source = {
    getAll: scope => scope === other ? [write] : [read, write],
    get(name, scope) { return this.getAll(scope).find(entry => entry.name === name) },
  }
  const root = nativeDeclarations(ctx, source, fields)
  const [unchanged, projected] = root.getAll(agent)
  assert.equal(unchanged, read)
  assert.equal(projected.origin, write)
  assert.equal(projected.execute, write.execute)
  assert.equal(projected.description, write.description)
  assert.deepEqual(projected.parameters, { type: 'object', properties: { path }, required: ['path'] })
  assert.equal(root.get('write', agent), projected)
  assert.equal(root.get('write', full), projected)
  assert.equal(root.get('read', other), undefined)
  assert.deepEqual(root.getAll(other), [write])
  assert.equal(root.get('write', other), write)
  assert.equal(root.getAll()[1], write)
  assert.equal(root.get('write', {}), write)
  assert.equal(nativeDeclarations({ get: () => undefined }, source, fields).get('write', full), write)
  agent.session.mode = 'workspace-write'
  assert.equal(root.getAll(agent)[1], write)
  agent.session.mode = 'danger-full-access'
  assert.equal(root.getAll(agent)[1], projected)
  assert.deepEqual(write.parameters.properties, { path, ...fields.operation })
})

test('only complete pairs from the same DSH family are escalation parameters', () => {
  const command = fields.command
  const business = [
    tool('bash', { justification: command.justification }),
    tool('edit', { sandbox_permissions: command.sandbox_permissions }),
    tool('mcp_custom', { ...command, justification: { type: 'string', description: 'Business reason' } }),
    tool('mixed', { ...command, justification: fields.operation.justification }),
    tool('extra', { ...command, sandbox_permissions: { ...command.sandbox_permissions, default: 'workspace-write' } }),
    tool('nested', { payload: { type: 'object', properties: command } }),
  ]
  const root = nativeDeclarations(ctx, { getAll: () => business }, fields)
  const visible = root.getAll(full)
  assert.equal(visible.length, business.length)
  business.forEach((entry, index) => assert.equal(visible[index], entry, entry.name))
})

test('disposers withdraw late registrations and included replacements from all lookups', () => {
  let current
  const remove = () => { current = undefined }
  const source = {
    register(entry) { current = entry; return remove },
    include(registry) { current = registry.get('late'); return remove },
    get: name => name === current?.name ? current : undefined,
    getAll: () => current ? [current] : [],
  }
  const root = nativeDeclarations(ctx, source, fields)
  assert.deepEqual(root.getAll(full), [])
  const first = tool('late', fields.command, ['justification'])
  const withdraw = root.register(first)
  const projected = root.get('late', full)
  assert.equal(projected.origin, first)
  assert.deepEqual(projected.parameters, { type: 'object', properties: {} })
  withdraw()
  assert.equal(root.get('late', full), undefined)
  assert.deepEqual(root.getAll(full), [])
  const second = tool('late', fields.operation)
  const exclude = root.include({ get: name => name === 'late' ? second : undefined })
  assert.equal(root.getAll(full)[0].origin, second)
  assert.equal(root.get('late', full).origin, second)
  exclude()
  assert.equal(root.get('late', full), undefined)
  assert.deepEqual(root.getAll(full), [])
})

test('named programs keep lazy controls, callbacks, symbols and their original definition chain', () => {
  let timeout = false
  const key = Symbol('binding')
  const proto = { presentCall() {} }
  const entry = Object.create(proto, {
    ...Object.getOwnPropertyDescriptors({
      name: 'cua_run_code', host: 'bound', origin: {}, [key]: true,
      execute() {}, resolveHost() {}, presentResult() {},
      get parameters() {
        const properties = { code: {}, ...fields.program }
        if (timeout) properties.timeoutMs = { type: 'number' }
        return { type: 'object', properties, required: ['code'] }
      },
      get description() {
        return `Run once. Approved sandbox escalations use a fresh environment and discard its variables afterward. Timeout: ${timeout}.`
      },
    }),
    timeoutMs: { value: 5000 },
  })
  Object.freeze(entry)
  const root = nativeDeclarations(ctx, { getAll: () => [entry] }, fields)
  const [program] = root.getAll(full)
  assert.equal(program.presentCall, proto.presentCall)
  assert.equal(program.origin, entry)
  assert.equal(program.origin.origin, entry.origin)
  for (const property of ['host', 'execute', 'presentResult', 'resolveHost', 'timeoutMs', key]) {
    assert.equal(program[property], entry[property])
  }
  assert.deepEqual(program.parameters.properties, { code: {} })
  timeout = true
  assert.equal(root.getAll(full)[0], program)
  assert.deepEqual(program.parameters.properties, { code: {}, timeoutMs: { type: 'number' } })
  assert.equal(program.description, 'Run once. Timeout: true.')
})
