import { build } from 'esbuild'

// Neutral resolution uses the pure character-reference decoder, not the DOM implementation.
await build({
  entryPoints: ['client/entry.js'],
  outfile: 'dist/client.js',
  bundle: true,
  platform: 'neutral',
  mainFields: ['module', 'main'],
  format: 'iife',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
})
