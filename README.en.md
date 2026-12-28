# meteo的插件库

[简体中文](README.md) | [English](README.en.md)

`dsh-meteo-plugin-kit` is a DeepSeek Harness (DSH) bundle for Coreutils Bash on Windows, PTC tool fixes, session persona prompts, and [Markdown plan review](#plan-review). The components share one manifest and patch. Enhanced plan review is enabled by default in the `standard`, `cordis`, and `ptc` presets.

## Architecture

| Component | Responsibility | DSH entry |
| --- | --- | --- |
| Coreutils Bash terminal | Resolves Git Bash, MSYS2, and Microsoft Coreutils; provides a one-shot sandbox executor and a persistent terminal backend; injects Bash into supported presets while keeping official PowerShell available. | `dsh-meteo-plugin-kit/bash/executor`, `dsh-meteo-plugin-kit/bash/terminal` |
| PTC tool fix | Normalizes external JSON Schema definitions so PTC argument types do not degrade to `unknown`. Adds literal text search to `grep` in the `ptc` preset. | `dsh-meteo-plugin-kit/ptc`, `dsh-meteo-plugin-kit/ptc/search` |
| Persona prompts | Manages persona files, session settings, commands, system prompt overrides, and the model-menu pane. | `dsh-meteo-plugin-kit/persona` |
| Plan review | Lets you read and annotate a live plan in the root session and check feedback delivery and decisions by revision. | `dsh-meteo-plugin-kit/plan` |

```text
dsh-meteo-plugin-kit/
├── package.json                 package identity, public entries, and published content
├── cordis.patch.yml             DSH mount declarations
├── client/entry.js              shared Client factory for Persona and Plan
├── dist/client.js               built Web entry
├── components/
│   ├── bash/                    executor, terminal backend, runtime resolution, and display text
│   ├── ptc/                     schema normalization, search adapter, and display text
│   ├── persona/                 Host, Client anchor, persona pane, and built-in persona
│   └── plan/                    review protocol, Host, session projection, reader, and local drafts
├── tests/                       component behavior and assembly contracts
├── locale/                      plugin library display title and description
└── scripts/                     runtime probes and development helpers
```

`cordis.patch.yml` is the only assembly layer. Bash mounts in preset-local Shell isolation groups. Plan mounts immediately after the native controller in each isolated `planning` group. PTC schema normalization and Persona mount at the root. The search adapter mounts only in the `ptc` preset.

Components do not import one another. Bash registers executors and tools through DSH, PTC adjusts definitions through the shared tool registry, and Persona registers prompt sections on Agent scopes. PTC may normalize a `bash` tool definition, but that data flows through the DSH registry rather than a module dependency.

DSH discovers the Client artifact through the active bare-package row. The root entry `components/persona/anchor.js` mounts with `group: true` and an empty `config` and carries no business logic. `dsh-meteo-plugin-kit/client` resolves to `dist/client.js`. Its single factory registers Persona and Plan using the host's React. The Persona Host plugin mounts separately on the `meteo-persona` row.

Root `locale/*.json` files provide the bundle title and description. Module `locale` subpaths export bilingual metadata; `./plan/locale/*.json` also contains review UI text. The plugin detail page lists only top-level inserted rows, not the preset-local review switch.

<a id="plan-review"></a>
## Markdown plan review

### Switch or revert per preset

`meteo-plan` mounts with `mode: enhanced` by default in `preset-standard`, `preset-cordis`, and `preset-ptc`. To turn off enhanced review for one preset, find the `planning` group under `config.plugins` in [cordis.patch.yml](cordis.patch.yml). In its `config` list, locate `meteo-plan` immediately after the native `plan-mode` row and **change only that preset's `config.mode` from `enhanced` to `native`**. This is the nested row when enabled, not a standalone patch:

```yaml
- id: meteo-plan
  name: dsh-meteo-plugin-kit/plan
  config:
    mode: enhanced
    toolPolicy: prompt
    approveWithComments: true
```

- This is a Host preset setting, not a browser toggle. A preset override replaces the entire `config`. Preserve the other plugins, native controller, isolation group, and YAML anchors. Neither `minimal` nor `chat` mounts this component.
- Finish or explicitly cancel pending reviews before switching. Apply the complete updated bundle configuration in DSH, then **start a new session** with the target preset. Existing sessions can retain the previous revision. To revert, set `native` and verify the original single question in a new session. Reverting preserves history and local drafts and does not retract sent feedback.
- `toolPolicy: prompt` keeps the native prompt guidance; it does not enforce a read-only sandbox. `restricted` prevents component activation. `approveWithComments` controls whether approval may include execution notes and is enabled by default.

### Review and give feedback

1. Start planning with `/plan <task>` or `/计划`. Commands, attachments, the plan indicator, and permission prompts remain native. The enhanced card handles only a matching live request in a root session where you can answer. `/plan off` exits manually or cancels a pending change; it never approves a plan.
2. **Preview** renders GitHub Flavored Markdown headings, lists, task lists, tables, blockquotes, code blocks, strikethrough, links, and images, and rejects unsafe link protocols. **Source** keeps line numbers and monospace layout. Select text, or switch to **Source** and choose lines, check the excerpt, then add a comment. Comments appear as floating bubbles over the plan without taking space below paragraphs. Click a highlighted range to open its bubble and edit, delete, or jump to the source; press Escape or the close button to dismiss it. Confirm before copying comments from an older draft; select a new range manually if the match is ambiguous. **Quote in input** only inserts text into the regular draft. It does not send anything or submit feedback.
3. For a small change, add comments or an overall note and choose **Approve and execute with note**. The plan is already approved; the note enters the next model context so it incorporates those execution adjustments directly while implementing the plan, without creating or editing a separate plan file or requesting another plan approval. Fill in or delete empty comments. Each batch allows up to 32 comments, 2,000 UTF-16 units per comment or instruction, and 48 KiB of UTF-8 for the feedback field including anchors. Shorten oversized feedback; it is never truncated.
4. When the plan itself needs review, choose **Send feedback and rewrite** or **Send back for rewrite**; the model must submit a new plan for approval. With no feedback, choose **Approve and execute**. **Cancel review** never approves. Collapsing the plan does not cancel. Only the native controller commits the exit; neither a disappearing card nor an answer acknowledgement proves that plan mode ended.
5. While a plan review is open, a bubble above the review card shows the live comment count, and the card's status line shows whether feedback was queued or admitted and the current session mode. Submitting or cancelling removes both the card and the bubble; no review history area remains. A revision in `ptc` raises `PLAN_REVISION_REQUESTED`. If the outer program does not catch it, the program fails; confirm the outcome from the model output rather than resending.

Feedback enters the next step through `agent.inject()` with the source `{ kind: 'meteo-plan', form: 'notice', summary }`. The transcript renders it as an expandable native context notice whose collapsed line summarizes the decision and item count instead of showing a plain user message. The model receives a JSON-only payload (`v: 2`, `type: 'plan-review-feedback'`) containing the decision, the `directive`, request and revision identifiers, comments, and the overall instruction. Comments carry only their body, excerpt, and range; surrounding context and authority fields are not sent. In `enhanced` mode, the component also registers a `meteo-plan:policy` `systemPrompt` section once a root session enters plan mode to explain the GFM review card and `v: 2` feedback semantics.

### Drafts and privacy

Unsent comments, excerpts, and instructions stay local. When ownership is known, IndexedDB partitions drafts by page origin, owner, working directory, and session, then identifies versions by call and content digest. Recovery requires the same browser profile and partition. Drafts do not sync across devices or session forks. Clearing site data removes them. With unknown ownership, edits last only for the current delivery on this page. If storage fails, new edits stay on this page only. Both cases pause approval but still allow revision or cancellation.

Sent feedback and excerpts are visible to session readers and enter model context on admission. Submission freezes a batch. Only unchanged edits from that batch are cleared when the revision, request, batch, digest, queued message, admission, and approval or revision result match and any outer PTC program succeeds. Reconnection never resends feedback. If another client answers first, edits conflict, or confirmation is missing, unconfirmed local drafts stay on this machine but are not shown in the interface.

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

**Before installing from source**, use Node.js 24 and npm in the repository root:

```bash
npm ci --ignore-scripts --legacy-peer-deps
npm run build
```

Check that `dist/client.js` exists. Git ignores the file, and a Git install may not run the build. Prefer a built local directory or a distribution that includes the artifact. Rebuild after changing Client code or UI strings. A packaged distribution needs no build at install time.

The bundle declares `dsh.bundle.patch` in `package.json`. Choose an installation entry point:

- **Desktop app / Web UI**: sidebar **Plugins** → install, entering an install spec.
- **Agent tool**: call `plugin_manager` with `install_bundle`.
- **CLI**: `dsh plugin add <spec>`, or `dsh plugin --profile <name> add <spec>` for a specific profile.

| Form | Example |
| --- | --- |
| Local directory (absolute path) | `D:\github\dsh-meteo-plugin-kit` |
| GitHub repository | `github:fqscfqj/dsh-meteo-plugin-kit` |
| Git URL | `git+https://github.com/fqscfqj/dsh-meteo-plugin-kit.git` |

Installation affects the entire profile. Enhanced review is on by default. `plugin_manager` operations require `danger-full-access` or per-call approval. Do not enable this bundle alongside an older copy under a different name; it would register components twice.

A local directory uses pnpm `link:`. GitHub and Git URL installs are copies. DSH supplies the host peers. Check the plugin manager's application result and warnings and follow its instructions. Adding an already installed spec again does not apply updates. Changes to a linked patch require DSH to recompose the configuration. Check `/plan` and the persona menu in a new session with the target preset.

Verify Bash in a session that offers it:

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
npm pack --dry-run               # check the Client artifact, Host modules, patch, and locales
npm run test:runtime             # runtime resolution and real Bash / Coreutils execution
npm run test:pwsh                # native PowerShell availability smoke test
node scripts/probe.mjs           # probe Bash and Coreutils under a controlled PATH
```

## Windows notes

Bash commands use Bash syntax and Git Bash/MSYS2 path conventions. Microsoft Coreutils follows Windows ACL and process semantics; do not assume POSIX signals, `/dev/null`, Unix permissions, or every GNU utility behave exactly as on Linux.

## Compatibility

`package.json` declares `engines.dsh: ^0.4.0-rc.1`, Cordis `~4.3.0`, and `^0.4.0-rc.1` for the Plan, LLM, and UserQuestions host peers. Enhanced review targets the Web Client in DSH Desktop `0.4.0-rc.1`. It reads that controller's internal `exitTool` registry to verify tool identity and keeps native review if identity cannot be established. The declared ranges do not imply testing on every version.

Preset overrides replace the complete preset `config`, changing Shell rows, plan review, and the `tool-fs-search` row in `ptc`. Preset `order` tracks the shipped roster (standard 1, chat 2, ptc 3, minimal 4, cordis 5), and `chat` remains untouched. Update [cordis.patch.yml](cordis.patch.yml) when DSH changes its preset structure.

## Development

Implementations and tests are grouped by component. Run `npm test` and `npm pack --dry-run` sequentially because both rebuild the same Client artifact. The patch test checks the shipping defaults: leave each preset on `native` when running it.

- `tests/bash/unit.test.mjs`, `tests/bash/runtime-smoke.mjs`, `tests/bash/pwsh-smoke.mjs` — Bash runtime resolution, argument behavior, real execution, and native PowerShell availability.
- `tests/ptc/schema.test.mjs`, `tests/ptc/grep.test.mjs` — external JSON Schema normalization, literal escaping, mutually exclusive arguments, and regex compatibility.
- `tests/ptc/runtime-smoke.mjs` — run `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/ptc/runtime-smoke.mjs` in DSH Desktop Bash to test `run_code` with real ripgrep in isolation, without changing the profile.
- `tests/persona/persona.test.mjs` — persona parsing, directory override and hot reload, command and projection folding, Agent-scoped override lifecycle, plugin wiring, and watcher cleanup.
- `tests/plan/*.test.mjs` — two-question protocol, Markdown source mapping, GFM render structure, stale deliveries, draft isolation, and receipt projection.
- `tests/plan/runtime-smoke.mjs` — run `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/plan/runtime-smoke.mjs` in DSH Desktop Bash. Isolated Cordis contexts exercise `standard`, `cordis`, and `ptc` with the host controller and tool pipeline but stand-ins for agents, sessions, and answer providers. Verify the actual Gateway, multi-client access, UI, and preset switching separately after installation.
- `tests/assembly/bundle.test.mjs`, `tests/assembly/patch.test.mjs` — package manifest, public entries, component import boundaries, Client contract, display resources, and patch structure.
- `scripts/probe.mjs` — probes Bash and Coreutils under a controlled PATH.
- `scripts/load-installed.mjs` — loads the Bash executor entry from an installed profile using `DSH_PROFILE_DIR`.

## License

Released under the [MIT License](LICENSE).
