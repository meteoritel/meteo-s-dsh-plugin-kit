# meteo的插件库

[简体中文](README.md) | [English](README.en.md)

`dsh-meteo-plugin-kit` is a DeepSeek Harness (DSH) bundle for Coreutils Bash on Windows, session-aware tool schemas, PTC fixes, session persona prompts, and [Markdown plan file review](#plan-review). The components share one manifest and patch. Enhanced plan review is enabled by default in the `standard`, `cordis`, and `ptc` presets.

## Architecture

| Component | Responsibility | DSH entry |
| --- | --- | --- |
| Coreutils Bash terminal | Resolves Git Bash, MSYS2, and Microsoft Coreutils; provides a one-shot sandbox executor and a persistent terminal backend; injects Bash into supported presets while keeping official PowerShell available. | `dsh-meteo-plugin-kit/bash/executor`, `dsh-meteo-plugin-kit/bash/terminal` |
| Tool schemas and PTC fixes | Adapts native tool and PTC `run_code` declarations to session permissions, normalizes external JSON Schema definitions, and adds literal text search to PTC `grep`. | `dsh-meteo-plugin-kit/native/registry`, `dsh-meteo-plugin-kit/ptc`, `dsh-meteo-plugin-kit/ptc/registry`, `dsh-meteo-plugin-kit/ptc/search` |
| Persona prompts | Manages persona files, session settings, commands, system prompt overrides, and the model-menu pane. | `dsh-meteo-plugin-kit/persona` |
| Plan file review | Saves a session plan as an editable Markdown file on the Host, with a transcript plan card, a right-side review tab, comments, and execution of a fixed approved snapshot. | `dsh-meteo-plugin-kit/plan`, `dsh-meteo-plugin-kit/plan/api` |

```text
dsh-meteo-plugin-kit/
├── package.json                 package identity, public entries, and published content
├── cordis.patch.yml             DSH mount declarations
├── client/entry.js              shared Client factory for Persona and Plan
├── dist/client.js               built Web entry
├── components/
│   ├── bash/                    executor, terminal backend, runtime resolution, and display text
│   ├── ptc/                     native and PTC registries, session permissions, schema normalization and search
│   ├── persona/                 Host, Client anchor, persona pane, and built-in persona
│   └── plan/                    plan storage, session projection, action endpoint, review UI, and client state
├── tests/                       component behavior and assembly contracts
├── locale/                      plugin library display title and description
└── scripts/                     runtime probes and development helpers
```

`cordis.patch.yml` is the only assembly layer. Bash mounts in preset-local Shell isolation groups. Plan mounts after the native controller in each isolated `planning` group, while `meteo-plan-api` provides the authenticated action endpoint at the root. Tool schema normalization and Persona mount at the root. `standard` and `cordis` each mount a native tool registry. Only `ptc` mounts the `run_code` and search adapters.

Components do not import one another. Bash registers executors and tools through DSH, PTC adjusts definitions through the shared tool registry, Persona registers prompt sections on Agent scopes, and Plan works through session projections, the tool registry, the plan-mode controller, and an authenticated Web route. PTC may normalize a `bash` tool definition, but that data flows through the DSH registry rather than a module dependency.

DSH discovers the Client artifact through the active bare-package row. The root entry `components/persona/anchor.js` mounts with `group: true` and an empty `config` and carries no business logic. `dsh-meteo-plugin-kit/client` resolves to `dist/client.js`. Its single factory registers Persona and Plan using the host's React. The Persona Host plugin mounts separately on the `meteo-persona` row.

Root `locale/*.json` files provide the bundle title and description. Module `locale` subpaths export bilingual metadata; `./plan/locale/*.json` also contains review UI text. The plugin detail page lists only top-level inserted rows, not the preset-local review switch.

<a id="plan-review"></a>
## Markdown plan file review

### Switch or revert per preset

`meteo-plan` mounts with `mode: enhanced` by default in `preset-standard`, `preset-cordis`, and `preset-ptc`. To turn off enhanced review for one preset, find the `planning` group under `config.plugins` in [cordis.patch.yml](cordis.patch.yml), then change that preset's `config.mode` from `enhanced` to `native`. The enabled row has this shape and is not a standalone patch:

```yaml
- id: meteo-plan
  name: dsh-meteo-plugin-kit/plan
  config:
    mode: enhanced
```

- This is a Host preset setting, not a browser toggle. A preset override replaces the entire `config`. Preserve the other plugins, native controller, isolation group, and YAML anchors. Neither `minimal` nor `chat` mounts this component.
- `mode: enhanced` keeps the native `plan-mode` controller for plan-mode events, commands, and idle exit, while the enhanced implementation overrides the `plan:policy` and `plan:status` prompts, hides `exit_plan_mode`, and provides file tools, the `meteoPlanFile` session projection, the authenticated action endpoint, and the client card and sidebar tab. `mode: native` registers none of those enhanced capabilities and keeps the native `exit_plan_mode` single-question blocking review and native plan card. To revert, set `native`, apply the complete bundle configuration in DSH, and start a new session with the target preset to verify native review. Existing sessions keep their logs and sent feedback; native mode does not read enhanced plan files.
- `enhanced` hides the native exit tool through an Agent-scoped tool restriction and instructs the model to edit only through `plan_file_write` and `plan_file_edit`. General workspace file tools remain governed by DSH sandbox and permission rules; enhanced planning is not a global enforced read-only mode.

### Plan files, editing, and submission

1. Start planning with `/plan <task>` or `/计划`. The model uses `plan_file_write` (initially `expectedRevision: null`; later replacements require the current revision), `plan_file_edit` (unique, non-overlapping atomic replacements against one baseline), `plan_file_read`, and `plan_file_submit` on one Markdown file stored by the Host. Tools never accept paths or filenames; the Host maps the current session and `planId` to a file.
2. Plan files live under `<DSH_HOME>/data/dsh-meteo-plugin-kit/plans/<sessionId>/<planId>/`, defaulting to `~/.dsh/data/dsh-meteo-plugin-kit/plans/` and following `DSH_HOME`. `plan.md` is the editable body; `plan.meta.json` is a rebuildable title/revision cache; `plan.comments.json` stores comments and overall instructions; `pins/<revision>.md` stores the immutable approved snapshot. The body is normalized to LF, `revision` is the SHA-256 of the normalized content, and the body limit is 256 KiB. Writes stage a temporary file in the same directory, recheck the base revision before commit, and then atomically replace the target.
3. Submission requires a non-empty `#` heading and a matching current disk revision. `plan_file_submit` only seals the current version and ends the turn; it does not approve the plan. After the Agent becomes idle, the native plan-mode controller exits plan mode and the card enters pending approval. A nested PTC submission takes effect only when the outer `run_code` program succeeds; later tool calls in the same program after submission are blocked, and failed or uncaught submissions never produce a pending approval.
4. Missing or unreadable files, invalid UTF-8, oversized content, stale base revisions, and corrupt comment files or approval pins return explicit errors. The Host serializes plan operations per session with an in-process lock. External editors do not participate in that lock: the Host re-reads the revision before commit and disk before actions, so changes already made are detected, but an external process cannot be prevented from writing between the final recheck and rename.

### Review, comments, and decisions

1. While approval is pending, a card at the end of the submitting turn shows the plan title, Plan · Markdown, and Open. Open enters the right-side review tab, reusing the same tab if already open. After approval, the card stays in that turn and scrolls with the conversation. It opens the approved snapshot read-only, even after a new plan starts in the same session. Request revision removes the pending card until the revised plan is submitted in a later turn. The pending card and tab share one client store. The tab offers a GFM preview (including GitHub Alerts) and a source view. Its top toolbar keeps only the view switch, review history, copy path, and refresh, and the fixed bottom bar places Request revision and Execute on the left. Previews reject unsafe link protocols; select any text, including multiple paragraphs, with the mouse and submit a comment from the floating composer. Clicking a bubble or highlighted text focuses its comment input.
2. Select text and submit a comment from the floating composer; the Host saves comments to `plan.comments.json` by sidecar version. A batch allows up to 32 comments, 2,000 UTF-16 units per comment or overall instruction, and 48 KiB of UTF-8 including anchors. Blank comments, duplicate comment IDs, and unknown orphan records are rejected. When an external edit changes the text, the Host relocates comments by unique quote or exact context; changed or ambiguous quotes become orphans that keep their original quote and body. Orphans must be rebound to a current selection or deleted before explicit approval or revision. Implicit approval still includes orphaned comments and marks their status.
3. Unsaved comments, instructions, and excerpts exist only in current-page memory; they are lost when all review components unmount or the page reloads. Saves are serialized with a debounce for text and immediately for comment add/remove, and execution or revision is blocked while edits are unsaved. A 409 save conflict keeps the local draft; when the disk revision changed, the draft comments are relocated onto the newer text for comparison and require explicit overwrite or discard. Overwrite saves with the latest sidecar version under CAS. Failed or uncertain deliveries keep the draft and never count as Host-saved feedback.
4. While pending and idle, the owner can choose Execute or Request revision. Decision attempts in the same page reuse a stable `requestId` on retry, and duplicate requests return the same result. No action runs while the Agent is running, when the plan or sidecar version changed, while a draft exists, or when the file is unreadable. Plain user text during pending approval triggers implicit approval: in `agent/pre-step` the Host reads and pins the latest disk body and Host-saved feedback, then inserts a structured approval notice before the original user message for the next step. The original user text, attachments, and later messages are preserved. Only ordinary user messages with non-empty text trigger this; command records, plugin or plan-mode notices, attachment-only messages, subagent messages, and automatic exit notices do not. When a button request races plain text, an explicit request while the Agent is running is rejected and an already queued explicit decision is deduplicated by the projection.
5. Execute or implicit approval first reads the current disk version under the plan lock and writes `pins/<revision>.md`, then queues the decision through `agent.steer` to wake the Agent; the projection enters executing only after the decision is actually admitted to the session log. During execution `plan_file_read` returns the fixed snapshot and write, edit, and submit tools are unavailable. Later external edits to `plan.md` do not change execution content, and the UI warns that disk diverged from the approved snapshot. The execution turn ending for any reason becomes execution ended, not execution succeeded.
6. Request revision re-enters plan mode and queues a revision decision, with saved comments and overall feedback or with a generic rewrite instruction when none was given. After admission the projection enters revising; the model reads the latest file, incrementally edits the same artifact, and resubmits for approval. The previous batch is archived and no longer appears as active comments on the new version. Manually re-entering plan mode from pending approval withdraws pending status and continues editing the same file; manual `/plan off` enters withdrawn and never approves. After execution ends or a new planning cycle replaces the old one, entering plan mode creates a new `planId` and keeps the old directory read-only.

### Privacy and export

Plan bodies, comments, metadata, and approved snapshots stay in the Host's DSH data directory rather than the workspace tree or Git status. Session logs still record model tool arguments and results, including `plan_file_write` bodies and `plan_file_edit` replacement text. Sent comments, overall instructions, and decision notices are written to the session log, visible to session readers, and enter model context on admission. Unsaved local drafts stay only in current-page memory and do not sync across devices, reopened tabs, or session forks. Plan directories are not included in ordinary session export or deletion and do not sync to another machine; move the Host plan directory along with a session when migrating it. The enhanced client no longer registers the old composer takeover and does not migrate old IndexedDB drafts.

### Manual acceptance

After installing and applying the update, start a new session with the target preset and run `/plan`. Check that the model writes the same plan file, edits it repeatedly, and a plan card appears at the end of that turn in the same position as the host plan document card after submission. Click Open to enter the right-side tab and confirm the top toolbar and bottom action bar are compact with no disclaimer-style copy; add a comment and confirm the highlight and input popover. Click Copy path, edit that path in an external editor, and refresh to check the body update and comment relocation. Confirm Request revision removes the pending card and resubmission shows it in the new turn. Click Execute and check that the card scrolls up with new messages. After execution ends and another plan starts, scroll back and verify that the original card opens the approved snapshot without approval controls. Also check plain-text and button races during pending approval, external edits after approval, and native single-question review with `mode: native`. Verify real model turns, Gateway behavior, full UI interaction, and restart recovery against these paths after installation.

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

## Tool declarations and session permissions

With full access (`danger-full-access`), the declarations shown to the model omit `sandbox_permissions`, `justification`, and escalation-only instructions. Omit both arguments on ordinary calls rather than supplying an empty reason. The declarations retain business parameters, required arguments, `timeoutMs` when supported, the execution host policy's `host` parameter, and sandbox error guidance.

- **Standard (`standard`) and Creator (`cordis`)**: the native registry only removes fields when both match one canonical DSH escalation pair on a visible tool. This covers `bash`, `pwsh`, `write`, `edit`, `apply_patch`, and the separate `cua_run_code` program entry when available. Third-party tools keep custom fields with the same names.
- **PTC (`ptc`)**: `run_code` remains the only directly callable entry. It requires `code` and `description`. `@deepseek-ai/dsh-tool-registry-ptc` provides the in-program SDK, recovery reminders, and permission checks for nested calls.
- **Chat (`chat`) and Minimal (`minimal`)**: neither mounts this native registry. Their existing tool restrictions and persistent shell settings stay in place.

The registry uses the effective file policy returned by `sandboxPolicy.resolve({ session })`. Permission changes take effect in the next step without affecting other sessions on the same preset. `read-only` and `workspace-write` retain the original declarations even when approvals are disabled. Lookups without a session or policy service also return the original definitions.

Only the model-facing declaration changes. The registry does not rewrite arguments. If the model still sends undeclared fields, DSH applies its original validation, approval, and execution rules and may reject an unpaired argument or a blank reason.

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

A local directory uses pnpm `link:`. GitHub and Git URL installs are copies. DSH supplies the host peers. Check the plugin manager's application result and warnings and follow its instructions. Adding an already installed spec again does not apply updates. Changes to a linked patch require DSH to recompose the configuration. In a new session with the target preset, check the plan file card, review tab, and persona menu.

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

`package.json` declares `engines.dsh: ^0.4.0-rc.1` and Cordis `~4.3.0`; the Plan, LLM, Scope, tools, and Shell host peer ranges are listed in that manifest. Enhanced review targets the Web Client in DSH Desktop `0.4.0-rc.1` and uses the native `planMode` controller, scoped tool restrictions, `sessionProjections`, `agent/pre-step`, `agent/status`, and an authenticated `webServer` route. The declared ranges do not imply testing on every version.

Preset overrides replace the complete preset `config`, changing Shell rows, plan review, tool registries, and PTC search. Preset `order` tracks the shipped roster (standard 1, chat 2, ptc 3, minimal 4, cordis 5), and `chat` remains untouched. Update [cordis.patch.yml](cordis.patch.yml) when DSH changes its preset structure. The adapters match exact escalation text from PowerShell and program entries in DSH Desktop `0.4.0-rc.1`. Run both native and PTC smoke tests after upgrading to check wording and parameters.

## Development

Implementations and tests are grouped by component. Run `npm test` and `npm pack --dry-run` sequentially because both rebuild the same Client artifact. The patch test checks preset mounts against the shipping defaults.

- `tests/bash/unit.test.mjs`, `tests/bash/runtime-smoke.mjs`, `tests/bash/pwsh-smoke.mjs` — Bash runtime resolution, argument behavior, real execution, and native PowerShell availability.
- `tests/native/registry.test.mjs` — session isolation, canonical field pairs, definition identity, dynamic registration and removal.
- `tests/native/runtime-smoke.mjs` — run `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/native/runtime-smoke.mjs` in DSH Desktop Bash. In-memory sessions compare model-facing declarations against native DSH and exercise permission changes, restoration, visibility, host selection, real Bash execution, validation, guards, and approval. A named DSH program registry supplies the `cua_run_code` schema without operating the desktop.
- `tests/ptc/schema.test.mjs`, `tests/ptc/grep.test.mjs` — session isolation for `run_code` declarations, external JSON Schema normalization, literal escaping, mutually exclusive arguments, and regex compatibility.
- `tests/ptc/runtime-smoke.mjs` — run `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/ptc/runtime-smoke.mjs` in DSH Desktop Bash. An isolated Cordis context with in-memory sessions compares declarations and the SDK against native DSH. It tests permission changes, argument validation, denial without an approval service, the host parameter, recovery reminders, nested guards, and real ripgrep searches without modifying the profile or connecting to a remote host.
- `tests/persona/persona.test.mjs` — persona parsing, directory override and hot reload, command and projection folding, Agent-scoped override lifecycle, plugin wiring, and watcher cleanup.
- `tests/plan/*.test.mjs` — atomic plan and comment persistence, revisions and session locks, fork-copy isolation, source anchors and relocation, GFM rendering and bubble interaction, `meteoPlanFile` projection (log round-trips, inbox claim/cancel, PTC outer results, manual enter/exit, and new cycles), and the shared client store (delayed saves, concurrent input, 409 reanchoring, stable `requestId`, stale responses, and release).
- `tests/plan/runtime-smoke.mjs` — run `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/plan/runtime-smoke.mjs` in DSH Desktop Bash. Isolated Cordis contexts exercise `standard`, `cordis`, and `ptc` with the host controller and tool pipeline: native/enhanced tool and prompt isolation, sequential write/edit/submit in one program, failed exit retry, HTTP review and idempotency, stale revisions and snapshots after external edits, implicit-approval boundaries, orphan comments, button and text races, and `steer` failure recovery. Agents, sessions, projection registration, HTTP transport, and recovery use test stand-ins. Verify the actual Gateway, multi-client access, full UI, and restart recovery separately after installation.
- `tests/assembly/bundle.test.mjs`, `tests/assembly/patch.test.mjs` — package manifest, public entries, component import boundaries, Client contract, display resources, and patch structure.
- `scripts/probe.mjs` — probes Bash and Coreutils under a controlled PATH.
- `scripts/load-installed.mjs` — loads the Bash executor entry from an installed profile using `DSH_PROFILE_DIR`.

## License

Released under the [MIT License](LICENSE).
