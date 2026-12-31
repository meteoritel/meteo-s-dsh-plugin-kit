import assert from 'node:assert/strict'
import test from 'node:test'
import { projectCommandBinding } from '../../components/tools/command-bindings.js'
import { projectBinding } from '../../components/tools/ptc-registry.js'

const string = { type: 'string' }
const number = { type: 'number' }
const job = {
  type: 'object',
  properties: { id: string, status: { type: 'string', enum: ['running', 'stopping', 'completed', 'failed', 'killed'] } },
}

function definition(name, properties, schema) {
  return Object.freeze({
    name, description: 'Host guidance.',
    parameters: { type: 'object', properties: Object.freeze(properties) },
    output: { schema },
    execute: () => assert.fail('declaration must not execute a tool'),
    host: 'bound',
  })
}

test('Bash keeps host controls, preserves original fields and omits pwsh preference when disabled', () => {
  const variants = ['background', 'promoted'].map(kind => ({ properties: { kind: { const: kind }, jobId: string } }))
  variants.push({ properties: { kind: { const: 'foreground' }, exitCode: number, stdout: {}, stderr: {}, sandbox: {} } })
  const fields = {
    command: string, description: string, workdir: string, sandbox_permissions: string,
    timeoutMs: { ...number, description: 'Host timeout policy.' },
  }
  for (const background of [false, true]) {
    const options = background ? { ...fields, run_in_background: { type: 'boolean' } } : fields
    const original = definition('bash', options, { oneOf: variants })
    const projected = projectCommandBinding(original)
    assert.equal(projected.origin, original)
    assert.equal(projected.execute, original.execute)
    assert.equal(projected.output, original.output)
    assert.equal(projected.host, original.host)
    assert.ok(projected.description.startsWith(original.description))
    assert.notEqual(projected.description, original.description)
    assert.doesNotMatch(projected.description, /\bpwsh\b/i)
    const properties = projected.parameters.properties
    assert.deepEqual(Object.keys(properties), Object.keys(options))
    assert.equal(properties.sandbox_permissions, fields.sandbox_permissions)
    assert.equal(properties.workdir, fields.workdir)
    assert.ok(properties.timeoutMs.description.startsWith('Host timeout policy.'))
    assert.notEqual(properties.timeoutMs.description, 'Host timeout policy.')
    assert.equal(fields.timeoutMs.description, 'Host timeout policy.')
    if (background) {
      assert.ok(properties.run_in_background.description)
      assert.equal(options.run_in_background.description, undefined)
    }
  }
})

test('Job bindings project matching schemas without mutating the original tool contracts', () => {
  const list = definition('job_list', {}, { type: 'array', items: job })
  const timeoutField = Object.freeze({ ...number })
  const output = definition('job_output', { job_id: string, wait: { type: 'boolean' }, timeout_ms: timeoutField }, {
    type: 'object', properties: { text: string, job },
  })
  const kill = definition('job_kill', { job_id: string }, { type: 'object', properties: { outcome: string, job } })

  for (const original of [list, output, kill]) {
    const projected = projectCommandBinding(original)
    assert.notEqual(projected, original)
    assert.equal(projected.origin, original)
    assert.equal(projected.execute, original.execute)
    assert.equal(projected.output, original.output)
    assert.ok(projected.description.length > 0)
  }
  const read = projectCommandBinding(output)
  assert.ok(read.description.startsWith(output.description))
  assert.equal(read.parameters.properties.job_id, output.parameters.properties.job_id)
  assert.ok(read.parameters.properties.timeout_ms.description)
  assert.equal(timeoutField.description, undefined)
  const stop = projectCommandBinding(kill)
  assert.ok(stop.description.startsWith(kill.description))
})

test('bash advertises preference only when pwsh is also visible, while pwsh keeps native prose', () => {
  const variants = ['background', 'promoted'].map(kind => ({ properties: { kind: { const: kind }, jobId: string } }))
  variants.push({ properties: { kind: { const: 'foreground' }, exitCode: number, stdout: {}, stderr: {}, sandbox: {} } })
  const fields = {
    command: string, description: string, workdir: string,
    timeoutMs: { ...number, description: 'Host timeout policy.' },
  }
  const bash = definition('bash', fields, { oneOf: variants })
  const pwsh = definition('pwsh', fields, { oneOf: variants })
  const preferred = projectCommandBinding(bash, { preferBashOverPwsh: true })
  assert.match(preferred.description, /\bpwsh\b/i)
  assert.equal(projectCommandBinding(pwsh, { preferBashOverPwsh: true }), pwsh)
})

test('projectBinding composes schema normalization with command binding projection in order', () => {
  const variants = ['background', 'promoted'].map(kind => ({ properties: { kind: { const: kind }, jobId: string } }))
  variants.push({ properties: { kind: { const: 'foreground' }, exitCode: number, stdout: {}, stderr: {}, sandbox: {} } })
  const externalBash = definition('bash', {
    command: { type: 'string', minLength: 1 },
    timeoutMs: { ...number, description: 'Host timeout policy.' },
  }, { oneOf: variants })
  const projected = projectBinding(externalBash, { preferBashOverPwsh: true })
  assert.equal(projected.parameters.properties.command.minLength, undefined)
  assert.match(projected.description, /\bpwsh\b/i)
  assert.notEqual(projected.description, externalBash.description)
  assert.equal(projected.origin.origin, externalBash)
})

test('unrelated and same-name bindings with different contracts are left alone', () => {
  for (const name of ['pwsh', 'bash', 'job_output', 'job_kill', 'job_list']) {
    const tool = definition(name, { command: string }, string)
    assert.equal(projectCommandBinding(tool), tool)
  }
})
