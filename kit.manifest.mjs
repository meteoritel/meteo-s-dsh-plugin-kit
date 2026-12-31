export const KIT_MANIFEST = Object.freeze({
  packageName: 'dsh-meteo-plugin-kit',
  clientAnchor: Object.freeze({
    entry: './client/anchor.js',
    patchId: 'meteo-persona-client-anchor',
  }),
  clientBundle: Object.freeze({
    outfile: './dist/client.js',
    platform: 'web',
    immediately: true,
    hostInject: Object.freeze([
      '@deepseek-ai/dsh-client-ui-model-selection',
      '@deepseek-ai/dsh-client-ui-context-menu',
    ]),
  }),
  components: Object.freeze([
    Object.freeze({
      id: 'bash',
      dir: 'components/bash',
      localeDir: 'components/bash/locale',
      exports: Object.freeze({
        './bash/executor': './components/bash/executor.js',
        './bash/terminal': './components/bash/terminal.js',
      }),
      patch: Object.freeze({
        persistentTerminal: Object.freeze({
          id: 'meteo-bash-terminal-global',
          name: 'dsh-meteo-plugin-kit/bash/terminal',
          config: Object.freeze({
            backendType: 'coreutils-bash',
            shellDialect: 'bash',
            timeoutMs: 30000,
          }),
        }),
      }),
    }),
    Object.freeze({
      id: 'tools',
      dir: 'components/tools',
      localeDir: 'components/tools/locale',
      exports: Object.freeze({
        './ptc/registry': './components/tools/ptc-registry.js',
        './ptc/fs': './components/tools/ptc-fs.js',
        './ptc/search': './components/tools/ptc-search.js',
      }),
    }),
    Object.freeze({
      id: 'persona',
      dir: 'components/persona',
      localeDir: 'components/persona/locale',
      exports: Object.freeze({
        './persona': './components/persona/index.js',
      }),
      assetExports: Object.freeze({
        './personas/*.md': './components/persona/personas/*.md',
      }),
      client: Object.freeze({
        entry: './components/persona/client/index.js',
        installer: 'installPersona',
        inject: Object.freeze(['slots', 'locale', 'sessions']),
      }),
      patch: Object.freeze({
        rootInserts: Object.freeze([
          Object.freeze({ id: 'meteo-persona', name: 'dsh-meteo-plugin-kit/persona' }),
        ]),
      }),
    }),
    Object.freeze({
      id: 'plan',
      dir: 'components/plan',
      localeDir: 'components/plan/locale',
      exports: Object.freeze({
        './plan': './components/plan/index.js',
        './plan/api': './components/plan/http.js',
      }),
      client: Object.freeze({
        entry: './components/plan/client/card.js',
        installer: 'installPlan',
        inject: Object.freeze(['slots', 'locale']),
      }),
      patch: Object.freeze({
        rootInserts: Object.freeze([
          Object.freeze({ id: 'meteo-plan-api', name: 'dsh-meteo-plugin-kit/plan/api' }),
        ]),
        mode: 'enhanced',
      }),
    }),
    Object.freeze({
      id: 'running-sessions',
      dir: 'components/running-sessions',
      localeDir: 'components/running-sessions/locale',
      exports: Object.freeze({
        './running-sessions': './components/running-sessions/index.js',
      }),
      client: Object.freeze({
        entry: './components/running-sessions/client/index.js',
        installer: 'installRunningSessions',
        inject: Object.freeze(['slots', 'locale']),
      }),
      patch: Object.freeze({
        rootInserts: Object.freeze([
          Object.freeze({ id: 'meteo-running-sessions', name: 'dsh-meteo-plugin-kit/running-sessions' }),
        ]),
      }),
    }),
  ]),
})

export function deriveExpectedExports(manifest = KIT_MANIFEST) {
  const exportsMap = {
    '.': manifest.clientAnchor.entry,
    './client': manifest.clientBundle.outfile,
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
    './package.json': './package.json',
  }

  for (const component of manifest.components) {
    for (const [subpath, target] of Object.entries(component.exports)) {
      exportsMap[subpath] = target
      if (component.localeDir) {
        exportsMap[`${subpath}/locale/*.json`] = `./${component.localeDir}/*.json`
      }
    }
    for (const [subpath, target] of Object.entries(component.assetExports ?? {})) {
      exportsMap[subpath] = target
    }
  }
  return exportsMap
}

export function deriveClientInject(manifest = KIT_MANIFEST) {
  const services = new Set()
  for (const component of manifest.components) {
    for (const service of component.client?.inject ?? []) services.add(service)
  }
  return [...services]
}

export function componentById(id, manifest = KIT_MANIFEST) {
  const found = manifest.components.find(component => component.id === id)
  if (!found) throw new Error(`Unknown component in kit manifest: ${id}`)
  return found
}
