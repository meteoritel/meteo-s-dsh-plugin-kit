# meteo的插件库

[简体中文](README.md) | [English](README.en.md)

`dsh-meteo-plugin-kit` 是一个 DeepSeek Harness（DSH）Bundle，提供 Windows Coreutils Bash、PTC 工具修复、会话人格提示词和 [Markdown 计划审阅](#plan-review)。各组件共享包清单和补丁，无需分别安装。`standard`、`cordis` 和 `ptc` 预设默认启用增强计划审阅。

## 架构

| 组件 | 职责 | DSH 入口 |
| --- | --- | --- |
| Coreutils Bash 终端 | 解析 Git Bash、MSYS2 与 Microsoft Coreutils，提供一次性沙箱执行器和持久终端后端，并把 Bash 能力注入受支持预设；官方 PowerShell 保持可用。 | `dsh-meteo-plugin-kit/bash/executor`、`dsh-meteo-plugin-kit/bash/terminal` |
| PTC 工具修复 | 归一化外部工具的 JSON Schema，避免参数类型退化为 `unknown`；为 `ptc` 预设的 `grep` 增加字面量搜索。 | `dsh-meteo-plugin-kit/ptc`、`dsh-meteo-plugin-kit/ptc/search` |
| 人格提示词 | 管理人格文件、会话开关、命令、系统提示词覆盖与模型菜单面板。 | `dsh-meteo-plugin-kit/persona` |
| 计划审阅 | 在主会话的实时待答卡上阅读和批注计划，按版本核对修订反馈与审阅结果。 | `dsh-meteo-plugin-kit/plan` |

```text
dsh-meteo-plugin-kit/
├── package.json                 包身份、公开入口与发布内容
├── cordis.patch.yml             DSH 挂载声明
├── client/entry.js              Persona 与 Plan 共用的 Client 工厂
├── dist/client.js               构建生成的 Web 入口
├── components/
│   ├── bash/                    执行器、终端后端、运行时解析与显示文案
│   ├── ptc/                     schema 归一化、搜索工具适配与显示文案
│   ├── persona/                 Host、Client 锚点、人格面板与内置人格
│   └── plan/                    审阅协议、Host、会话投影、阅读器与本地草稿
├── tests/                       按组件与装配契约组织的测试
├── locale/                      插件库的显示标题与简介
└── scripts/                     运行时探测与开发辅助脚本
```

`cordis.patch.yml` 是唯一的装配层。Bash 在预设的 Shell 隔离组中挂载，Plan 紧跟各 `planning` 隔离组中的原生控制器。PTC 的 schema 归一化与 Persona 挂载在根作用域，搜索适配只挂载在 `ptc` 预设中。

组件之间没有直接导入。Bash 通过 DSH 注册执行器和工具，PTC 调整共享工具注册表中的定义，Persona 向 Agent 作用域注册提示词段。PTC 可能处理到 `bash` 的工具定义，但数据经过 DSH 注册表传递，不是模块依赖。

DSH 从裸包名挂载的活动行发现 Client 产物。包根 `components/persona/anchor.js` 以 `group: true` 和空 `config` 挂载，只负责加载，不承载业务。`dsh-meteo-plugin-kit/client` 指向 `dist/client.js`，由同一个工厂使用宿主 React 注册 Persona 和 Plan。Persona 的 Host 入口是独立的 `meteo-persona` 行。

根 `locale/*.json` 提供插件库的标题与简介。各模块的 `locale` 子路径导出双语元数据；`./plan/locale/*.json` 还包含审阅界面文案。插件详情页的组件区只列顶层插入行，预设内的审阅开关不在这里。

<a id="plan-review"></a>
## Markdown 计划审阅

### 按预设切换或回退

`meteo-plan` 默认在 `preset-standard`、`preset-cordis` 和 `preset-ptc` 中以 `mode: enhanced` 挂载。如需按预设关闭增强审阅，在 [cordis.patch.yml](cordis.patch.yml) 中沿 `config.plugins` 找到 `planning` 组，在该组的 `config` 列表中找到原生 `plan-mode` 后面的 `meteo-plan`，**只把目标预设的 `config.mode` 从 `enhanced` 改为 `native`**。以下是启用时的完整形态，不是独立补丁：

```yaml
- id: meteo-plan
  name: dsh-meteo-plugin-kit/plan
  config:
    mode: enhanced
    toolPolicy: prompt
    approveWithComments: true
```

- 这是 Host 预设配置，不是浏览器开关。覆盖预设会替换整份 `config`，请保留其余插件、原生控制器、隔离组和 YAML 锚点。`minimal` 和 `chat` 不挂载此组件。
- 切换前先完成或明确取消在途审阅。让 DSH 应用更新后的完整 Bundle 配置，再用目标预设**新建会话**；旧会话可能仍使用旧修订版。回退时改回 `native`，同样在新会话确认原生单题。回退不删除历史或本机草稿，也不撤回已提交的反馈。
- `toolPolicy: prompt` 沿用原生提示约束，不是强制只读沙箱。`restricted` 会使组件拒绝启用；`approveWithComments` 控制是否允许批准时附带执行备注，默认开启。

### 审阅和反馈

1. 使用 `/plan <任务>` 或 `/计划` 开始规划。命令、附件、规划状态标记和权限审批沿用原生机制。增强卡只接管主会话中匹配且可答的实时请求。`/plan off` 是手动退出或撤销切换，不算批准。
2. 「预览」按 GitHub Flavored Markdown 渲染标题、列表、任务列表、表格、引用、代码块、删除线、链接与图片，并拦截不安全的链接协议；「源码」保留行号与等宽排版。在卡内选中文字，或切到「源码」按行选择，核对摘录后添加批注；批注以浮层气泡显示在计划上方，不占用段落排版。点击高亮文字打开气泡即可编辑、删除或跳转原文，按 Esc 或点击关闭按钮收起气泡。旧稿批注须确认复制到新位置，无法唯一定位时请手动重选。「引用到输入框」仅插入普通草稿，不发送，也不算提交反馈。
3. 小范围调整可填写批注或整体意见后选择「批准并按备注执行」；计划已获批准，意见会进入下一步上下文，模型会直接把这些执行调整融入后续实施，不再新建或修改独立计划文件，也不再发起新的计划审批。空白批注需填写或删除。每批最多 32 条，每条批注和整体要求各限 2,000 个 UTF-16 单元；含定位信息的反馈字段限 48 KiB（UTF-8）。超限需精简，不会截断。
4. 需要重新核对计划本身时选择「打回重写」或「发送意见并重写」，模型会重写计划并重新发起审批；无意见时可直接选「批准并执行」。「取消审阅」不批准，收起全文不取消。只有原生控制器能提交退出；卡片消失或答复成功都不能证明已经退出。
5. 计划审阅打开期间，审阅卡上方的气泡实时显示当前批注数量，卡片状态行显示反馈是否入队或进入上下文以及当前会话模式。提交或取消后，卡片与气泡一并消失，不保留审阅记录区。`ptc` 中修订会产生 `PLAN_REVISION_REQUESTED`；外层程序未捕获时会失败，请根据模型输出确认结果，不要重复发送。

反馈通过 `agent.inject()` 进入下一步，来源为 `{ kind: 'meteo-plan', form: 'notice', summary }`。会话界面按原生上下文通知显示为可展开行，折叠行只概述决定与条目数，不再显示为普通用户消息。模型收到纯 JSON 载荷（`v: 2`、`type: 'plan-review-feedback'`），其中包含决定、执行指示 `directive`、请求与版本标识、批注和整体意见；批注只携带正文、摘录和定位范围，不发送前后文与授权字段。在 `enhanced` 模式下，组件还会在主会话首次进入规划时向 `systemPrompt` 注入 `meteo-plan:policy` 引导段，说明 GFM 审阅卡片与 `v: 2` 反馈语义。

### 草稿和隐私

未发送的批注、摘录及修订要求留在本地。可确认归属时，IndexedDB 按页面来源、owner、工作目录和会话分区，再按调用和正文摘要区分版本；只在同一浏览器配置和分区内恢复，不跨设备或分叉会话同步。清除站点数据会丢失草稿。归属不明时只保留在本页当前待答对象中；存储失败时新改动仅留在本页。这两种情况下均暂停批准，仍可退回或取消。

发送后的意见与摘录会写入会话，有权读者可见，准入后进入模型上下文。提交时冻结该批，只有版本、请求、批次、内容摘要、入队消息、准入和批准或修订结果都匹配，且 PTC 外层成功时，才清除该批未再编辑的内容。重连不会自动重发；其他端先答、冲突或回执不足时，本机未确认的草稿不会自动清除，也不会出现在界面上。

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

- 在主会话的输入框中打开模型选择菜单，点击「人格提示词」即可开关或切换人格。新会话默认开启，自动使用当前生效的 `default` 文档，包内正文位于 `components/persona/personas/default.md`。显式选择的 ID 随会话事件保留，关闭再开启会恢复原来的选择。
- 同一棵代理树中的本地子代理（包括 `spawn`、`fork` 和多级子代理）共享根会话的开关和人格 ID。新建或恢复的子代理直接使用根会话的当前选择，不沿用自己的旧选择。普通会话分叉独立，外部执行后端不参与同步。
- 每个代理按自己的预设决定是否注入。切换从各代理下一次组装提示词时生效，不中断生成，已组装的步骤及其重试仍使用原文。关闭后恢复各预设原本的 `persona.prefix`。
- 面板第一行是「编辑人格文档」入口。点击后在根级覆盖层打开居中的模态 Markdown 编辑器，不依附于模型菜单的临时面板；点击菜单外可以关闭菜单，但不会关闭编辑弹窗或丢失草稿。编辑器头部下方固定显示「当前编辑文档」选择器，可直接在当前人格库的内置、导入和用户文档之间切换查看、修改或删除，正文滚动时选择器仍保持可见。切换只改变正在编辑的文件，不改变当前会话的生效人格。编辑器只包含文档名、展示标题、展示介绍和正文四个字段，不提供预览或模板语法。正文在宽裕的可滚动表单区中编辑，保存与删除固定在底部；不自动保存，也不跨页面刷新保留草稿。
- 文档名在创建时输入，创建后作为稳定 ID 与文件名不可修改；正文原样保存，不解析 `{{...}}`。编辑全局人格库不依赖当前会话预设是否支持切换。点击遮罩不关闭弹窗；关闭、新建、切换文档或重新读取遇到未保存修改时先显示放弃确认，取消后内容、当前文档与选择器都不变，Escape 同样受此保护。保存失败或修订冲突保留草稿，只有保存成功或明确放弃才清除编辑内容。
- 点击「保存」后写入规范用户库并立即刷新预设列表，无需等待会话事件或刷新页面。「新建」从空文档开始，新建文档不会自动切换当前会话的选择。编辑内置或导入文档并保存会生成同 ID 的用户覆盖，原只读文件不变。删除只对用户文档可用，采用编辑器内两步确认；删除用户覆盖后恢复同名的内置或导入版本，删除用户独有文档时沿用所选文件消失的回退规则。保存或删除遇到外部修改时保留编辑内容并提示重新读取。
- 面板挂载、保存、删除以及窗口重新获得焦点时都会重新读取人格库；直接放入用户目录的有效预设同样会出现在列表中，无需重启插件。
- `standard`、`ptc`、`cordis` 支持人格替换；`minimal`（`complete: true` 独占提示词）与 `chat` 不支持。支持替换的子代理菜单显示「跟随主会话」，可编辑人格文档，但不提供独立开关或选择列表。
- 在根会话执行斜杠命令：`/coreutils-persona on [id]`、`/coreutils-persona off`、`/coreutils-persona select <id>`。
- 开启状态下，显式选择的文件消失时会改用当前生效的 `default` 文档并保留原 ID；文件恢复后自动回到原选择。若当前没有 `default` 文档，则释放覆盖，恢复预设原人格，不生成代替文案。

### 配置与文件格式

根组件行标识为 `meteo-persona`，配置与实现位于 `components/persona/`。用户可写的持久化人格库固定在 DSH home 的 `data/dsh-meteo-plugin-kit/personas/` 下；默认即 `~/.dsh/data/dsh-meteo-plugin-kit/personas/`，配置了 `DSH_HOME` 时随该 home 解析。插件激活时创建此目录，每位预设对应一份 `<id>.md` 文件，没有额外索引或数据库。

可选配置 `personaDir` 继续用于导入外部人格目录，支持 `~/` 开头。导入目录与包内目录都是只读来源；插件保存文档时只写规范用户库，不会修改导入文件或包内文件。同一 ID 的生效顺序为包内、导入、用户库，后一项覆盖前一项，因此删除用户覆盖文档后会重新显示同名的导入文档或包内文档。

用户库文件必须声明格式版本、显式 ID，并让文件名与 ID 一致：

```markdown
---
schema_version: 1
id: example
name: "示例人格"
description: "可选的单行说明"
---
你是一个正在使用外部挂载人格提示词的助手。
此 Markdown 正文会在会话人格开关开启时原样注入，不解析 {{...}} 模板变量。
```

frontmatter 只接受扁平 `key: value` 字段，`id` 匹配 `[a-z0-9-]+`，`name` 必填非空，名称与说明为单行文本；正文去除首尾空白后必须非空。用户库只接受 `schema_version: 1` 与已知字段，ID 必须与 `<id>.md` 文件名一致；不支持的文件版本、格式错误或文件名不匹配的文件会记录具体路径并跳过，不会被自动改写。包内与导入的作者文件允许省略 `schema_version` 和 `id`，省略 ID 时取文件名去扩展名，但旧用户库文件同样需要显式版本。目录由 `fs.watch` 监听并以防抖方式原子刷新内存快照；单个非法文件不影响其余文件。

### 文档读写接口

Host 操作边界提供 `listPersonas()`、`readDocument(id)`、`saveDocument(draft, expectedRevision)` 与 `deleteDocument(id, expectedRevision)`，不依赖视图组件。

- `listPersonas()` 先同步刷新目录快照，再返回按 ID 排序的 `{ id, name, description, origin }` 列表；不包含正文，不改变会话状态，也不受会话投影事件驱动。
- `readDocument(id)` 返回当前生效的 `{ id, name, description, body, origin, revision }`。`origin` 为 `bundled`、`imported` 或 `user`；只有用户库文档带内容修订值，内置和导入文档的 `revision` 为 `null`。
- `saveDocument(draft, expectedRevision)` 只写用户库。`expectedRevision` 为 `null` 表示新建，目标 `<id>.md` 已存在时返回冲突，即使现有文件格式无效；以新 ID 新建可复制内置或导入文档，以仅存在于只读来源的 ID 新建会生成用户覆盖文档。
- 更新必须传入当前用户文件的内容修订值；外部编辑器已改动文件、文件消失或目标不是有效用户文档时返回冲突，不覆盖用户内容。保存先完整校验草稿，再在同目录写临时文件并原子替换，成功后才刷新目录快照并返回新修订值；失败不改变目录。保存文档不会改变会话开关或选择。
- `deleteDocument(id, expectedRevision)` 只删除用户库文件，必须携带当前内容修订值。删除与保存共用串行队列；目标消失、内容变化或不是有效用户文档时返回冲突，确认成功后立即刷新目录。它不会删除内置或导入文件，也不改变会话选择。
- 接口返回明确区分无效草稿、文档不存在与冲突的错误，人格正文不会写入斜杠命令或会话事件。

### 本地编辑接口

界面通过精确路径 `POST /meteo-persona/api/document` 调用上述操作，请求体为 JSON，动作为 `list`、`read`、`save` 或 `delete`，请求体上限为 1 MiB。`list` 不需要额外字段；`read` 携带 ID；`save` 携带草稿与期望修订值；`delete` 携带 ID 与用户文件修订值。成功返回 `{ ok: true, result }`，失败返回 `{ ok: false, error: { code, message } }`，并按无效请求、文档不存在和修订冲突区分状态码。

路由只注册在存在 `webServer` 的 Host 组合中，卸载插件时一并释放；没有 Web 服务的组合仍可提供会话人格选择与注入。路由显式要求已认证访问，由 DSH WebServer/Connection 统一执行认证和同源、跨站来源校验。Client 按页面基址使用相对地址请求，兼容反向代理前缀与桌面壳的同源转发；不另设令牌、CORS 放行或通用文件路径参数。

### 数据流与状态

- Host 插件依赖 DSH 的 `sessionProjections`、`commands`、`systemPrompt` 与 `agents`。`subagents` 用于解析本地子代理归属，`webServer` 用于注册本地编辑路由；两者均为可选服务。普通会话不依赖子代理服务。
- 补丁不覆写预设的 `persona` 行，也不向预设插入人格段。组件在 `agent.ctx`（Agent 作用域，优先级高于预设作用域）注册 `deployment:persona-prefix` 段，且只在开关开启、预设受支持、当前解析得到文档时注册；关闭、没有可用文档或预设不受支持时释放注册，让预设原本的 `persona.prefix` 自动生效，不使用硬编码回退文案，也不设置 `complete`。运行时注入与文档接口共用同一目录解析规则，Client 用同一优先级从即时读取的列表推导实际生效项与缺失项。
- 开关操作通过内置远程命令入口执行 `/coreutils-persona`，写入标准 `command/run` 与 `command/done` 会话事件，不新增自定义事件类型。
- 会话投影 `coreutilsPersona` 使用纯函数 reducer 维护 `{ preset, enabled, selectedPersonaId, pending }`。初始状态为开启且 `selectedPersonaId: null`，表示跟随库默认选择；只有配对命令以 `success` 结束才应用参数，并折叠 `agent-preset/selected` 跟踪当前预设。`stateVersion` 为 `4`，重启、resume 与 fork 可从会话日志重建；旧的投影检查点会被丢弃并重放，不需要迁移会话文件。Zod schema 校验状态与 wire 视图。
- 投影通过 `wire.view` 只向 Client 推送纯会话状态 `{ preset, supported, enabled, selectedPersonaId }`，不读取目录快照；全局人格列表与文档正文都不进入会话事件或投影。Client 通过 `useProjection('coreutilsPersona')` 读取会话状态，并通过本地接口获取人格列表、推导 `effectivePersonaId` 与 `missingPersonaId`，因此保存、删除或外部写入用户目录后无需等待会话事件即可刷新界面。列表请求失败时保留已有列表，首次加载失败时显示重试；命令失败通过菜单宿主的 `reportFailure` 提示。
- Host 在 `agent/created` 时将普通会话绑定到自身，在本地 `subagent/start` 发布时通过 `subagents.rootOf` 将子代理实例绑定到根。热加载时补绑已发布的实例。绑定不复制命令，也不改写子会话投影或日志。
- `sessionProjections.onChanged` 通知根人格变化时，Host 同步同树的覆盖注册；子代理预设变化只检查自身，目录变化检查所有已绑定实例。关闭人格只释放覆盖，保留绑定；`agent/disposed` 解除绑定，插件卸载时释放全部覆盖、订阅和目录监听。

## 安装

**从源码安装前**，使用 Node.js 24 和 npm，在仓库根目录执行：

```bash
npm ci --ignore-scripts --legacy-peer-deps
npm run build
```

确认 `dist/client.js` 已生成。Git 不跟踪该文件；不能假设 Git 安装会执行构建。推荐使用已构建的本地目录或包含该产物的发行包。修改 Client 源码或界面文案后要重新构建。已打包的发行物无需在安装时构建。

本包通过 `package.json` 的 `dsh.bundle.patch` 声明补丁，可选择以下安装入口：

- **桌面版 / Web 界面**：侧栏「插件」页 → 安装，填入安装 spec。
- **Agent 工具**：调用 `plugin_manager` 的 `install_bundle`。
- **CLI**：`dsh plugin add <spec>`；指定 profile 使用 `dsh plugin --profile <name> add <spec>`。

| 形式 | 示例 |
| --- | --- |
| 本地目录（绝对路径） | `D:\github\dsh-meteo-plugin-kit` |
| GitHub 仓库 | `github:fqscfqj/dsh-meteo-plugin-kit` |
| Git URL | `git+https://github.com/fqscfqj/dsh-meteo-plugin-kit.git` |

安装作用于整个 profile，增强审阅默认开启。`plugin_manager` 操作需要 `danger-full-access` 权限或当次审批。不要同时启用旧包和本包，以免重复挂载。

本地目录通过 pnpm `link:` 接入，GitHub 或 Git URL 使用复制安装。DSH 提供宿主 peer。请查看插件管理器的应用结果与警告，按提示完成生效步骤；已有安装重复添加同一来源不等于应用更新。本地链接的补丁改变后，需让 DSH 重新组合配置。用新会话核对目标预设的 `/plan` 审阅卡和人格菜单。

在提供 Bash 的会话中验证：

```bash
echo "$DSH_COREUTILS_BASH"; command -v ls; ls --version
```

预期输出 `DSH_COREUTILS_BASH=1`、Coreutils 目录下的 `ls`，以及 `ls (uutils coreutils) …` 版本行。

## 名称与稳定协议

包名、公开子路径、本插件拥有的补丁行标识与 Client 模块标识保持 `dsh-meteo-plugin-kit` 或 `meteo-*`；界面显示标题与简介由根目录和组件目录下的 `locale/*.json` 提供。版本 `2.0.1` 使用新的模块入口，不保留旧包名或旧子路径别名。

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
npm pack --dry-run               # 核对 Client 产物、Host 模块、补丁和双语资源
npm run test:runtime             # 运行时解析与真实 Bash / Coreutils 执行
npm run test:pwsh                # 原生 PowerShell 可用性自检
node scripts/probe.mjs           # 在受控 PATH 下探测 Bash 与 Coreutils
```

## Windows 注意事项

Bash 命令使用 Bash 语法及 Git Bash/MSYS2 的路径约定。Microsoft Coreutils 遵循 Windows 的 ACL 与进程语义，不要假设 POSIX 信号、`/dev/null`、Unix 权限以及所有 GNU 工具的行为与 Linux 完全一致。

## 兼容性

`package.json` 声明 `engines.dsh: ^0.4.0-rc.1`、Cordis `~4.3.0`，Plan、LLM 和 UserQuestions 的宿主 peer 为 `^0.4.0-rc.1`。增强审阅针对 DSH Desktop `0.4.0-rc.1` 的 Web Client。组件只读该版本控制器内部的 `exitTool` 注册表核对工具身份，无法确认时保留原生审阅。版本范围不等于所有版本都经过验证。

预设补丁整行替换内置预设的 `config`，调整 Shell、计划审阅和 `ptc` 的 `tool-fs-search` 行。预设 `order` 与上游阵容一致（standard 1、chat 2、ptc 3、minimal 4、cordis 5），不覆盖 `chat`。DSH 预设结构变化时需要同步更新 [cordis.patch.yml](cordis.patch.yml)。

## 开发

实现与测试按组件分组。`npm test` 和 `npm pack --dry-run` 会先构建同一个 Client 产物，请串行运行。补丁测试核对发行默认值，运行时各预设应为 `native`。

- `tests/bash/unit.test.mjs`、`tests/bash/runtime-smoke.mjs`、`tests/bash/pwsh-smoke.mjs` — Bash 运行时解析、参数行为、真实执行与原生 PowerShell 可用性。
- `tests/ptc/schema.test.mjs`、`tests/ptc/grep.test.mjs` — 外部 JSON Schema 归一化、字面量转义、参数互斥与正则兼容。
- `tests/ptc/runtime-smoke.mjs` — 在 DSH 桌面版的 Bash 中执行 `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/ptc/runtime-smoke.mjs`，通过独立的 `run_code` 和实际 ripgrep 验证搜索，无需修改 profile。
- `tests/persona/persona.test.mjs` — 人格文件解析、目录覆盖与热刷新、命令与投影折叠、Agent 作用域覆盖生命周期、插件装配与监听清理。
- `tests/plan/*.test.mjs` — 双题协议、Markdown 源码定位、GFM 渲染结构、投递失效、草稿隔离及回执投影。
- `tests/plan/runtime-smoke.mjs` — 在 DSH Desktop 的 Bash 执行 `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/plan/runtime-smoke.mjs`。独立 Cordis Context 使用宿主控制器与工具流水线验证 `standard`、`cordis`、`ptc`，以替身提供 Agent、会话和答复端。真实 Gateway、多端权限、界面与预设切换需在安装后单独验收。
- `tests/assembly/bundle.test.mjs`、`tests/assembly/patch.test.mjs` — 包清单、公开入口、组件导入边界、Client 契约、显示资源和补丁结构。
- `scripts/probe.mjs` — 在受控 PATH 下探测 Bash 与 Coreutils。
- `scripts/load-installed.mjs` — 使用 `DSH_PROFILE_DIR` 从已安装 profile 加载 Bash 执行器入口。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
