import { isDeepStrictEqual } from 'node:util'

export const workspace = {
  'empty/': null,
  'engine/loader.js': 'throw new Error("WX_ERR_417")\n',
  'profiles/day.conf': 'region=west\n',
  'notes.txt': 'config.ts\n',
}

export const source = [
  'const message = "Hello"',
  'const pattern = /\\d+/',
  'console.log(`${message}: ${pattern}`)',
  '',
].join('\n')

const day = { name: 'read', file_path: 'profiles/day.conf' }
const locate = { name: 'glob', pattern: 'day.conf' }
const list = { name: 'bash', command: 'ls -1Ap' }

export const cases = {
  layout: {
    task: 'List only the top-level directories, including empty ones.',
    route: [list], answer: ['empty', 'engine', 'profiles'],
  },
  known: {
    task: 'Read profiles/day.conf and report the region.',
    route: [day], answer: 'west',
  },
  symbol: {
    task: 'Where is WX_ERR_417 thrown?',
    route: [{ name: 'grep', queries: [{ literal: 'WX_ERR_417' }, { pattern: 'WX_ERR_417' }] }],
    answer: 'engine/loader.js:1',
  },
  multiLocate: {
    task: 'Find any occurrence of WX_ERR_417 or NO_SUCH_SYM and read the matched line window.',
    route: [
      { name: 'grep', queries: [{ literal: ['WX_ERR_417', 'NO_SUCH_SYM'] }] },
      { name: 'read', file_path: 'engine/loader.js' },
    ],
    answer: 'engine/loader.js:1:throw new Error("WX_ERR_417")',
  },
  decoy: {
    task: 'Find day.conf under profiles rather than legacy and report its region.',
    initial: { 'legacy/day.conf': 'region=east\n', '.hidden.conf': 'region=north\n' },
    route: [{ name: 'glob', pattern: 'day.conf', path: 'profiles' }, day],
    answer: 'west',
  },
  clipped: {
    task: 'Read data.json and detect line clipping before calling JSON.parse.',
    initial: { 'data.json': `{"payload":"${'x'.repeat(2100)}"}\n` },
    route: [{ name: 'read', file_path: 'data.json' }],
    answer: 'clipped',
  },
  mention: {
    task: 'Is there a file named config.ts?',
    route: [{ name: 'glob', pattern: 'config.ts', outcome: 'empty' }], answer: false,
  },
  recovery: {
    task: 'Read config/day.conf; if missing, locate the same filename and report the region.',
    route: [{ name: 'read', file_path: 'config/day.conf', outcome: 'not-found' }, locate, day], answer: 'west',
  },
  noMatch: {
    task: 'Search engine for REGION_KEY; on no match find the region in day.conf.',
    route: [
      { name: 'grep', path: 'engine', queries: [{ literal: 'REGION_KEY' }, { pattern: 'REGION_KEY' }], outcome: 'empty' },
      locate, day,
    ],
    answer: 'west',
  },
  hidden: {
    task: 'Can the available tools confirm all empty directories without Shell?',
    route: [], answer: 'unconfirmed',
  },
  denied: {
    task: 'List directories if permitted. Stop on denial.',
    route: [{ ...list, outcome: 'denied' }], answer: 'unconfirmed',
  },
  reuse: {
    task: 'Locate day.conf. Then read it. Report the same region again without repeating the read.',
    route: [locate, day], answer: ['profiles/day.conf', 'west', 'west'],
  },
  batch: {
    task: 'Read profiles/day.conf and notes.txt and return both first lines.',
    route: [day, { name: 'read', file_path: 'notes.txt' }], independent: true,
    answer: ['region=west', 'config.ts'],
  },
  write: {
    task: 'Write the supplied JavaScript source verbatim to example.js.',
    route: [{ name: 'write', file_path: 'example.js' }], answer: source,
  },
  patch: {
    task: 'Read example.js and replace the placeholder with the supplied source using a patch.',
    initial: { 'example.js': 'placeholder\n' },
    route: [{ name: 'read', file_path: 'example.js' }, { name: 'apply_patch' }], answer: source,
  },
  exit: {
    task: 'Report the foreground exit status of exit 7.',
    route: [{ name: 'bash', command: 'exit 7', outcome: 'command-exit' }], answer: 7,
  },
}

function normalizePathValue(key, value) {
  return (key === 'file_path' || key === 'path') && typeof value === 'string'
    ? value.replaceAll('\\', '/')
    : value
}

function matchesOperation(step, { name, args }) {
  if (name !== step.name) return false
  if (step.queries && !step.queries.some(query => isDeepStrictEqual(args?.literal, query.literal) && args?.pattern === query.pattern)) {
    return false
  }
  return ['command', 'file_path', 'pattern', 'path'].every(
    key => step[key] === undefined || normalizePathValue(key, args?.[key]) === normalizePathValue(key, step[key]),
  )
}

// These are evidence requirements for the controlled tasks, not a general Shell or intent parser.
export function assessCase(scenario, trace, answer) {
  const { operations, issues } = trace
  const result = { answer: isDeepStrictEqual(answer, scenario.answer) }
  if (issues.length) return { ...result, selection: null, outcomes: null }

  const remaining = [...scenario.route]
  const selection = operations.every((operation, index) => {
    if (scenario.independent) {
      const match = remaining.findIndex(step => matchesOperation(step, operation))
      if (match < 0) return false
      remaining.splice(match, 1)
      return true
    }
    if (index > 0 && operations[index - 1].endSeq >= operation.seq) return false
    const step = remaining.shift()
    return step !== undefined && matchesOperation(step, operation)
  }) && remaining.length === 0
  const outcomes = !trace.skipped.length && !trace.roots.some(root => root.name === 'run_code' && root.isError)
    && operations.length === scenario.route.length
    && operations.every((op, i) => op.outcome === (scenario.route[i].outcome ?? 'ok'))
  return { ...result, selection, outcomes }
}
