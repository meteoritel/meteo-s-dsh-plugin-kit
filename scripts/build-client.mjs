import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { deriveClientInject, KIT_MANIFEST } from '../kit.manifest.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const clients = KIT_MANIFEST.components.filter(component => component.client)
const inject = deriveClientInject(KIT_MANIFEST)

const requires = clients
  .map(({ client }) => `    const { ${client.installer} } = require(${JSON.stringify(client.entry)})`)
  .join('\n')
const calls = clients
  .map(({ client }) => `        ${client.installer}(ctx, React, ReactDOM)`)
  .join('\n')

const entrySource = [
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(KIT_MANIFEST.packageName)},`,
  '  factory(hostRequire) {',
  "    const React = hostRequire('react')",
  "    const ReactDOM = hostRequire('react-dom')",
  requires,
  '    return {',
  `      inject: ${JSON.stringify(inject)},`,
  '      apply(ctx) {',
  calls,
  '      },',
  '    }',
  '  },',
  '})',
  '',
].join('\n')

// Neutral resolution uses the pure character-reference decoder, not the DOM implementation.
await build({
  stdin: {
    contents: entrySource,
    resolveDir: root,
    sourcefile: 'client/generated-entry.js',
  },
  outfile: path.join(root, KIT_MANIFEST.clientBundle.outfile),
  bundle: true,
  platform: 'neutral',
  mainFields: ['module', 'main'],
  format: 'iife',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
})
