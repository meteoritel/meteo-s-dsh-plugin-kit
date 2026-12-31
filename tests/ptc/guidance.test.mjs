import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToolsSdk } from '@deepseek-ai/dsh-tool-registry-ptc'
import { apply as applyPtcFs } from '../../components/tools/ptc-fs.js'
import { apply as applyPtcSearch } from '../../components/tools/ptc-search.js'
import { projectSdkInstructions } from '../../components/tools/ptc-registry.js'

function captureRegistrations(plugin, config) {
  const registered = new Map()
  const base = {
    fs: {},
    extend(overrides) {
      return { ...this, ...overrides }
    },
    inject() {},
    on() {},
    get() {},
    tools: {
      register(tool) {
        registered.set(tool.name, tool)
        return () => registered.delete(tool.name)
      },
    },
  }
  plugin(base, config)
  return registered
}

test('ptc-fs deduplicates apply_patch guidance and keeps read recovery guidance concise', () => {
  const tools = captureRegistrations(applyPtcFs, {
    read: true,
    readImage: false,
    write: true,
    edit: true,
    applyPatch: true,
    readLimit: 2000,
    readMaxLineLength: 2000,
    readMaxBytes: 51200,
    readStreamMinSize: 10 * 1024 * 1024,
  })
  const patch = tools.get('apply_patch')
  assert.equal(patch.guidance.order, 'TOOL_APPLY_PATCH')
  assert.match(patch.guidance.text, /Prefer apply_patch.*contiguous surrounding context/)
  assert.doesNotMatch(patch.guidance.text, /checked first|not rolled back|re-read affected files/)
  assert.match(patch.description, /Preflight rejection.*partial commit.*without rollback.*re-read affected paths/)

  const read = tools.get('read')
  assert.equal(read.guidance.order, 'TOOL_READ')
  assert.match(read.guidance.text, /not shell cat, sed, head, or tail/)
  assert.match(read.guidance.text, /Read known paths directly.*after a missing-path error, locate the real path/)
  assert.match(read.description, /whole-document parser \(e\.g\. JSON\.parse\)/)
  assert.match(read.guidance.retirement, /no longer applies/)
})

test('ptc-search aligns glob and grep guidance with directory-overview and existence boundaries', async () => {
  const tools = captureRegistrations(applyPtcSearch, {
    sampleOverCapGlobResults: false,
    globMaxResults: 100,
    grepMaxMatches: 250,
    grepMaxLineBytes: 2000,
    searchMetaMaxBytes: 65536,
    rawOutputMaxBytes: 20_000_000,
    graceMs: 3000,
    stderrMaxBytes: 65536,
    timeoutMs: 30000,
  })
  const glob = tools.get('glob')
  assert.equal(glob.guidance.order, 'TOOL_GLOB')
  assert.match(glob.guidance.text, /files only, not directories/)
  assert.match(glob.guidance.text, /permitted read-only shell only when directory layout or file metadata/)
  assert.match(glob.description, /no spill file in run_code.*filter or summarize paths in code/)
  assert.match(glob.guidance.retirement, /no longer applies/)

  const grep = tools.get('grep')
  assert.equal(grep.guidance.order, 'TOOL_GREP')
  assert.match(grep.guidance.text, /first call for symbols or error text, scoped with path and include/)
  assert.match(grep.guidance.text, /no match or a text mention proves nothing about file existence/)
  assert.doesNotMatch(grep.guidance.text, /literal|String\.raw|incomplete/)
  assert.match(grep.description, /no spill file in run_code.*filter or group matches in code/)
  assert.match(grep.guidance.retirement, /no longer applies/)
})

test('SDK preamble distinguishes small direct inspect from summarized search output and adapts examples to bindings', () => {
  const string = { type: 'string' }
  const number = { type: 'number' }
  const object = (properties, required = []) => ({ type: 'object', properties, required })
  const multiLiteral = { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }
  const render = bindings => {
    const defs = bindings.map(binding => ({ description: 'Tool arguments must be lossless JSON.', output: string, ...binding }))
    const sdk = renderToolsSdk(defs)
    const projected = projectSdkInstructions(sdk, defs, '')
    return projected.slice(0, projected.indexOf('Program-only SDK bindings:'))
  }

  const grepAndRead = render([
    { name: 'grep', parameters: object({ literal: multiLiteral, pattern: string, path: string, include: string }) },
    { name: 'read', parameters: object({ file_path: string, offset: number, limit: number }, ['file_path']) },
  ])
  assert.match(grepAndRead, /small unmodified results \(such as a read window\)[\s\S]*filter, group, or summarize in code/)
  assert.match(grepAndRead, /tools\.grep\(\{ literal: \['intro', 'missing'\] \}\)/)
  assert.match(grepAndRead, /const excerpt = await tools\.read\(\{ file_path: hit\.path, offset: Math\.max\(1, hit\.lineNumber - 1\), limit: 3 \}\)/)
  assert.doesNotMatch(grepAndRead, /const file = await tools\.read\(\{ file_path: 'README\.md' \}\)/)
  assert.match(grepAndRead, /Promise\.all\(\[[\s\S]*?tools\.read\(/)

  const grepOnly = render([
    { name: 'grep', parameters: object({ literal: multiLiteral }) },
  ])
  assert.match(grepOnly, /tools\.grep\(\{ literal: \['intro', 'missing'\] \}\)/)
  assert.doesNotMatch(grepOnly, /tools\.read\(/)

  const incompatibleGrep = render([
    { name: 'grep', parameters: object({ pattern: string }, ['pattern']) },
    { name: 'read', parameters: object({ file_path: string, offset: number, limit: number }, ['file_path']) },
  ])
  assert.doesNotMatch(incompatibleGrep, /tools\.grep\(/)
  assert.match(incompatibleGrep, /const file = await tools\.read\(\{ file_path: 'README\.md' \}\)/)
})
