# Coreutils Bash for DeepSeek Harness

[简体中文](README.md) | [English](README.en.md)

This bundle adds native Bash backed by Microsoft Coreutils to DeepSeek Harness (DSH) on Windows while retaining official PowerShell capabilities. The standard/ptc/cordis presets expose both one-shot `bash` and `pwsh`; minimal exposes persistent Bash and PowerShell. The chat preset mounts no shell tool, so this bundle leaves it untouched. The bundle also includes an independent `coreutils-persona` component and a **Persona prompt** switch in the composer model menu that injects an external Markdown persona file as the system prompt persona prefix for the current session.

## How it works

The bundle hooks into DSH's standard composition through a [cordis.patch.yml](cordis.patch.yml) patch layer:

- It keeps the root `pwsh-sandbox` executor (`@deepseek-ai/dsh-pwsh-sandbox`) for permission-presets. Each executable Agent preset mounts two separate `shell` isolation groups: official `pwsh-sandbox` + `tool-pwsh`, and this package's `coreutils-bash-sandbox` + `tool-bash`. The providers never share a `ctx.shell` scope, including concurrently retained preset generations. Each tool retains its own sandbox and approval semantics.
- It rewrites the shell rows of `standard`, `ptc`, `cordis`, and `minimal`: the first three expose both one-shot tools, while minimal exposes two persistent tools backed by distinct Bash and PowerShell PTY backend types.
- It registers a `coreutils-bash` backend into the persistent terminal group (`optional-persistent-terminals`, from the official terminal bundle); when that bundle is not selected, the insert is skipped with a warning and everything else keeps working.
- Only Bash child processes get the Coreutils and Bash directories prepended to `PATH`, plus `DSH_COREUTILS_BASH=1` and `DSH_COREUTILS_BIN`; native pwsh command resolution is left unchanged.
- It inserts the `coreutils-tool-schema-guard` component in the root scope. The component listens to `tools/change` and normalizes `parameters` that fall outside DSH's supported JSON Schema subset for external tools such as MCP servers, so PTC SDK generation no longer degrades a whole tool's argument type to `unknown`.
- It inserts the `coreutils-persona` component in the root scope (`name: 'dsh-coreutils-bash'`, package root entry `./persona.js`) for session-scoped persona prompt replacement, its slash command, and its Client pane. It overrides no preset declaration and does not depend on the Bash executor or `coreutils-tool-schema-guard`.

Existing Harness sandbox modes, approvals, timeout budgets, output limits, cancellation, and process cleanup remain active.

## Tool schema normalization

The bundle mounts `dsh-coreutils-bash/tool-schema-guard`. In the root scope the component reads currently visible tool definitions through `ctx.tools.getAll()` and rechecks them after `tools/change`. It rewrites only `parameters` rejected by `assertSupportedJsonSchema`; schemas already inside the subset stay untouched. When listing definitions or normalizing one definition fails, it logs a warning and skips without throwing into the `tools/change` event.

For an external JSON Schema, the normalizer:

- resolves local `$ref`/`$defs`/`definitions` with cycle protection;
- merges object `allOf` shapes and maps `anyOf`, type arrays, and OpenAPI `nullable` to `oneOf` unions;
- maps tuple `items`/`prefixItems` to a union item type and adds an unconstrained property for every `required` name missing from `properties`;
- preserves `type`, `properties`, `required`, `items`, `enum`, `const`, and the `description`/`title`/`default`/`examples` annotations;
- drops constraints the subset cannot express, such as `$schema`, `minimum`/`maximum`, `exclusiveMinimum`, `minItems`/`maxItems`, `pattern`, `format`, `multipleOf`, and `uniqueItems`.

The component processes definitions returned by parameterless `ctx.tools.getAll()` in the root scope along with their `origin` chains (which covers tools registered at the root scope, such as MCP tools). Under DSH's root registry contract, parameterless `getAll()` returns only the entries of the root selected by the unscoped context, and a PTC root returns only its `run_code` entry. Tool definitions bound inside preset- or Agent-specific roots that do not appear in that view are outside its coverage. Constraints dropped during normalization no longer appear in the processed definition's model-visible schema.

For MCP tools, `@deepseek-ai/dsh-mcp-client` already filters `outputSchema` through the same subset before the definition reaches any plugin; unsupported output schemas are discarded to `{}`, and the plugin layer cannot recover the original `outputSchema`. `structuredContent` therefore stays `JsonValue` in the PTC output type for those tools; restoring it requires DSH upstream to retain the original output schema.

## Persona prompt replacement

### Usage

- On the Coreutils Bash plugin page, **Included components** lists `coreutils-tool-schema-guard` and `coreutils-persona`. The former normalizes tool schemas; the latter replaces the persona prompt. The Bash executor remains on each preset's `dsh-coreutils-bash/executor` row.
- Open the composer's model selection menu and click **Persona prompt** to open its detail pane.
- The pane provides a session-scoped switch and the persona file list. New sessions start enabled with the `default` persona file (`personas/default.md` built in). Enabling applies from the next model step's prompt assembly boundary; turning off restores that preset's original `persona.prefix` text. An explicit off choice in a session is retained in its session events.
- Supported on `standard`, `ptc`, and `cordis`. `minimal` (`complete: true` standalone prompt) and `chat` are unsupported; the pane disables the controls and explains why.
- Slash commands are also available for the session: `/coreutils-persona on [id]`, `/coreutils-persona off`, and `/coreutils-persona select <id>`.

### External file format

Persona text comes from external `.md` files rather than JS hardcoding, with a placeholder example in `personas/default.md`:

```markdown
---
id: default
name: Example persona (placeholder)
description: Placeholder file that replaces the persona prefix while the switch is on
---
You are an assistant using a persona prompt mounted from an external file.
This Markdown body is injected verbatim while the session persona switch is on; {{...}} variables are not interpolated.
```

- Frontmatter accepts flat `key: value` scalars only. `id` must match `[a-z0-9-]+` and `name` must be non-empty; omitting `id` falls back to the filename stem. The body must be non-empty after trimming.
- The built-in directory is `personas/`. Setting `personaDir` on the root plugin row appends an external directory (with `~/` home expansion); files in a later directory override built-in files sharing the same `id`.
- Directories are watched with `fs.watch` and reload into an atomic in-memory snapshot after a short debounce. A malformed file logs a warning and is skipped without breaking other files. While enabled, deleting or emptying the selected file releases the override and falls back to the preset's original persona prefix; restoring the file re-applies it.

### Component isolation and data flow

- The root component row `coreutils-persona` (`name: 'dsh-coreutils-bash'`, exporting `./persona.js` and doubling as the package-name anchor for client-modules discovery) depends only on DSH's `sessionProjections`, `commands`, `systemPrompt`, and `agents` services. It references neither `executor` nor `tool-schema-guard`.
- The patch neither overrides preset `persona` rows nor inserts persona sub-rows into presets. On `agent.ctx` (Agent scope, nearer than preset scope) the component registers a `deployment:persona-prefix` section only while the switch is on, the preset is supported, and the selected file exists. Turning off, losing the file, or switching to an unsupported preset disposes that registration so the preset's own `persona.prefix` applies, without hardcoded fallback text or `complete`.
- Switch actions use the built-in remote command entry to execute `/coreutils-persona` and write standard `command/run` and `command/done` session events (no custom session event types).
- The `coreutilsPersona` session projection keeps `{ preset, enabled, personaId, pending }` with a pure reducer: the initial state is enabled with the `default` persona, arguments apply only when the paired command settles as `success`, and `agent-preset/selected` is folded to track the current preset. `stateVersion` is `3`; restart, resume, and fork reconstruct state deterministically from the session log. Zod schemas validate both the state and the wire view.
- The projection publishes `{ preset, supported, enabled, personaId, personas }` through `wire.view` to the Client's `useProjection('coreutilsPersona')`. The UI keeps no optimistic state and reports failures via the menu host's `reportFailure`.
- The Host listens to `agent/created`, `agent/disposed`, `session/event`, and persona catalog snapshot changes to reconcile overrides for every live Agent. Unloading or disabling the plugin releases every override and closes directory watchers.

## Prerequisites

- Windows (this bundle is only meaningful on Windows).
- Git for Windows or MSYS2, providing `bash.exe`.
- Microsoft Coreutils, installed for example with `winget install Microsoft.Coreutils`.
- `pnpm` on `PATH` when installing through the CLI standard flow.

Microsoft Coreutils supplies native Windows utilities such as `ls`, `cat`, `grep`, and `find` (uutils-based); it is not a Bash interpreter. The bundle therefore requires both components and never silently falls back to PowerShell.

## Installation

This bundle is a standard DSH third-party bundle (`package.json` declares `dsh.bundle.patch`) and installs through DSH's standard installation flow:

All of the following use the same standard installation flow and are equivalent:

- **Desktop app / Web UI**: the sidebar **Plugins** page → install, entering an install spec — one click.
- **Agent tool**: ask the agent to call `plugin_manager` `install_bundle`.
- **CLI**: `dsh plugin add <spec>` (or `dsh plugin --profile <name> add <spec>`).

The GitHub repository spec is recommended; it installs the latest published version directly.

Supported install specs:

| Form | Example |
| --- | --- |
| Local directory (absolute path) | `D:\github\dsh-coreutils-bash` |
| GitHub repository | `github:fqscfqj/dsh-coreutils-bash` |
| Git URL | `git+https://github.com/fqscfqj/dsh-coreutils-bash.git` |

Installation enables the bundle by default. Installation and selection affect every session in the profile; `plugin_manager` tool operations require `danger-full-access` or per-call approval. If the dependency already exists (for example previously wired in by hand as `link:`), the standard install reports `already-installed`; remove it first and install again to run the full flow.

Additional notes:

- Installing from a local directory wires the package in with pnpm `link:`; the peer-dependencies WARN in the install log is expected — those peers are provided by the DSH runtime itself. GitHub / Git URL installs are copy installs and do not emit the warning.
- Installation is profile-level configuration; a running DSH instance must be restarted (or a new session started) before the newly installed bundle is loaded.

### Verify the installation

In any session's Bash tool run:

```bash
echo "$DSH_COREUTILS_BASH"; command -v ls; ls --version
```

Expect `DSH_COREUTILS_BASH=1`, an `ls` resolved inside the Coreutils directory, and an `ls (uutils coreutils) …` version line.

## Configuration

The default resolver checks common Git for Windows, MSYS2, and Microsoft Coreutils locations (`C:\Program Files\Git`, `C:\msys64`, `C:\Program Files\coreutils`, `%LOCALAPPDATA%\Programs\coreutils`, scoop, and `PATH`). A Git or MSYS2 install outside those locations needs no configuration: the resolver derives the install root from entries such as `…\Git\cmd`, `…\Git\bin`, and `…\usr\bin` on `PATH` and prefers the `bash.exe` found there. The `bash.exe` in the system directory (the WSL launcher) is never treated as a Bash interpreter. When the install location cannot be derived from `PATH`, override the following fields on the plugin row:

### Persona prompt component (`coreutils-persona`)

| Field | Default | Meaning |
| --- | --- | --- |
| `personaDir` | none | Additional directory of external persona `.md` files (supports `~/`); files override built-in files sharing the same `id` |

### Executor (`dsh-coreutils-bash/executor`)

| Field | Default | Description |
| --- | --- | --- |
| `cwd` | `process.cwd()` | Command working directory |
| `timeoutMs` | `120000` | Per-command timeout |
| `maxTimeoutMs` | `600000` | Timeout ceiling |
| `maxOutputBytes` | `64000` | Output truncation threshold |
| `maxSpillBytes` | `67108864` | Spill file cap |
| `graceMs` | `3000` | Termination grace period |
| `bashPath` | auto-resolved | Full path to `bash.exe` |
| `coreutilsPath` | auto-resolved | Path to the `coreutils.exe` executable; set explicitly for nonstandard locations |
| `coreutilsBinPath` | auto-resolved | Coreutils command directory; must contain `ls.exe`, `cat.exe`, `grep.exe`, `find.exe` |

### Terminal backend (`dsh-coreutils-bash/terminal`)

Besides the same `bashPath` / `coreutilsPath` / `coreutilsBinPath` overrides:

| Field | Default | Description |
| --- | --- | --- |
| `backendType` | `coreutils-bash` | Backend name registered with `ctx.terminals` |
| `shellDialect` | `bash` | Only `bash` is supported |
| `shellPath` / `shellArgs` | derived from the runtime | Override the shell command and arguments |
| `rows` / `cols` | `40` / `160` | Initial PTY size |
| `scrollbackLines` / `scrollbackMaxBytes` | `10000` / 4 MiB | Scrollback buffer |
| `maxReadBytes` | `262144` | Per-read cap (must not exceed the scrollback byte cap) |
| `pollIntervalMs` / `exactProbeAfterMs` | `50` / `150` | Readiness polling |
| `idleSilenceMs` / `handoffGraceMs` | `3000` / `500` | Silence and handoff grace |
| `promptTailGraceMs` | `0` | Prompt-tail tolerance |
| `timeoutMs` | `30000` | Startup readiness timeout |
| `disposeGraceMs` | `3000` | Disposal grace period |

## Behavior

- `standard`, `ptc`, and `cordis` expose both one-shot `bash` and `pwsh`; each call starts a fresh process.
- `minimal` exposes persistent `bash` and `pwsh`: cwd, variables, functions, and imported modules persist independently in each shell. They do not share process-local state.
- `chat` mounts no shell tool, so this bundle leaves its upstream declaration unchanged.
- The official persistent terminal bundle still supplies the default Windows PowerShell `shell` backend; this bundle only adds `coreutils-bash` beside it.

## Preserving PowerShell capabilities

Use native PowerShell syntax directly in the `pwsh` tool, without a Bash parsing layer. Object creation, filtering, and property access remain in one PowerShell pipeline:

```powershell
1, 2, 3 | ForEach-Object { [pscustomobject]@{ Value = $_; Double = $_ * 2 } } |
  Where-Object Double -gt 2 | Select-Object Value, Double | ConvertTo-Json -Compress
```

Cmdlets, modules, Windows paths, `$env:NAME`, the registry provider, and object pipelines within PowerShell remain native PowerShell features. This bundle does not translate them to Bash or reimplement the PowerShell executor.

The native DSH boundaries still apply:

- One-shot `pwsh` uses `-NoProfile`; explicitly `Import-Module` when needed. Use minimal's persistent `pwsh` or the official PowerShell terminal for cross-call state.
- Read-only ConstrainedLanguage restricts non-core .NET types, `Add-Type`, COM, and reflection. Workspace-write and host policy may also restrict operations. Keeping pwsh does not bypass sandbox policy or grant administrator privileges.
- Bash/PowerShell process boundaries carry bytes/text rather than live objects; explicitly use `ConvertTo-Json` and `ConvertFrom-Json` for structured interchange.
- Older or Bash-only sessions can still explicitly launch a child: `pwsh.exe -NoLogo -NoProfile -NonInteractive -Command '$items = 1, 2, 3; $items | ForEach-Object { $_ * 2 }'`. Outer single quotes prevent Bash from expanding `$`; use `-File` with Windows paths or UTF-16LE Base64 `-EncodedCommand` for complex scripts. A child does not retain pwsh state and remains subject to its parent's sandbox. Do not switch shells to retry a denied operation.

Use Bash for regular commands and Coreutils, and `pwsh` for native Windows operations or PowerShell object processing. No provider dialect switching or disabling this bundle is needed.

## Troubleshooting

When resolution fails, the executor throws a diagnostic listing the `bash.exe` candidate paths it checked, the Coreutils command directories it checked, and installation guidance. When you see it:

1. Confirm `bash.exe` runs directly from Git Bash/MSYS2.
2. Confirm the Coreutils command directory contains `ls.exe`, `cat.exe`, `grep.exe`, `find.exe`.
3. Set `bashPath`, `coreutilsPath`, or `coreutilsBinPath` explicitly on the plugin row.

The repository ships two self-check scripts (Node.js required):

```bash
node scripts/test-resolve.mjs   # verify runtime resolution and a real bash run
node scripts/probe.mjs          # probe the bash + Coreutils pairing under a controlled PATH
```

## Windows notes

Bash commands use Bash syntax and Git Bash/MSYS2 path conventions. Microsoft Coreutils follows Windows ACL and process semantics, so POSIX signals, `/dev/null`, Unix permissions, and every GNU utility should not be assumed to behave exactly as on Linux.

## Compatibility

`package.json` declares `engines.dsh: ^0.4.0-alpha.1` and sets the peer range of `@deepseek-ai/dsh-bash-local`, `@deepseek-ai/dsh-bash-sandbox`, `@deepseek-ai/dsh-pwsh-sandbox`, `@deepseek-ai/dsh-tool-pwsh`, `@deepseek-ai/dsh-tool-pwsh-persistent`, `@deepseek-ai/dsh-sandbox`, `@deepseek-ai/dsh-terminal-bash`, and `@deepseek-ai/dsh-tools` to `^0.4.0-alpha.1` (`@deepseek-ai/cordis` is `~4.2.2-alpha.3` and `@deepseek-ai/schemastery` is `^3.20.2-alpha.3`); `zod` is a runtime dependency of the persona component. DSH releases outside that range are rejected with `incompatible-version` on install or startup. The executor overrides command argv and runtime environment injection and points `program.executable` at the resolved Bash executable path.

Preset overrides replace the preset `config` wholesale. Non-shell rows mirror the upstream built-in preset declarations (including `progress-updates`, top-level subagent tools, the `tool-skill` config, and upstream `tool-plugin-market` toggles); only shell rows are replaced. Preset `order` values track the shipped roster (standard 1, chat 2, ptc 3, minimal 4, cordis 5), and `chat` is left untouched. When DSH changes its preset structure, update [cordis.patch.yml](cordis.patch.yml) accordingly. `scripts/parse-patch.mjs` checks required entries, shell isolation groups, the plan-mode anchor, and roster `order`, confirms `coreutils-persona` is the single root component row using the bare package anchor with no preset-local persona section override, and rejects references to packages DSH no longer ships (including workflow tool packages and the retired PTC selector), leftover `workflowEngine`/`delegation` declarations, a missing `progress-updates` row, and any `chat` override.


The preset patches replace the built-in presets' shell configuration wholesale; when DSH's preset structure changes, [cordis.patch.yml](cordis.patch.yml) must be updated to match, and each override's `order` must track the shipped roster (standard 1, chat 2, ptc 3, minimal 4, cordis 5). `scripts/parse-patch.mjs` rejects references to packages DSH no longer ships, a `chat` override, and a misplaced `order`.

## Development

- `scripts/parse-patch.mjs` — verifies patch structure, shell isolation, root components (including `coreutils-persona`), and roster constraints, and rejects removed package references.
- `scripts/test-schema.mjs` — verifies external JSON Schema normalization and subset boundaries.
- `scripts/test-persona.mjs` — verifies persona file parsing, directory override and hot reload, command and projection folding, Agent-scoped override lifecycle, plugin wiring, and watcher cleanup.
- `scripts/test-bundle.mjs` — verifies package entry points, exports, Client module identity, locale, and icon contract.
- `scripts/test-resolve.mjs` — self-check for runtime resolution and a real bash run.
- `scripts/probe.mjs` — bash + Coreutils probe under a controlled PATH.
- `scripts/load-installed.mjs` — smoke-loads the executor module from an installed profile.

## License

Released under the [MIT License](LICENSE).
