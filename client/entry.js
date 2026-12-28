window.__ModuleLoader__.load({
  id: 'dsh-meteo-plugin-kit',
  factory(hostRequire) {
    const React = hostRequire('react')
    const { installPersona } = require('../components/persona/client.js')
    const { installPlan } = require('../components/plan/client/composer.js')
    return {
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        installPersona(ctx, React)
        installPlan(ctx, React)
      },
    }
  },
})
