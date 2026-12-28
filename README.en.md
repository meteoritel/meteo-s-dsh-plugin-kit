# meteo的插件库

[简体中文](README.md) | [English](README.en.md)

`dsh-meteo-plugin-kit` is one DeepSeek Harness (DSH) bundle with three independently maintained components: native Bash on Windows backed by Microsoft Coreutils, tool schema normalization for PTC, and session-scoped system persona prompts loaded from external Markdown files. The components share one package manifest and one patch; they are not installed separately.

## Architecture

| Component | Responsibility | DSH entry |
| --- | --- | --- |
| Coreutils Bash terminal | Resolves Git Bash, MSYS2, and Microsoft Coreutils; provides a one-shot sandbox executor and a persistent terminal backend; injects Bash into supported presets while keeping official PowerShell available. | `dsh-meteo-plugin-kit/bash/executor`, `dsh-meteo-plugin-kit/bash/terminal` |
| PTC tool fix | Normalizes external JSON Schema definitions so PTC argument types do not degrade to `unknown`. Adds literal text search to `grep` in the `ptc` preset. | `dsh-meteo-plugin-kit/ptc`, `dsh-meteo-plugin-kit/ptc/search` |
| Persona prompts | Provides the persona file catalog, per-session switch, slash command, session projection, system prompt override, and the composer model-menu pane. | The Host entry is `dsh-meteo-plugin-kit/persona`; `dsh-meteo-plugin-kit` is the Client loading anchor, and `dsh-meteo-plugin-kit/client` is the Client artifact. |

```text
dsh-meteo-plugin-kit/
├── package.json                 package identity, public entries, and published content
├── cordis.patch.yml             DSH mount declarations
├── components/
│   ├── bash/                    executor, terminal backend, runtime resolution, and display text
│   ├── ptc/                     schema normalization, search adapter, and display text
│   └── persona/                 Host plugin, state, override controller, Client anchor, Client, and built-in persona
├── tests/                       component behavior and assembly contracts
├── locale/                      plugin library display title and description
└── scripts/                     runtime probes and development helpers
```

`cordis.patch.yml` is the only assembly layer. Bash mounts inside preset isolation scopes and owns the Shell rows and terminal backend. PTC schema normalization and Persona mount at the root. The search adapter mounts only in the `ptc` preset.

Components do not import one another. Bash registers executors and tools through DSH, PTC adjusts definitions through the shared tool registry, and Persona registers prompt sections on Agent scopes. PTC may normalize a `bash` tool definition, but that data flows through the DSH registry rather than a module dependency.

DSH discovers a package's Client artifact only through an active row mounted under the bare package name, so the package root entry `components/persona/anchor.js` is a dedicated Client anchor. It mounts with `group: true` and an empty `config`, stays out of the component list, and carries no business logic. The Persona Host plugin mounts independently at `./persona` on the `meteo-persona` row, separate from the plugin library overview metadata. The package root is not a coordinator for the three components, and internal normalizers and state modules are not public API.

Display metadata is read per module entry. The root `locale/*.json` files supply the plugin library overview title "meteo的插件库" and its description. PTC text lives in `components/ptc/locale/*.json` and is exported through `./ptc/locale/*.json`, giving that row the title "PTC tool fix". Persona text lives in `components/persona/locale/*.json` and is exported through `./persona/locale/*.json`, giving that row the title "Persona prompts". Bash text lives in `components/bash/locale/*.json` and is exported through the executor and terminal locale subpaths for module inventories. The DSH plugin detail page still lists only top-level inserted rows, so Bash remains mounted through nested inserts and preset configuration.

## Bash tool

### How it works

- The root `pwsh-sandbox` executor (`@deepseek-ai/dsh-pwsh-sandbox`) stays enabled for permission presets. Each executable Agent preset creates separate `ctx.shell` isolation groups: official `pwsh-sandbox` + `tool-pwsh`, and this package's Bash executor + `tool-bash`. Each Shell keeps its own sandbox, approval, and tool semantics.
- The bundle rewrites the Shell rows of `standard`, `ptc`, `cordis`, and `minimal`. The first three expose one-shot `bash` and `pwsh`; `minimal` exposes persistent Bash and PowerShell. `chat` mounts no Shell tool and is left untouched.
- The `coreutils-bash` backend registers with the persistent terminal group `optional-persistent-terminals`. When that upstream bundle is unavailable, the insertion is skipped with a warning and other functionality continues.
- Only Bash child processes get the Coreutils and Bash directories prepended to `PATH`, along with `DSH_COREUTILS_BASH=1` and `DSH_COREUTILS_BIN`. Native PowerShell command resolution is unchanged.
- The executor resolves the Bash executable, constructs command arguments, and injects the runtime environment on top of sandbox execution. Existing sandbox modes, approvals, timeout budgets, output limits, cancellation, and process cleanup remain active.

### Configuration

The executor entry is `dsh-meteo-plugin-kit/bash/executor`.

| Field | Default | Meaning |
| --- | --- | --- |
| `cwd` | `process.cwd()` | Command working directory |
| `timeoutMs` | `120000` | Per-command timeout |
| `maxTimeoutMs` | `600000` | Timeout ceiling |
| `maxOutputBytes` | `64000` | Output truncation threshold |
| `maxSpillBytes` | `67108864` | Spill file cap |
| `graceMs` | `3000` | Termination grace period |
| `bashPath` | auto-resolved | Full path to `bash.exe` |
| `coreutilsPath` | auto-resolved | Path to `coreutils.exe`; set explicitly for nonstandard locations |
| `coreutilsBinPath` | auto-resolved | Coreutils command directory containing `ls.exe`, `cat.exe`, `grep.exe`, and `find.exe` |

The terminal backend entry is `dsh-meteo-plugin-kit/bash/terminal`. Besides the same path overrides, it accepts:

| Field | Default | Meaning |
| --- | --- | --- |
| `backendType` | `coreutils-bash` | Backend name registered with `ctx.terminals` |
| `shellDialect` | `bash` | Only `bash` is supported |
| `shellPath` / `shellArgs` | derived from the runtime | Override the shell command and arguments |
| `rows` / `cols` | `40` / `160` | Initial PTY size |
| `scrollbackLines` / `scrollbackMaxBytes` | `10000` / 4 MiB | Scrollback buffer |
| `maxReadBytes` | `262144` | Per-read cap; must not exceed the scrollback byte cap |
| `pollIntervalMs` / `exactProbeAfterMs` | `50` / `150` | Readiness polling |
| `idleSilenceMs` / `handoffGraceMs` | `3000` / `500` | Silence and handoff grace |
| `promptTailGraceMs` | `0` | Prompt-tail tolerance |
| `timeoutMs` | `30000` | Startup readiness timeout |
| `disposeGraceMs` | `3000` | Disposal grace period |

### Runtime requirements

The default resolver checks common Git for Windows, MSYS2, and Microsoft Coreutils locations (`C:\Program Files\Git`, `C:\msys64`, `C:\Program Files\coreutils`, `%LOCALAPPDATA%\Programs\coreutils`, scoop, and `PATH`). A Git or MSYS2 installation elsewhere needs no configuration: the resolver derives the install root from `PATH` entries such as `…\Git\cmd`, `…\Git\bin`, and `…\usr\bin`, then prefers the `bash.exe` found there. The WSL launcher in the system directory is never treated as a Bash interpreter.

Prerequisites:

- Windows.
- Git for Windows or MSYS2, providing `bash.exe`.
- Microsoft Coreutils, installed for example with `winget install Microsoft.Coreutils`.
- `pnpm` on `PATH` when installing through the standard CLI flow.

Microsoft Coreutils supplies native Windows utilities such as `ls`, `cat`, `grep`, and `find`; it is not a Bash interpreter. Both Bash and Coreutils are required, and the executor never silently falls back to PowerShell.

### Preserving PowerShell capabilities

In `standard`, `ptc`, and `cordis`, `bash` and `pwsh` are both one-shot tools. In `minimal`, persistent Bash and PowerShell separately retain their working directory, variables, functions, and imported modules across calls; they do not share process-local state. Use native PowerShell syntax directly in `pwsh`, without a Bash parsing layer:

```powershell
1, 2, 3 | ForEach-Object { [pscustomobject]@{ Value = $_; Double = $_ * 2 } } |
  Where-Object Double -gt 2 | Select-Object Value, Double | ConvertTo-Json -Compress
```

The native DSH boundaries still apply:

- One-shot `pwsh` uses `-NoProfile`; explicitly import modules when needed. Use minimal's persistent `pwsh` or the official PowerShell terminal for cross-call state.
- Read-only ConstrainedLanguage restricts non-core .NET types, `Add-Type`, COM, and reflection. Workspace-write and host policy may also restrict operations. Keeping pwsh does not bypass sandbox policy or grant administrator privileges.
- Bash and PowerShell exchanges carry bytes or text, not live objects; use `ConvertTo-Json` and `ConvertFrom-Json` explicitly for structured interchange.
- Bash-only sessions can still launch an explicit child process: `pwsh.exe -NoLogo -NoProfile -NonInteractive -Command '$items = 1, 2, 3; $items | ForEach-Object { $_ * 2 }'`. Outer single quotes prevent Bash from expanding `$`; use `-File` with Windows paths or UTF-16LE Base64 `-EncodedCommand` for complex scripts. A child does not retain pwsh state and remains subject to its parent's sandbox. Do not switch shells to retry a denied operation.

Use Bash for regular commands and Coreutils, and `pwsh` for native Windows operations or PowerShell object processing. No provider dialect switching is needed.

## PTC tools

### Literal text search with grep

In `run_code` under the `ptc` preset, use `literal` for code fragments and `pattern` for regular expressions. Supply exactly one of them. `path` and `include` work as before.

```js
await tools.grep({ literal: '.copy(', path: 'src', include: '*.java' })
await tools.grep({ pattern: String.raw`\.(copy|clone)\(`, path: 'src', include: '*.java' })
```

`literal` takes a non-empty string without line breaks or NUL and preserves surrounding spaces. Characters such as `.`, `(`, and `|` match themselves: `literal: 'a|b'` searches for the entire text `a|b`. For alternatives, use a regex or separate calls. JavaScript still evaluates the string first, so use a raw template such as `` String.raw`C:\src` `` for backslashes.

`dsh-meteo-plugin-kit/ptc/search` extends only `grep` when `@deepseek-ai/dsh-tool-fs-search` registers its tools. It passes escaped literal text to the original ripgrep executor and forwards `pattern` unchanged, without guessing or retrying invalid regexes. `glob` and search tools in other presets are unchanged.

### Tool schema compatibility

The PTC component mounts as `dsh-meteo-plugin-kit/ptc`. In the root scope it reads currently visible tools through `ctx.tools.getAll()` and rechecks after `tools/change`. It normalizes only `parameters` rejected by `assertSupportedJsonSchema`; schemas already inside the supported subset stay untouched. Failures while listing definitions or normalizing one definition are logged as warnings and skipped without throwing into `tools/change`.

Normalization keeps structure and annotations expressible by the DSH tool system and drops constraints outside that subset:

- Resolve local `$ref`, `$defs`, and `definitions` with cycle protection.
- Merge object `allOf` shapes and map `anyOf`, type arrays, and OpenAPI `nullable` to `oneOf` unions.
- Map tuple `items` and `prefixItems` to a union item type, and add unconstrained properties for `required` names missing from `properties`.
- Preserve `type`, `properties`, `required`, `items`, `enum`, `const`, and the `description`, `title`, `default`, and `examples` annotations.
- Drop `$schema`, `minimum`, `maximum`, `exclusiveMinimum`, `minItems`, `maxItems`, `pattern`, `format`, `multipleOf`, `uniqueItems`, and other unsupported constraints.

Normalization applies to the shared registry read by PTC and native presets; it is not enabled only while the active preset is `ptc`. The component processes definitions returned by parameterless `ctx.tools.getAll()` in the root scope and their `origin` chains, covering root tools such as MCP tools. Under DSH's root registry contract, parameterless `getAll()` returns only the entries of the root selected by the unscoped context, and a PTC root returns only the program entry `run_code`. Definitions bound inside preset- or Agent-specific roots are outside its coverage.

For MCP tools, `@deepseek-ai/dsh-mcp-client` already filters `outputSchema` through the same subset before the definition reaches any plugin. Unsupported output schemas become `{}`, which the plugin cannot recover. Consequently `structuredContent` remains `JsonValue` in the PTC output type for those tools; restoring it requires DSH upstream to retain the original output schema.

## System persona prompts

### Usage

- Open the model selection menu in the root session's composer and choose **Persona prompt** to toggle or select a persona. New sessions start enabled and automatically use the effective `default` document, bundled at `components/persona/personas/default.md`. Session events retain explicit selections, so turning the switch off and back on restores the previous choice.
- Local subagents in the same tree share the root session's switch and persona ID. This includes spawned, forked, and nested subagents. Newly created or resumed subagents use the root's current selection, regardless of their own history. Ordinary session forks remain independent. External execution backends do not participate.
- Each agent's own preset determines whether it can use the override. Changes take effect when that agent next assembles its prompt, without interrupting generation. An already assembled step and its retries keep the previous text. Turning the switch off restores each preset's original `persona.prefix`.
- The first row of the pane is **Edit persona document**. It opens a centered modal Markdown editor in the root overlay instead of inside the temporary model-menu pane. Clicking outside the menu can close the menu without closing the editor or losing the draft. A fixed **Document being edited** selector below the header lets you switch between any bundled, imported, or user document in the current library to view, modify, or delete it, and remains visible while the body scrolls. Switching changes only the file being edited, not the session's effective persona. The editor has only document name, display title, description, and body fields, without previews or template syntax. The body is edited in a spacious scrollable form while Save and Delete stay fixed at the bottom. The editor does not autosave or preserve drafts across a page reload.
- The document name is entered when creating a document and then remains a fixed ID and filename; the body is saved verbatim and `{{...}}` is not interpolated. Editing the global persona library does not depend on whether the current session's preset supports switching. Clicking the backdrop does not close the dialog. Closing, starting a new document, switching documents, or reloading with unsaved edits first asks for discard confirmation, and cancelling keeps the form and selector on the current document; Escape follows the same rule. Failed saves and revision conflicts keep the draft, which is cleared only after a successful save or an explicit discard.
- **Save** writes to the canonical user library and immediately refreshes the preset list without waiting for a session event or page reload. **New** starts from an empty document and does not select it for the current session. Saving a bundled or imported document creates a user override with the same ID while leaving the read-only file unchanged. Delete is available only for user documents and uses an inline two-step confirmation. Deleting a user override reveals the bundled or imported version again; deleting a user-only document follows the existing missing-selection fallback. When an external edit causes a save or delete conflict, the editor keeps its content and offers a reload.
- The library is read again when the pane mounts, after saving or deleting, and when the window regains focus. Valid presets placed directly in the user directory therefore appear in the list without restarting the plugin.
- `standard`, `ptc`, and `cordis` support overrides. `minimal` (`complete: true` standalone prompt) and `chat` do not. On a supported subagent, the menu shows **Follows root** and keeps the document editor available without offering an independent switch or persona list.
- Run slash commands in the root session: `/coreutils-persona on [id]`, `/coreutils-persona off`, and `/coreutils-persona select <id>`.
- While enabled, an explicitly selected file that disappears falls back to the currently effective `default` document and keeps the original ID. Restoring the file resumes the explicit selection. If no `default` document is available, the override is released and the preset's original persona applies; no replacement text is invented.

### Configuration and file format

The root component row is `meteo-persona`, with its configuration and implementation in `components/persona/`. The writable user persona library is fixed under the DSH home at `data/dsh-meteo-plugin-kit/personas/`, which defaults to `~/.dsh/data/dsh-meteo-plugin-kit/personas/` and follows the configured `DSH_HOME`. Plugin activation creates the directory. Each preset is one `<id>.md` file; there is no extra index or database.

The optional `personaDir` setting still imports an external directory of persona documents and supports `~/`. Imported and bundled directories are read-only sources. Saving through the plugin writes only to the canonical user library and never changes imported or bundled files. For the same ID, precedence is bundled, then imported, then user. Removing a user override therefore reveals a matching imported or bundled document again.

User library files must declare the format version and an explicit ID that matches the filename:

```markdown
---
schema_version: 1
id: example
name: "Example persona"
description: "Optional single-line description"
---
You are an assistant using a persona prompt mounted from an external file.
This Markdown body is injected verbatim while the session persona switch is on; {{...}} variables are not interpolated.
```

Frontmatter accepts flat `key: value` fields only. `id` must match `[a-z0-9-]+`, `name` must be non-empty, and name and description are single-line text. The body must be non-empty after trimming. User library files accept only `schema_version: 1` and known fields, and the ID must match the `<id>.md` filename. Files with an unsupported version, invalid structure, or a mismatched filename are skipped with a warning naming the path and are never rewritten automatically. Bundled and imported authoring files may omit `schema_version` and `id`, with the filename stem used as the fallback ID, but existing user library files also require the explicit version. Directories are watched with `fs.watch` and reload into an atomic in-memory snapshot after a debounce; one invalid file does not affect the others.

### Document operations

The Host operation boundary provides `listPersonas()`, `readDocument(id)`, `saveDocument(draft, expectedRevision)`, and `deleteDocument(id, expectedRevision)` without depending on a view component.

- `listPersonas()` reloads the catalog snapshot synchronously and returns the ID-sorted `{ id, name, description, origin }` list. It excludes document bodies, changes no session state, and does not depend on session projection events.
- `readDocument(id)` returns the currently effective `{ id, name, description, body, origin, revision }`. `origin` is `bundled`, `imported`, or `user`. Only user library documents have a content revision; bundled and imported documents return `revision: null`.
- `saveDocument(draft, expectedRevision)` writes only to the user library. `expectedRevision: null` creates a document and returns a conflict if the target `<id>.md` already exists, even when that file is currently invalid. Creating with a new ID copies bundled or imported content; creating with an ID that exists only in a read-only source produces a user override.
- Updating requires the current content revision of the user file. If an external editor already changed the file, the file disappeared, or the target is not a valid user document, the operation returns a conflict instead of overwriting user content. Saving validates the complete draft, writes a temporary file in the same directory, atomically replaces the target, and refreshes the catalog before resolving with the new revision. A failure leaves the catalog unchanged. Saving never changes a session switch or selection.
- `deleteDocument(id, expectedRevision)` deletes only a user library file and requires its current content revision. Deletion shares the serialized write queue with saving. A missing target, changed content, or invalid user document returns a conflict; a confirmed deletion refreshes the catalog immediately. Bundled and imported files are never deleted, and session selection is unchanged.
- Errors identify invalid drafts, missing documents, and conflicts. Persona bodies never enter slash commands or session events.

### Local editing interface

The pane calls these operations through the exact path `POST /meteo-persona/api/document` with a JSON body, action `list`, `read`, `save`, or `delete`, and a 1 MiB request-body limit. `list` needs no extra fields; `read` carries an ID; `save` carries a draft and expected revision; `delete` carries an ID and the user-file revision. Success returns `{ ok: true, result }`; failure returns `{ ok: false, error: { code, message } }` with status codes distinguishing invalid requests, missing documents, and revision conflicts.

The route is registered only in Host compositions with `webServer` and is disposed with the plugin. Compositions without a web server still provide session persona selection and injection. The route explicitly requires authenticated access, while DSH WebServer/Connection owns authentication and same-origin, cross-site source checks. The Client resolves a relative URL from the page base for reverse-proxy prefixes and desktop same-origin forwarding. There is no separate token, CORS allowance, or generic file-path parameter.

### Data flow and state

- The Host plugin requires DSH's `sessionProjections`, `commands`, `systemPrompt`, and `agents` services. Two services are optional: `subagents` resolves local tree ownership and `webServer` provides the local editing route. Ordinary sessions work without the subagent service.
- The patch overrides no preset `persona` row and inserts no persona sub-row into presets. The component registers a `deployment:persona-prefix` section on `agent.ctx` (Agent scope, nearer than preset scope) only while the switch is on, the preset is supported, and library resolution yields a document. Disabling, having no resolved document, or selecting an unsupported preset releases that registration so the preset's own `persona.prefix` applies, without hardcoded fallback text or `complete`. Runtime injection and document operations share the same catalog resolution rule, while the Client derives the effective and missing IDs from the freshly fetched list with the same precedence.
- Switch actions execute `/coreutils-persona` through the built-in remote command entry, writing standard `command/run` and `command/done` session events. No custom event types are added.
- The `coreutilsPersona` session projection uses a pure reducer for `{ preset, enabled, selectedPersonaId, pending }`. It starts enabled with `selectedPersonaId: null`, meaning it follows the library's default choice. It applies arguments only when the paired command succeeds and folds `agent-preset/selected` to track the current preset. `stateVersion` is `4`; restart, resume, and fork rebuild state from the session log. Old projection checkpoints are discarded and replayed, with no session-file migration. Zod schemas validate state and the wire view.
- The projection publishes only pure session state `{ preset, supported, enabled, selectedPersonaId }` through `wire.view` and does not read catalog snapshots. Global persona lists and document bodies never enter session events or projections. The Client reads `useProjection('coreutilsPersona')` for session state and fetches the persona list through the local interface to derive `effectivePersonaId` and `missingPersonaId`, so saves, deletions, and external writes to the user directory appear without waiting for a session event. A failed list request keeps the previous list, an initial load failure shows a retry action, and command failures report through the menu host's `reportFailure`.
- The Host binds ordinary agents to themselves on `agent/created`. On local `subagent/start` publication it binds the child instance to the root returned by `subagents.rootOf`. Hot loading also binds already published instances. Binding never copies commands or rewrites the child session's projection or log.
- When `sessionProjections.onChanged` reports a root persona change, the Host reconciles overrides across that tree. A child preset change affects only that child; a catalog change updates all bound agents. Turning off the persona releases overrides but keeps bindings. `agent/disposed` removes bindings, and unloading the plugin releases all overrides, subscriptions, and directory watchers.

## Installation

This is a standard third-party DSH bundle whose `package.json` declares `dsh.bundle.patch`. All of the following use the same standard installation flow:

- **Desktop app / Web UI**: sidebar **Plugins** → install, entering an install spec.
- **Agent tool**: call `plugin_manager` with `install_bundle`.
- **CLI**: `dsh plugin add <spec>`, or `dsh plugin --profile <name> add <spec>` for a specific profile.

| Form | Example |
| --- | --- |
| Local directory (absolute path) | `D:\github\dsh-meteo-plugin-kit` |
| GitHub repository | `github:fqscfqj/dsh-meteo-plugin-kit` |
| Git URL | `git+https://github.com/fqscfqj/dsh-meteo-plugin-kit.git` |

Installation enables the bundle for every session in the profile. `plugin_manager` tool operations require `danger-full-access` or per-call approval. If the profile still enables a previously named bundle, remove it before installing this package and reload; do not run both, or Shell rows, the PTC component, and the persona pane will be mounted twice.

A local-directory install uses pnpm `link:`; peer-dependency warnings are expected because DSH supplies those peers. GitHub and Git URL installs are copied installations. Installation is profile-level configuration and takes effect after a reload or restart.

Verify Bash from any session:

```bash
echo "$DSH_COREUTILS_BASH"; command -v ls; ls --version
```

Expect `DSH_COREUTILS_BASH=1`, an `ls` resolved inside the Coreutils directory, and a version line beginning with `ls (uutils coreutils)`.

## Names and stable protocols

The package name, public subpaths, owned patch row IDs, and Client module ID keep using `dsh-meteo-plugin-kit` or `meteo-*`; interface titles and descriptions come from `locale/*.json` in the package root and component directories. Version `2.0.1` uses the new module entries and keeps no aliases for the old package name or old subpaths.

The following names describe runtime behavior or protocols already recorded in session logs and do not change with the plugin name:

- `coreutils-bash` is the Bash terminal backend type; `DSH_COREUTILS_BASH` and `DSH_COREUTILS_BIN` identify the Bash child-process environment.
- `/coreutils-persona`, `coreutilsPersona`, `deployment:persona-prefix`, and the corresponding pane key and locale namespace preserve existing session command records, state reconstruction, and the Client projection contract.

## Troubleshooting

When resolution fails, the executor reports the checked `bash.exe` candidates, Coreutils command directories, and installation guidance. Then:

1. Confirm `bash.exe` runs directly from Git Bash or MSYS2.
2. Confirm the Coreutils command directory contains `ls.exe`, `cat.exe`, `grep.exe`, and `find.exe`.
3. Set `bashPath`, `coreutilsPath`, or `coreutilsBinPath` explicitly on the Bash executor or terminal row.

Self-checks (Node.js required):

```bash
npm test                         # component behavior, assembly contracts, and patch validation
npm run test:runtime             # runtime resolution and real Bash / Coreutils execution
npm run test:pwsh                # native PowerShell availability smoke test
node scripts/probe.mjs           # probe Bash and Coreutils under a controlled PATH
```

## Windows notes

Bash commands use Bash syntax and Git Bash/MSYS2 path conventions. Microsoft Coreutils follows Windows ACL and process semantics; do not assume POSIX signals, `/dev/null`, Unix permissions, or every GNU utility behave exactly as on Linux.

## Compatibility

`package.json` declares `engines.dsh: ^0.4.0-alpha.1`. The host supplies the `@deepseek-ai/dsh-*` peers, including `@deepseek-ai/dsh-tool-fs-search`, with a declared range of `^0.4.0-alpha.1`. `@deepseek-ai/cordis` is `~4.2.2-alpha.3` and `@deepseek-ai/schemastery` is `^3.20.2-alpha.3`. `zod` is a runtime dependency of Persona. DSH releases outside the declared ranges are rejected with `incompatible-version` at install or startup.

Preset overrides replace the complete preset `config`, changing the Shell rows and the `tool-fs-search` row in `ptc`. Preset `order` tracks the shipped roster (standard 1, chat 2, ptc 3, minimal 4, cordis 5), and `chat` remains untouched. Update [cordis.patch.yml](cordis.patch.yml) when DSH changes its preset structure.

## Development

Implementations live in `components/bash`, `components/ptc`, and `components/persona`. Tests follow the same ownership, and assembly tests check public entries, patch mounts, the Client identity, and cross-component import boundaries.

- `tests/bash/unit.test.mjs`, `tests/bash/runtime-smoke.mjs`, `tests/bash/pwsh-smoke.mjs` — Bash runtime resolution, argument behavior, real execution, and native PowerShell availability.
- `tests/ptc/schema.test.mjs`, `tests/ptc/grep.test.mjs` — external JSON Schema normalization, literal escaping, mutually exclusive arguments, and regex compatibility.
- `tests/ptc/runtime-smoke.mjs` — run `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/ptc/runtime-smoke.mjs` in DSH Desktop Bash to test `run_code` with real ripgrep in isolation, without changing the profile.
- `tests/persona/persona.test.mjs` — persona parsing, directory override and hot reload, command and projection folding, Agent-scoped override lifecycle, plugin wiring, and watcher cleanup.
- `tests/assembly/bundle.test.mjs`, `tests/assembly/patch.test.mjs` — package manifest, public entries, component import boundaries, Client contract, display resources, and patch structure.
- `scripts/probe.mjs` — probes Bash and Coreutils under a controlled PATH.
- `scripts/load-installed.mjs` — loads the Bash executor entry from an installed profile using `DSH_PROFILE_DIR`.

## License

Released under the [MIT License](LICENSE).
