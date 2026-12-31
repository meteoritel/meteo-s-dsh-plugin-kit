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

test('Bash keeps host controls and distinguishes foreground results from job acceptance', () => {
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
    assert.match(projected.description, /Host guidance.*sandbox\.denied.*runnerFailed/)
    assert.doesNotMatch(projected.description, /Prefer bash over pwsh/)
    assert.match(projected.description, /exitCode.*null.*nonzero.*not a tool exception/)
    assert.match(projected.description, /stdout\.text.*stderr\.text.*spillPath.*truncated/)
    assert.match(projected.description, /background or promoted.*jobId.*instead of rerunning/)
    const properties = projected.parameters.properties
    assert.deepEqual(Object.keys(properties), Object.keys(options))
    assert.equal(properties.sandbox_permissions, fields.sandbox_permissions)
    assert.equal(properties.workdir, fields.workdir)
    assert.match(properties.timeoutMs.description, /Host timeout policy.*positive/)
    assert.equal(fields.timeoutMs.description, 'Host timeout policy.')
    if (background) {
      assert.match(properties.run_in_background.description, /Default false.*does not confirm process start/)
    }
  }
})

test('Job snapshots, consuming reads and cancellation requests describe distinct outcomes', () => {
  const list = definition('job_list', {}, { type: 'array', items: job })
  const output = definition('job_output', { job_id: string, wait: { type: 'boolean' }, timeout_ms: number }, {
    type: 'object', properties: { text: string, job },
  })
  const kill = definition('job_kill', { job_id: string }, { type: 'object', properties: { outcome: string, job } })
  const read = projectCommandBinding(output)
  assert.match(projectCommandBinding(list).description, /without consuming output.*stopping.*Terminal/)
  assert.match(read.description, /consumes output.*job\.status.*same job_id.*code zero/)
  assert.match(read.parameters.properties.timeout_ms.description, /Positive milliseconds for wait: true/)
  assert.match(projectCommandBinding(kill).description, /cancellation-requested.*does not confirm termination/)
  assert.equal(read.output, output.output)
  assert.equal(read.origin, output)
  assert.equal(read.execute, output.execute)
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
  assert.match(preferred.description, /Prefer bash over pwsh when both are available\./)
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
  assert.match(projected.description, /Prefer bash over pwsh when both are available\./)
  assert.match(projected.description, /sandbox\.denied.*jobId/)
  assert.equal(projected.origin.origin, externalBash)
})

test('unrelated and same-name bindings with different contracts are left alone', () => {
  for (const name of ['pwsh', 'bash', 'job_output', 'job_kill', 'job_list']) {
    const tool = definition(name, { command: string }, string)
    assert.equal(projectCommandBinding(tool), tool)
  }
})
