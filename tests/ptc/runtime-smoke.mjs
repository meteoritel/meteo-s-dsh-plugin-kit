import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

if (!process.env.DSH_INSTALL_DIR) throw new Error('Run this check from the DSH Desktop environment')
const anchor = pathToFileURL(path.join(process.env.DSH_INSTALL_DIR, 'package.json'))
const host = createRequire(anchor)
const { Context } = host('@deepseek-ai/cordis')
const ptc = host('@deepseek-ai/dsh-tool-registry-ptc')

// Resolve this checkout's peer imports from Desktop without installing into the user's profile.
const peers = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@deepseek-ai/') && context.parentURL?.includes('/components/ptc/')) {
      return next(name, { ...context, parentURL: anchor.href })
    }
    return next(name, context)
  },
})
const search = await import('dsh-meteo-plugin-kit/ptc/search')
peers.deregister()

const ctx = new Context()
const temp = path.resolve('.local/temp')
mkdirSync(temp, { recursive: true })
const dir = mkdtempSync(path.join(temp, 'grep-'))
try {
  await ctx.plugin(host('@deepseek-ai/dsh-session-data').SessionDataService)
  for (const name of [
    'session-projection', 'system-prompt', 'tools', 'fs-local', 'working-directory',
    'subprocess-local', 'sandbox-local', 'sandbox-policy', 'ptc-runtime-node',
  ]) {
    await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
  }
  const registration = ctx.plugin(search, { sampleOverCapGlobResults: false })
  await registration
  await ctx.plugin(ptc)

  assert.deepEqual(ctx.tools.getAll().map(tool => tool.name), ['run_code'])
  const grep = ctx.tools.getRegistration('grep')
  const sdk = ptc.renderToolsSdk([grep])
  assert.match(sdk, /literal\?: string/)
  assert.match(sdk, /pattern\?: string/)
  assert.deepEqual(grep.origin.parameters.required, ['pattern'])
  for (const args of [{}, { literal: 'x', pattern: 'y' }, { literal: '' }, { pattern: '' }, { literal: 'x', include: '!foo' }]) {
    await assert.rejects(grep.execute(args, { signal: AbortSignal.timeout(2000) }), { code: 'INVALID_ARGS' })
  }

  const terms = ['nativeFull(', '.withIdentity(', '.copy(', 'LootCodecCanonicalizer.component(', 'a|b', '--help', String.raw`C:\src\x`, '^$.*+?()[]{}|', '中文', 'foo(bar)']
  const lines = [...terms, 'Xcopy(', 'LootCodecCanonicalizerXcomponent(', 'a', 'b', 'foobar'].join('\n')
  writeFileSync(path.join(dir, 'Search.java'), lines)
  writeFileSync(path.join(dir, 'Excluded.txt'), lines)
  const code = `
    const path = ${JSON.stringify(dir)}
    const terms = ${JSON.stringify(terms)}
    const search = async literal => (await tools.grep({ literal, path, include: '*.java' })).matches.map(m => m.line)
    const hits = await Promise.all(terms.map(search))
    const regex = await tools.grep({ pattern: '^(a|b)$', path, include: '*.java' })
    const files = await tools.glob({ pattern: '*.java', path })
    inspect(JSON.stringify({ hits, regex: regex.matches.map(m => m.line), files: files.paths }))
  `
  const args = JSON.stringify({ code, description: 'Verify literal and regex searches' })
  const { results } = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: 'ptc-check', name: 'run_code', arguments: args }],
    signal: AbortSignal.timeout(15000),
  })
  const { result } = results[0]
  assert.equal(result.isError, false, JSON.stringify(result.content))
  const { hits, regex, files } = JSON.parse(result.value.logs.join(''))
  assert.deepEqual(hits, terms.map(term => [term]))
  assert.deepEqual(regex, ['a', 'b'])
  assert.deepEqual(files.map(file => path.basename(file)), ['Search.java'])
  await registration.dispose()
  assert.equal(ctx.tools.getRegistration('grep'), undefined)
  assert.equal(ctx.tools.getRegistration('glob'), undefined)
  console.log('PTC grep and glob smoke test passed')
} finally {
  assert.equal(path.dirname(dir), temp)
  rmSync(dir, { recursive: true, force: true })
  await ctx.fiber.dispose()
}
