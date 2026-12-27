# meteo的插件库

[简体中文](README.md) | [English](README.en.md)

`dsh-meteo-plugin-kit` 是一个 DeepSeek Harness（DSH）Bundle，内部由三个职责独立的组件组成：在 Windows 上注入由 Microsoft Coreutils 支持的 Bash 工具，归一化 PTC 使用的工具 schema，以及从外部 Markdown 文件注入会话级系统人格提示词。三个组件共享一份包清单和补丁，不需要分别安装。

## 架构

| 组件 | 职责 | DSH 入口 |
| --- | --- | --- |
| Coreutils Bash 终端 | 解析 Git Bash、MSYS2 与 Microsoft Coreutils，提供一次性沙箱执行器和持久终端后端，并把 Bash 能力注入受支持预设；官方 PowerShell 保持可用。 | `dsh-meteo-plugin-kit/bash/executor`、`dsh-meteo-plugin-kit/bash/terminal` |
| PTC 工具修复 | 归一化外部工具的 JSON Schema，避免参数类型退化为 `unknown`；为 `ptc` 预设的 `grep` 增加字面量搜索。 | `dsh-meteo-plugin-kit/ptc`、`dsh-meteo-plugin-kit/ptc/search` |
| 人格提示词 | 提供人格文件目录、会话开关、斜杠命令、会话投影、系统提示词覆盖，以及输入框模型菜单中的面板。 | Host 入口为 `dsh-meteo-plugin-kit/persona`；`dsh-meteo-plugin-kit` 是 Client 加载锚点，`dsh-meteo-plugin-kit/client` 提供 Client 产物。 |

```text
dsh-meteo-plugin-kit/
├── package.json                 包身份、公开入口与发布内容
├── cordis.patch.yml             DSH 挂载声明
├── components/
│   ├── bash/                    执行器、终端后端、运行时解析与显示文案
│   ├── ptc/                     schema 归一化、搜索工具适配与显示文案
│   └── persona/                 Host 插件、状态、注入控制、Client 锚点、Client 与内置人格
├── tests/                       按组件与装配契约组织的测试
├── locale/                      插件库的显示标题与简介
└── scripts/                     运行时探测与开发辅助脚本
```

`cordis.patch.yml` 是唯一的装配层。Bash 在预设隔离作用域中挂载，负责预设中的 Shell 行和终端后端。PTC 的 schema 归一化与 Persona 挂载在根作用域，搜索适配只挂载在 `ptc` 预设中。

组件之间没有直接导入。Bash 通过 DSH 注册执行器和工具，PTC 调整共享工具注册表中的定义，Persona 向 Agent 作用域注册提示词段。PTC 可能处理到 `bash` 的工具定义，但数据经过 DSH 注册表传递，不是模块依赖。

DSH 只从以裸包名挂载的活动行发现包的 Client 产物，因此包根入口 `components/persona/anchor.js` 是专用 Client 锚点：它以 `group: true` 和空 `config` 挂载，不计入组件列表，也不承载业务逻辑。Persona 的 Host 插件独立挂载在 `./persona` 的 `meteo-persona` 行，与插件库的总览元数据分开。包根不是三个组件的总管，内部归一化函数或状态模块也不是公开 API。

显示元数据按模块入口读取。根目录的 `locale/*.json` 提供插件库总览的标题「meteo的插件库」与简介；PTC 的文案位于 `components/ptc/locale/*.json`，经 `./ptc/locale/*.json` 导出，组件行显示为「PTC 工具修复」；人格提示词的文案位于 `components/persona/locale/*.json`，经 `./persona/locale/*.json` 导出，组件行显示为「人格提示词」。Bash 的文案位于 `components/bash/locale/*.json`，经执行器和终端入口的 locale 子路径导出，供模块清单读取；DSH 插件详情页的组件区仍只列顶层插入行，Bash 通过嵌套插入和预设配置挂载。

## Bash 工具

### 工作原理

- 保留根组合中的 `pwsh-sandbox` 执行器（`@deepseek-ai/dsh-pwsh-sandbox`），供 permission-presets 使用。每个可执行 Agent 预设建立互不共享 `ctx.shell` 的隔离组：官方 `pwsh-sandbox` + `tool-pwsh`，以及本包的 Bash 执行器 + `tool-bash`。两种 Shell 各自保留沙箱、审批与工具语义。
- 重写 `standard`、`ptc`、`cordis`、`minimal` 四个内置预设的 Shell 行。`standard`、`ptc`、`cordis` 同时提供一次性 `bash` 与 `pwsh`；`minimal` 提供持久 Bash 与持久 PowerShell。`chat` 不挂载 Shell 工具，本包不改动它。
- 向持久终端组（`optional-persistent-terminals`）注册 `coreutils-bash` 后端。该上游 Bundle 未启用时插入会被跳过并给出警告，不影响其余功能。
- 仅 Bash 子进程的 `PATH` 最前面加入 Coreutils 命令目录和 Bash 所在目录，并设置 `DSH_COREUTILS_BASH=1`、`DSH_COREUTILS_BIN`。官方 PowerShell 的命令解析环境不受影响。
- 执行器在沙箱执行逻辑之上解析 Bash 可执行文件、构造命令参数并注入运行环境。现有沙箱模式、审批流程、超时预算、输出限制、取消机制和进程清理继续生效。

### 配置

执行器入口为 `dsh-meteo-plugin-kit/bash/executor`。

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `cwd` | `process.cwd()` | 命令工作目录 |
| `timeoutMs` | `120000` | 单次命令超时 |
| `maxTimeoutMs` | `600000` | 超时上限 |
| `maxOutputBytes` | `64000` | 输出截断阈值 |
| `maxSpillBytes` | `67108864` | 溢出文件上限 |
| `graceMs` | `3000` | 终止宽限期 |
| `bashPath` | 自动解析 | `bash.exe` 完整路径 |
| `coreutilsPath` | 自动解析 | `coreutils.exe` 可执行文件路径；无标准位置时显式设置 |
| `coreutilsBinPath` | 自动解析 | Coreutils 命令目录，必须包含 `ls.exe`、`cat.exe`、`grep.exe`、`find.exe` |

终端后端入口为 `dsh-meteo-plugin-kit/bash/terminal`，除上述路径覆盖外还支持：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `backendType` | `coreutils-bash` | 注册到 `ctx.terminals` 的后端名 |
| `shellDialect` | `bash` | 仅支持 `bash` |
| `shellPath` / `shellArgs` | 由 runtime 推导 | 覆盖 shell 启动命令与参数 |
| `rows` / `cols` | `40` / `160` | PTY 初始尺寸 |
| `scrollbackLines` / `scrollbackMaxBytes` | `10000` / 4 MiB | 回滚缓冲 |
| `maxReadBytes` | `262144` | 单次读取上限，不得大于回滚字节上限 |
| `pollIntervalMs` / `exactProbeAfterMs` | `50` / `150` | 就绪轮询 |
| `idleSilenceMs` / `handoffGraceMs` | `3000` / `500` | 静默与交接宽限 |
| `promptTailGraceMs` | `0` | 提示符尾随容忍 |
| `timeoutMs` | `30000` | 启动就绪超时 |
| `disposeGraceMs` | `3000` | 关闭宽限 |

### 运行环境

默认解析器检查 Git for Windows、MSYS2 和 Microsoft Coreutils 的常见安装位置（`C:\Program Files\Git`、`C:\msys64`、`C:\Program Files\coreutils`、`%LOCALAPPDATA%\Programs\coreutils`、scoop 及 `PATH`）。Git 或 MSYS2 位于非标准位置时无需配置：解析器从 `PATH` 中的 `…\Git\cmd`、`…\Git\bin`、`…\usr\bin` 反推安装根目录，并优先使用其中的 `bash.exe`。系统目录中的 WSL 启动器不会被当作 Bash 解释器。

前置要求：

- Windows。
- Git for Windows 或 MSYS2，提供 `bash.exe`。
- Microsoft Coreutils，可通过 `winget install Microsoft.Coreutils` 安装。
- 通过 CLI 标准流程安装时需要 `pnpm` 在 `PATH` 中。

Microsoft Coreutils 提供 `ls`、`cat`、`grep`、`find` 等原生 Windows 工具（基于 uutils），不是 Bash 解释器。Bash 与 Coreutils 都需要安装，执行器不会静默回退到 PowerShell。

### 保留 PowerShell 能力

`standard`、`ptc`、`cordis` 的 `pwsh` 与 `bash` 都是一次性工具，`minimal` 的 `bash` 与 `pwsh` 各自保留跨调用的当前目录、变量、函数及已导入模块，两者不共享进程内状态。`pwsh` 中直接使用原生 PowerShell 语法，不经过 Bash 解析：

```powershell
1, 2, 3 | ForEach-Object { [pscustomobject]@{ Value = $_; Double = $_ * 2 } } |
  Where-Object Double -gt 2 | Select-Object Value, Double | ConvertTo-Json -Compress
```

边界与原生 DSH 一致：

- 一次性 `pwsh` 使用 `-NoProfile`，需要的模块应在命令中显式 `Import-Module`。跨调用状态使用 `minimal` 的持久 `pwsh` 或官方 PowerShell 持久终端。
- `read-only` 的 ConstrainedLanguage 限制 .NET 非核心类型、`Add-Type`、COM、反射等能力；`workspace-write` 或主机策略也可能限制操作。保留 pwsh 不会绕过沙箱或取得管理员权限。
- Bash 与 PowerShell 之间传递字节或文本，不传递活对象；需要结构化互操作时显式使用 `ConvertTo-Json` 和 `ConvertFrom-Json`。
- 仅有 Bash 的会话仍可显式启动子进程：`pwsh.exe -NoLogo -NoProfile -NonInteractive -Command '$items = 1, 2, 3; $items | ForEach-Object { $_ * 2 }'`。外层单引号防止 Bash 展开 `$`；复杂脚本使用 `-File` 加 Windows 路径或 UTF-16LE Base64 `-EncodedCommand`。子进程不保留 pwsh 状态，仍受父进程沙箱约束；遇到权限拒绝不要换 Shell 重试。

常规命令与 Coreutils 使用 Bash；Windows 原生管理或 PowerShell 对象处理使用 `pwsh`。不需要在同一个 Shell provider 上切换方言。

## PTC 工具

### grep 字面量搜索

在 `ptc` 预设的 `run_code` 中，查找代码片段时用 `literal`，需要正则表达式时用 `pattern`。两者必须且只能传一个。`path` 和 `include` 的用法不变。

```js
await tools.grep({ literal: '.copy(', path: 'src', include: '*.java' })
await tools.grep({ pattern: String.raw`\.(copy|clone)\(`, path: 'src', include: '*.java' })
```

`literal` 接受不含换行符或 NUL 的非空字符串，保留首尾空格。`.`、`(`、`|` 等字符只匹配自身，`literal: 'a|b'` 搜的是整段 `a|b`。要匹配多个候选词，用正则或分别调用 `grep`。JavaScript 仍会先求值字符串，搜索反斜杠时可用 `` String.raw`C:\src` ``。

`dsh-meteo-plugin-kit/ptc/search` 在 `@deepseek-ai/dsh-tool-fs-search` 注册工具时只扩展 `grep`。它把字面量转成已转义的 ripgrep 正则交给原执行器，原样转发 `pattern`，不猜测或重试错误的正则。`glob` 和其他预设的搜索工具不变。

### 工具 schema 兼容

PTC 组件挂载为 `dsh-meteo-plugin-kit/ptc`。它在根作用域通过 `ctx.tools.getAll()` 读取当前可见的工具定义，并在 `tools/change` 后重新检查。只有 `assertSupportedJsonSchema` 拒绝的 `parameters` 会被归一化；合法的 schema 保持原样。读取列表或处理单项定义失败时记录警告并跳过，不向 `tools/change` 事件抛出异常。

归一化保留外部 JSON Schema 能被 DSH 工具系统表达的结构与注解，并丢弃受支持子集无法表达的约束：

- 解析本地 `$ref`、`$defs`、`definitions`，带循环保护。
- 合并对象 `allOf`，把 `anyOf`、类型数组与 OpenAPI `nullable` 映射为 `oneOf`。
- 把数组元组 `items`、`prefixItems` 映射为联合元素类型；`required` 中缺失声明的属性补为无约束属性。
- 保留 `type`、`properties`、`required`、`items`、`enum`、`const` 及 `description`、`title`、`default`、`examples` 注解。
- 丢弃 `$schema`、`minimum`、`maximum`、`exclusiveMinimum`、`minItems`、`maxItems`、`pattern`、`format`、`multipleOf`、`uniqueItems` 等超出子集的约束。

归一化作用于 PTC 和原生预设共同读取的工具注册表，不会只在当前预设为 `ptc` 时启用。组件处理根作用域无参 `ctx.tools.getAll()` 返回的定义及其 `origin` 链，覆盖 MCP 等根作用域工具。按 DSH 根注册表契约，无参 `getAll()` 只返回当前未绑定作用域所选根注册表的条目，PTC 根注册表只返回程序入口 `run_code`；预设或 Agent 根注册表内部绑定的定义不在覆盖范围内。

MCP 工具的 `outputSchema` 在工具定义到达插件之前已由 `@deepseek-ai/dsh-mcp-client` 按同一子集过滤；超出子集的部分被丢弃为 `{}`，插件层无法恢复原始 `outputSchema`。因此这些工具的 PTC 输出类型中 `structuredContent` 仍为 `JsonValue`，恢复它需要 DSH 上游保留原始输出 schema。

## 系统人格提示词

### 使用方式

- 打开输入框的模型选择菜单，点击「人格提示词」进入面板。
- 面板提供会话级开关与人格文件列表。新会话默认开启并选择 `default`，其正文来自包内 `components/persona/personas/default.md`。开启后从下一次模型步骤的提示词组装边界起生效；关闭后恢复该预设原本的 `persona.prefix`。会话中显式关闭的选择随会话事件保留。
- 支持 `standard`、`ptc`、`cordis` 三个预设；`minimal`（`complete: true` 独占提示词）与 `chat` 不支持，面板会显示原因并禁用控件。
- 斜杠命令：`/coreutils-persona on [id]`、`/coreutils-persona off`、`/coreutils-persona select <id>`。

### 配置与文件格式

根组件行标识为 `meteo-persona`，配置与实现位于 `components/persona/`。`personaDir` 用于追加外部人格 `.md` 文件目录，支持 `~/` 开头；后加载目录中相同 `id` 覆盖包内文件。

```markdown
---
id: default
name: 示例人格（占位）
description: 开启开关时替换人格前缀的外部提示词占位文件
---
你是一个正在使用外部挂载人格提示词的助手。
此 Markdown 正文会在会话人格开关开启时原样注入，不解析 {{...}} 模板变量。
```

frontmatter 只接受扁平 `key: value` 标量，`id` 匹配 `[a-z0-9-]+`，`name` 必填非空；省略 `id` 时取文件名去扩展名。正文去除首尾空白后必须非空。目录由 `fs.watch` 监听并以防抖方式原子刷新内存快照；单个非法文件记录警告并跳过，不影响其余文件。开启状态下所选文件被删除或变为空时，覆盖自动释放并回退到预设原本的人格前缀；文件恢复后重新生效。

### 内部数据流

- Host 插件只依赖 DSH 的 `sessionProjections`、`commands`、`systemPrompt` 与 `agents` 服务，不引用 Bash 或 PTC。
- 补丁不覆写预设的 `persona` 行，也不向预设插入人格段。组件在 `agent.ctx`（Agent 作用域，优先级高于预设作用域）注册 `deployment:persona-prefix` 段，且只在开关开启、预设受支持、所选文件存在时注册；关闭、文件缺失或预设不受支持时释放注册，让预设原本的 `persona.prefix` 自动生效，不使用硬编码回退文案，也不设置 `complete`。
- 开关操作通过内置远程命令入口执行 `/coreutils-persona`，写入标准 `command/run` 与 `command/done` 会话事件，不新增自定义事件类型。
- 会话投影 `coreutilsPersona` 使用纯函数 reducer 维护 `{ preset, enabled, personaId, pending }`。初始状态为开启并选择 `default`；只有配对命令以 `success` 结束才应用参数，并折叠 `agent-preset/selected` 跟踪当前预设。`stateVersion` 为 `3`，重启、resume 与 fork 可从会话日志确定性重建；Zod schema 校验状态与 wire 视图。
- 投影通过 `wire.view` 向 Client 推送 `{ preset, supported, enabled, personaId, personas }`，Client 通过 `useProjection('coreutilsPersona')` 读取且不维护本地乐观状态，失败通过菜单宿主的 `reportFailure` 提示。
- Host 监听 `agent/created`、`agent/disposed`、`session/event` 与人格目录快照变化，同步存活 Agent 的覆盖注册；插件卸载或停用时释放全部覆盖并关闭目录监听。

## 安装

本包是标准 DSH 第三方 Bundle，`package.json` 声明 `dsh.bundle.patch`。以下方式走同一条标准安装流程：

- **桌面版 / Web 界面**：侧栏「插件」页 → 安装，填入安装 spec。
- **Agent 工具**：调用 `plugin_manager` 的 `install_bundle`。
- **CLI**：`dsh plugin add <spec>`；指定 profile 使用 `dsh plugin --profile <name> add <spec>`。

| 形式 | 示例 |
| --- | --- |
| 本地目录（绝对路径） | `D:\github\dsh-meteo-plugin-kit` |
| GitHub 仓库 | `github:fqscfqj/dsh-meteo-plugin-kit` |
| Git URL | `git+https://github.com/fqscfqj/dsh-meteo-plugin-kit.git` |

安装即默认启用，作用于该 profile 下的所有会话。`plugin_manager` 工具操作需要 `danger-full-access` 权限或当次审批。若 profile 中仍启用旧名称的 Bundle，先移除旧包，再安装本包并重新加载；不要同时启用两套，以免重复挂载 Shell 行、PTC 组件或人格面板。

从本地目录安装时以 pnpm `link:` 接入，peer dependencies WARN 属预期现象，这些 peer 由 DSH 运行时提供。GitHub 或 Git URL 安装为复制安装。安装是 profile 级配置，重新加载或重启后生效。

在任意会话的 Bash 工具中验证：

```bash
echo "$DSH_COREUTILS_BASH"; command -v ls; ls --version
```

预期输出 `DSH_COREUTILS_BASH=1`、Coreutils 目录下的 `ls`，以及 `ls (uutils coreutils) …` 版本行。

## 名称与稳定协议

包名、公开子路径、本插件拥有的补丁行标识与 Client 模块标识保持 `dsh-meteo-plugin-kit` 或 `meteo-*`；界面显示标题与简介由根目录和组件目录下的 `locale/*.json` 提供。版本 `2.0.0` 使用新的模块入口，不保留旧包名或旧子路径别名。

以下名称描述运行时或已写入会话日志的协议，不随插件名称改变：

- `coreutils-bash` 是 Bash 终端后端类型，`DSH_COREUTILS_BASH` 与 `DSH_COREUTILS_BIN` 标识 Bash 子进程环境。
- `/coreutils-persona`、`coreutilsPersona`、`deployment:persona-prefix` 以及对应面板键与文案命名空间用于保留已有会话的命令记录、开关状态重建和 Client 投影契约。

## 故障排查

解析失败时，执行器会抛出诊断信息，包含实际检查过的 `bash.exe` 候选路径、Coreutils 命令目录与安装指引。遇到时：

1. 确认 `bash.exe` 可在 Git Bash/MSYS2 中直接运行。
2. 确认 Coreutils 命令目录中存在 `ls.exe`、`cat.exe`、`grep.exe`、`find.exe`。
3. 在 Bash 执行器或终端行中显式设置 `bashPath`、`coreutilsPath` 或 `coreutilsBinPath`。

仓库提供 Node.js 自检命令：

```bash
npm test                         # 组件行为、装配契约与补丁校验
npm run test:runtime             # 运行时解析与真实 Bash / Coreutils 执行
npm run test:pwsh                # 原生 PowerShell 可用性自检
node scripts/probe.mjs           # 在受控 PATH 下探测 Bash 与 Coreutils
```

## Windows 注意事项

Bash 命令使用 Bash 语法及 Git Bash/MSYS2 的路径约定。Microsoft Coreutils 遵循 Windows 的 ACL 与进程语义，不要假设 POSIX 信号、`/dev/null`、Unix 权限以及所有 GNU 工具的行为与 Linux 完全一致。

## 兼容性

`package.json` 通过 `engines.dsh` 声明兼容 `^0.4.0-alpha.1`。包括 `@deepseek-ai/dsh-tool-fs-search` 在内的 `@deepseek-ai/dsh-*` 包由宿主提供，peer 范围为 `^0.4.0-alpha.1`；`@deepseek-ai/cordis` 为 `~4.2.2-alpha.3`，`@deepseek-ai/schemastery` 为 `^3.20.2-alpha.3`。`zod` 是 Persona 组件的运行依赖。范围外的 DSH 版本会在安装或启动时被 `incompatible-version` 拒绝。

预设补丁整行替换内置预设的 `config`，调整 Shell 相关行和 `ptc` 的 `tool-fs-search` 行。预设 `order` 与上游阵容一致（standard 1、chat 2、ptc 3、minimal 4、cordis 5），且不覆盖 `chat`。DSH 预设结构变化时需要同步更新 [cordis.patch.yml](cordis.patch.yml)。

## 开发

三组实现分别位于 `components/bash`、`components/ptc`、`components/persona`。`tests` 按相同职责分组，并由装配测试核对公开入口、补丁挂载、Client 标识与跨组件导入边界。

- `tests/bash/unit.test.mjs`、`tests/bash/runtime-smoke.mjs`、`tests/bash/pwsh-smoke.mjs` — Bash 运行时解析、参数行为、真实执行与原生 PowerShell 可用性。
- `tests/ptc/schema.test.mjs`、`tests/ptc/grep.test.mjs` — 外部 JSON Schema 归一化、字面量转义、参数互斥与正则兼容。
- `tests/ptc/runtime-smoke.mjs` — 在 DSH 桌面版的 Bash 中执行 `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/ptc/runtime-smoke.mjs`，通过独立的 `run_code` 和实际 ripgrep 验证搜索，无需修改 profile。
- `tests/persona/persona.test.mjs` — 人格文件解析、目录覆盖与热刷新、命令与投影折叠、Agent 作用域覆盖生命周期、插件装配与监听清理。
- `tests/assembly/bundle.test.mjs`、`tests/assembly/patch.test.mjs` — 包清单、公开入口、组件导入边界、Client 契约、显示资源和补丁结构。
- `scripts/probe.mjs` — 在受控 PATH 下探测 Bash 与 Coreutils。
- `scripts/load-installed.mjs` — 使用 `DSH_PROFILE_DIR` 从已安装 profile 加载 Bash 执行器入口。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
