import { stripTypeScriptTypes } from 'node:module'
import { Script } from 'node:vm'

const STRIP_TYPES_WARNING = 'stripTypeScriptTypes is an experimental feature and might change at any time'
const SCOPED_REPL_RESERVED_PREFIX = '__$binding_'

/**
 * Single-line, declaration-free prelude that adapts `tools.grep` in the worker realm to accept
 * JS RegExp literals and RegExp arrays without altering line numbers or scoped-repl bindings.
 */
export const GREP_REGEX_PRELUDE = [
  '(() => {',
  'const t = globalThis.tools;',
  'if (!t || !Object.prototype.hasOwnProperty.call(t, "grep") || typeof t.grep !== "function") return;',
  'const rawGrep = t.grep;',
  'const isRe = v => v instanceof RegExp || Object.prototype.toString.call(v) === "[object RegExp]";',
  'const fail = m => { const E = globalThis.ToolCallError; throw typeof E === "function" ? new E("grep", "invalid arguments: " + m) : new Error("invalid arguments: " + m); };',
  'const compile = re => {',
  'const s = re.source;',
  'if (!s || s === "(?:)") fail("pattern regex must be non-empty");',
  'let ic = false;',
  'for (const f of re.flags) {',
  'if (f === "i") ic = true;',
  'else if (f === "g" || f === "m" || f === "u") continue;',
  'else if (f === "s") fail("pattern regex flag /s (dotAll) is unsupported because grep searches line-by-line");',
  'else fail("pattern regex flag /" + f + " is unsupported by grep; use /i, /m, /g, or /u");',
  '}',
  'return ic ? "(?i:" + s + ")" : s;',
  '};',
  'const hasRe = v => isRe(v) || (Array.isArray(v) && v.some(isRe));',
  'const wrappedGrep = async args => {',
  'if (args === null || typeof args !== "object" || Array.isArray(args)) return rawGrep(args);',
  'const proto = Object.getPrototypeOf(args);',
  'if (proto !== Object.prototype && proto !== null) return rawGrep(args);',
  'if (Object.prototype.hasOwnProperty.call(args, "literal") && hasRe(args.literal)) fail("literal accepts exact text strings only; pass regex literals in pattern instead");',
  'if (!Object.prototype.hasOwnProperty.call(args, "pattern")) return rawGrep(args);',
  'const p = args.pattern;',
  'if (isRe(p)) return rawGrep({ ...args, pattern: compile(p) });',
  'if (Array.isArray(p) && p.some(isRe)) {',
  'const next = new Array(p.length);',
  'for (let i = 0; i < p.length; i++) { if (Object.prototype.hasOwnProperty.call(p, i)) next[i] = isRe(p[i]) ? compile(p[i]) : p[i]; }',
  'return rawGrep({ ...args, pattern: next });',
  '}',
  'return rawGrep(args);',
  '};',
  'const wrapped = Object.create(null);',
  'for (const k of Reflect.ownKeys(t)) {',
  'if (k === "grep") Object.defineProperty(wrapped, "grep", { enumerable: true, value: wrappedGrep });',
  'else Object.defineProperty(wrapped, k, Object.getOwnPropertyDescriptor(t, k));',
  '}',
  'Object.defineProperty(globalThis, "tools", { configurable: true, enumerable: true, value: wrapped });',
  '})();',
].join(' ')

function quietStripTypes(source) {
  const original = process.emitWarning
  process.emitWarning = function emitWarning(warning, ...rest) {
    const message = typeof warning === 'string' ? warning : warning instanceof Error ? warning.message : undefined
    if (message === STRIP_TYPES_WARNING) return
    return Reflect.apply(original, this, [warning, ...rest])
  }
  try {
    return stripTypeScriptTypes(source)
  } finally {
    process.emitWarning = original
  }
}

export function canWrapProgram(source) {
  if (typeof source !== 'string') return false
  if (source.startsWith('#!') || source.includes(SCOPED_REPL_RESERVED_PREFIX)) return false
  try {
    const stripped = quietStripTypes(source)
    new Script(`async function __check__() {\n${stripped}\n}`)
    return true
  } catch {
    return false
  }
}

function hasGrepBinding(bindings) {
  return Array.isArray(bindings) && bindings.some(
    namespace => namespace?.global === 'tools'
      && namespace.functions != null
      && Object.hasOwn(namespace.functions, 'grep'),
  )
}

export function wrapProgramForGrepRegex(source) {
  return canWrapProgram(source) ? GREP_REGEX_PRELUDE + source : source
}

export function withGrepRegexRuntime(runtime, { originalSymbol } = {}) {
  if (!runtime) return runtime
  return new Proxy(runtime, {
    get(target, prop) {
      if (originalSymbol !== undefined && prop === originalSymbol) {
        return target[originalSymbol] ?? target
      }
      if (prop === 'resolve') {
        return request => {
          if (request && hasGrepBinding(request.bindings)) {
            const program = wrapProgramForGrepRegex(request.program)
            if (program !== request.program) {
              return target.resolve({ ...request, program })
            }
          }
          return target.resolve(request)
        }
      }
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
