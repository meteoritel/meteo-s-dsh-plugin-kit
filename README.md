# meteo的插件库

[简体中文](README.md) | [English](README.en.md)

`dsh-meteo-plugin-kit` 是一个 DeepSeek Harness（DSH）Bundle，提供 Windows Coreutils Bash、按会话权限调整的工具声明、PTC 工具修复、会话人格提示词和 [Markdown 计划文件审阅](#plan-review)。各组件共享包清单和补丁，无需分别安装。`standard`、`cordis` 和 `ptc` 预设默认启用增强计划审阅。

## 架构

| 组件 | 职责 | DSH 入口 |
| --- | --- | --- |
| Coreutils Bash 终端 | 解析 Git Bash、MSYS2 与 Microsoft Coreutils，提供一次性沙箱执行器和持久终端后端，并把 Bash 能力注入受支持预设；官方 PowerShell 保持可用。 | `dsh-meteo-plugin-kit/bash/executor`、`dsh-meteo-plugin-kit/bash/terminal` |
| 工具声明与 PTC 修复 | 按会话权限调整工具声明，归一化外部工具的 JSON Schema，为 PTC 提供分步示例、读取范围说明和字面量搜索。 | `dsh-meteo-plugin-kit/native/registry`、`dsh-meteo-plugin-kit/ptc`、`dsh-meteo-plugin-kit/ptc/registry`、`dsh-meteo-plugin-kit/ptc/fs`、`dsh-meteo-plugin-kit/ptc/search` |
| 人格提示词 | 管理人格文件、会话开关、命令、系统提示词覆盖与模型菜单面板。 | `dsh-meteo-plugin-kit/persona` |
| 计划文件审阅 | 把会话计划保存为 Host 上可反复编辑的 Markdown 文件，提供会话尾部计划卡片、右侧审阅 Tab、段评和固定批准版本执行。 | `dsh-meteo-plugin-kit/plan`、`dsh-meteo-plugin-kit/plan/api` |

```text
dsh-meteo-plugin-kit/
├── package.json                 包身份、公开入口与发布内容
├── kit.manifest.mjs             组件导出、客户端聚合与补丁装配的单一清单
├── cordis.patch.yml             由装配脚本生成的 DSH 挂载声明
├── assembly/                    上游预设基线、计划提示词模板与补丁渲染器
├── client/anchor.js             包级裸入口 Client 发现锚点
├── dist/client.js               构建生成的 Web 入口
├── shared/                      单向被依赖的薄共享内核（路径、原子文件、HTTP、客户端样式/可见性）
├── components/
│   ├── bash/                    执行器、终端后端、运行时解析与显示文案
│   ├── tools/                   原生与 PTC 注册表、会话权限裁剪、schema 归一化、读取与搜索适配
│   ├── persona/                 Host、协议常量、客户端模块化面板/编辑器、双语字典与内置人格
│   └── plan/                    计划文件存储、Cordis 动作桥接、会话投影、动作端点与客户端审阅
├── tests/                       按组件、共享内核与装配契约组织的单元与宿主冒烟测试
├── locale/                      插件库的显示标题与简介
└── scripts/                     构建、测试发现、上游预设漂移检测与运行时探测脚本
```

`kit.manifest.mjs` 与 `assembly/` 是装配源，`cordis.patch.yml` 由 `npm run build` 生成。Bash 在预设的 Shell 隔离组中挂载，Plan 在各预设的 `planning` 隔离组中原生控制器之后挂载增强实现并通过 Cordis 内部服务与根作用域的 `meteo-plan-api` 通信。工具 schema 归一化与 Persona 挂载在根作用域。`standard` 和 `cordis` 各自挂载原生工具注册表，`ptc` 单独挂载 `run_code`、读取和搜索适配器。

业务组件之间没有直接导入，仅允许单向依赖 `shared/`。Bash 通过 DSH 注册执行器和工具，Tools 调整共享工具注册表中的定义，Persona 向 Agent 作用域注册提示词段，Plan 通过会话投影、工具注册、计划控制器、Cordis 桥接服务与认证 Web 路由工作。Tools 可能处理到 `bash` 的工具定义，但数据经过 DSH 注册表传递，不是模块依赖。

DSH 从裸包名挂载的活动行发现 Client 产物。包根入口 `client/anchor.js` 以 `group: true` 和空 `config` 挂载，只负责加载，不承载业务。`dsh-meteo-plugin-kit/client` 指向 `dist/client.js`，构建脚本根据 `kit.manifest.mjs` 自动聚合 Persona 和 Plan 客户端安装器。Persona 的 Host 入口是独立的 `meteo-persona` 行。

根 `locale/*.json` 提供插件库的标题与简介。各模块的 `locale` 子路径导出双语元数据；`./persona/locale/*.json` 与 `./plan/locale/*.json` 同时包含对应客户端界面文案。插件详情页的组件区只列顶层插入行，预设内的审阅开关不在这里。

<a id="plan-review"></a>
## Markdown 计划文件审阅

### 按预设切换或回退

`meteo-plan` 默认在 `preset-standard`、`preset-cordis` 和 `preset-ptc` 中以 `mode: enhanced` 挂载。如需按预设关闭增强审阅，在 [cordis.patch.yml](cordis.patch.yml) 中沿 `config.plugins` 找到 `planning` 组，把目标预设的 `config.mode` 从 `enhanced` 改为 `native`。以下是启用时的形态，不是独立补丁：

```yaml
- id: meteo-plan
  name: dsh-meteo-plugin-kit/plan
  config:
    mode: enhanced
```

- 这是 Host 预设配置，不是浏览器开关。覆盖预设会替换整份 `config`，请保留其余插件、原生控制器、隔离组和 YAML 锚点。`minimal` 和 `chat` 不挂载此组件。
- `mode: enhanced` 保留原生 `plan-mode` 控制器提供计划模式事件、命令和空闲退出；增强实现覆盖 `plan:policy` 与 `plan:status` 提示词，隐藏 `exit_plan_mode`，提供专用文件工具、会话投影 `meteoPlanFile`、认证动作端点和客户端计划卡片/侧栏 Tab。`mode: native` 不注册这些增强能力，沿用原生 `exit_plan_mode` 单题阻塞审阅与原生计划卡片；如需回退，改回 `native` 后让 DSH 应用完整 Bundle 配置，并用目标预设新建会话确认原生流程。已有会话保留其日志与已发送意见，原生模式不读取增强计划文件。
- `enhanced` 通过 Agent 作用域工具限制屏蔽原生退出工具，并依靠提示词约束模型只使用 `plan_file_write`、`plan_file_edit` 修改计划。通用工作区文件工具仍受 DSH 沙箱与权限控制，增强计划不承诺全局强制只读。

### 计划文件、编辑与提交

1. 用 `/plan <任务>` 或 `/计划` 进入规划；模型通过 `plan_file_write`（首次创建时 `expectedRevision: null`，之后整份替换需当前摘要）、`plan_file_edit`（对同一基线做唯一匹配且互不重叠的原子替换）、`plan_file_read` 和 `plan_file_submit` 操作一份 Host 上的 Markdown 文件。工具不接收路径或文件名，由 Host 根据当前会话与 `planId` 映射。
2. 计划产物位于 `<DSH_HOME>/data/dsh-meteo-plugin-kit/plans/<sessionId>/<planId>/`，默认 `~/.dsh/data/dsh-meteo-plugin-kit/plans/`，设置 `DSH_HOME` 时随之变化。目录内 `plan.md` 是可编辑正文，`plan.meta.json` 是可重建的标题/摘要缓存，`plan.comments.json` 保存段评与整体意见，`pins/<revision>.md` 保存批准时的不可变快照。正文使用规范化 LF 文本，`revision` 为规范化内容的 SHA-256，正文上限 256 KiB；写入先写同目录临时文件再原子提交，提交前复核基线摘要。
3. 提交要求正文以非空的 `#` 标题开头并匹配当前磁盘摘要；`plan_file_submit` 只封存当前版本并结束本轮，不代表批准。成功提交后 Agent 回到空闲，再由原生计划控制器退出计划模式，卡片才进入待审批。PTC 中的嵌套提交仅在外部 `run_code` 程序成功结束后生效；同一程序在提交后的后续工具调用会被拦截，失败或未捕获的提交不会形成待审批状态。
4. 文件缺失、不可读、非法 UTF-8、超限、基准摘要过期、批注文件或批准快照损坏都会返回明确错误。Host 为每次计划操作按会话串行加锁；外部编辑器没有参与该锁，Host 在提交前重读摘要并在动作前重新读取磁盘，因此能发现已发生的变化，但不能阻止外部进程在最后复核与提交之间改写文件。

### 审阅、批注与决定

1. 待审批时，计划卡片出现在提交计划的那轮对话末尾，显示计划标题、「计划 · Markdown」和「打开」。点击「打开」进入右侧审阅 Tab，已打开时复用同一 Tab。批准后卡片留在原轮次，随消息滚动；即使在同一会话开始新计划，也可以从旧卡片只读查看当时批准的版本。「打回重写」会移除待审批卡片，修订再次提交后在新一轮末尾显示。待审批卡片与 Tab 共享客户端状态。Tab 提供 GFM 预览（含 GitHub Alerts 提示框）和源码视图；顶部工具区提供视图切换、审阅记录、复制路径与刷新，底部「打回重写 / 执行」操作栏位于左侧。预览拦截不安全的链接协议；鼠标划选任意文字或跨段内容后在浮层中输入并提交段评，点击气泡或高亮文字可将焦点移到对应批注。
2. 选中文字后在浮层中输入并提交段评，宿主按版本保存至 `plan.comments.json`。每批最多 32 条，每条批注与整体意见各限 2,000 个 UTF-16 单元，含定位信息的反馈限 48 KiB；空白批注、重复批注 ID 和未知孤立批注会被拒绝。外部编辑导致原文变化时，Host 先按唯一引文或精确上下文重定位；引用已被改写或出现歧义时标记为孤立，保留原引用与正文，需重新绑定到当前选区或删除，显式批准与打回要求先处理孤立批注。隐式批准仍会带上孤立批注并标明状态。
3. 未保存的批注、整体意见与摘录只保留在当前页面的内存中；全部审阅组件卸载或页面重载后会丢失。保存按防抖顺序提交，批注增删立即保存，输入未保存时禁止执行或打回。批注保存冲突（409）会保留本地草稿；若磁盘摘要已更新，草稿会按新版正文重新定位并显示对照，需确认覆盖或放弃；覆盖保存使用最新版本继续 CAS。保存失败或投递结果未知时保留草稿，不把它计入 Host 已保存数量。
4. 待审批且会话空闲时，所有者可点击「执行」或「打回重写」；同一页面内决定请求使用稳定 `requestId`，重试复用，重复请求返回同一结果。Agent 正在运行、计划或批注版本已变、存在未保存内容或文件不可读时不会执行动作。普通用户文本在待审批状态下会触发隐式批准：Host 在 `agent/pre-step` 中读取并固定当前磁盘正文和 Host 已保存意见，在原始用户消息前插入结构化批准通知，再进入下一步执行；消息原文、附件和后续文本保持不变。只有含非空文本的普通用户消息触发；命令记录、插件/模式通知、仅附件消息、子代理消息和自动退出提示不触发。按钮与普通文本竞速时，运行中的显式请求会被拒绝，已经入队的显式决定会被投影去重。
5. 「执行」或隐式批准先在锁内读取当前磁盘版本并写入 `pins/<revision>.md`，随后才把批准决定入队并通过 `agent.steer` 唤醒；投影在决定实际准入会话日志后进入执行中。执行期间 `plan_file_read` 返回固定快照，写、改、提交工具不可用；批准后外部继续修改 `plan.md` 不会改变执行内容，界面会显示磁盘已偏离批准版本。执行轮次以任意原因结束后状态为「执行已结束」，不代表执行成功。
6. 「打回重写」重新进入计划模式并排队修订决定；可带已保存的批注与整体意见，也可无意见发送通用重写要求。修订通知准入后进入「正在修订」，模型先读取最新文件并在同一计划上增量编辑，再提交回待审批；旧批次被归档，不再作为新版本的活动批注。已有待审批产物时手动重新进入计划模式会撤销待审批并继续编辑同一文件；手动 `/plan off` 进入「已撤回」，不算批准。批准执行结束或旧周期被新周期取代后，新进入计划模式会创建新的 `planId`，旧目录只读保留。

### 隐私与导出

计划正文、批注、元数据与批准快照保存在 Host 的 DSH 数据目录，不写入工作区文件树或 Git 状态。会话日志仍会记录模型工具调用参数与结果（包括 `plan_file_write` 的正文和 `plan_file_edit` 的替换文本）；发送后的批注、整体意见和决定通知会写入会话日志并对有权读者可见，准入后进入模型上下文。未发送的本地草稿只在当前页面内存中，不跨设备、标签页重开或分叉会话同步。计划目录不随普通会话导出或删除，也不会自动同步到其他机器；需要迁移会话时请连同 Host 计划目录一并处理。增强客户端不注册旧 Composer 接管，也不迁移旧 IndexedDB 草稿。

### 手工验收

安装并应用更新后，用目标预设新建会话：执行 `/plan` 并观察模型写入同一计划文件、多次编辑、提交后在该轮尾部出现计划卡片，位置与宿主计划文档卡片一致；点击「打开」进入右侧 Tab，确认顶部工具区与底部操作栏精简、无免责声明式说明；添加段评确认高亮与输入浮层；点击「复制路径」后用外部编辑器修改该路径并刷新，检查正文更新和批注重定位；确认「打回重写」后卡片消失，修订再次提交后在新一轮末尾重新出现。点击「执行」，确认卡片随新消息上移，执行结束和再次开启计划后仍能滚回原轮次查看批准快照，不能重复审批。再测试待审批时发送普通文本与按钮执行的竞态、批准后继续手改磁盘，以及 `mode: native` 会话的原生单题审阅。真实模型、Gateway、完整界面交互与重启恢复需在安装后按这些路径验收。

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

## 工具声明与会话权限

完全权限（`danger-full-access`）下，模型看到的工具声明隐藏 `sandbox_permissions`、`justification` 和仅用于提权的说明。普通调用省略这两个参数，不要用空理由占位。业务参数、必填项、运行时支持的 `timeoutMs`、主机策略添加的 `host` 和沙箱错误处理说明保留。

- **标准模式 `standard` 和创造模式 `cordis`**：只裁剪当前会话可见、两个字段均与 DSH 同一组标准提权定义完全匹配的原生工具，包括 `bash`、`pwsh`、`write`、`edit`、`apply_patch` 和可见时的 `cua_run_code`。`cua_run_code` 是独立程序入口。第三方工具自定义的同名业务参数不受影响。
- **PTC 模式 `ptc`**：仍只有 `run_code` 可直接调用，`code` 和 `description` 必填。`@deepseek-ai/dsh-tool-registry-ptc` 提供程序内工具 SDK、恢复提醒和嵌套调用权限检查。
- **聊天模式 `chat` 和极简模式 `minimal`**：不挂载该原生注册表，保留各自的工具限制和持久 Shell 配置。

注册表按 `sandboxPolicy.resolve({ session })` 返回的有效文件权限选择声明。切换权限后，下一步按新权限生成声明，同一预设的其他会话不受影响。只读（`read-only`）和工作区可写（`workspace-write`）保留原始权限字段与提权提示，即使审批已关闭。PTC 在这些会话中也会重排 Node 执行说明。没有会话或策略服务时，根入口沿用原定义。

裁剪只改变模型看到的声明，不改写调用参数。模型若仍提交未声明的字段，DSH 会按原有规则校验、审批和执行，仍可能拒绝参数配对错误或理由为空的调用。

## PTC 工具

### 在 run_code 中调用工具

`code` 是程序字符串，`description` 是非空摘要。Node `scoped-repl` 的说明将语法、输出和清理放在前面，再说明文本构造、跨调用状态、环境与恢复。使用顶层 `await`，通过 `inspect` 展示结果。SDK 只为当步可见、参数兼容的工具生成示例。未设置的可选字段直接省略，显式传入 `undefined` 不符合无损 JSON 要求。

独立只读调用可以并发；有依赖或会改变状态的操作按顺序等待。逐项展示原始结果可保留路径、行号和续读提示：

```js
const results = await Promise.all([
  tools.read({ file_path: 'package.json', limit: 1 }),
  tools.read({ file_path: 'README.md', limit: 1 }),
])
inspect(...results)
```

`dsh-meteo-plugin-kit/ptc/fs` 只调整 `read` 的参数说明。`offset` 和 `limit` 均为正整数，`offset` 默认从第 1 行开始，`limit` 的默认值和上限均为宿主配置的 `readLimit`。字节上限可能提前截断输出，续读时使用返回的 `offset` 提示或最后一行行号加一。

写入正文或补丁时，先用逐行字符串数组 `.join('\n')` 构造 `content` 或 `input`，再传给工具。工具调用失败会抛出 `ToolCallError`；Bash 命令非零退出则需检查 `foreground` 结果的 `exitCode`、`stdout` 和 `stderr`。`background` 和 `promoted` 结果通过 `jobId` 跟进。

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

frontmatter 只接受扁平 `key: value` 字段，`id` 匹配 `[a-z0-9-]+`，`name` 必填非空，名称与说明写在单行字段中，JSON 转义字符（包括 `\n`）会在读写时保持原样；正文去除首尾空白后必须非空。用户库只接受 `schema_version: 1` 与已知字段，ID 必须与 `<id>.md` 文件名一致；不支持的文件版本、格式错误或文件名不匹配的文件会记录具体路径并跳过，不会被自动改写。包内与导入的作者文件允许省略 `schema_version` 和 `id`，省略 ID 时取文件名去扩展名，但旧用户库文件同样需要显式版本。目录由 `fs.watch` 监听并以防抖方式原子刷新内存快照；单个非法文件不影响其余文件。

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

本地目录通过 pnpm `link:` 接入，GitHub 或 Git URL 使用复制安装。DSH 提供宿主 peer。请查看插件管理器的应用结果与警告，按提示完成生效步骤；已有安装重复添加同一来源不等于应用更新。本地链接的补丁改变后，需让 DSH 重新组合配置。用新会话核对目标预设的计划文件卡片、审阅 Tab 和人格菜单。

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
npm run build                    # 生成 cordis.patch.yml 并构建 dist/client.js
npm test                         # 自动发现并运行全部组件、共享内核与装配契约测试
npm pack --dry-run               # 核对 Client 产物、Host 模块、补丁和双语资源
npm run test:runtime             # 运行时解析与真实 Bash / Coreutils 执行
npm run test:pwsh                # 原生 PowerShell 可用性自检
npm run test:smoke               # 在 DSH Desktop 环境下运行全部宿主冒烟测试
npm run check:upstream           # 对照本机 DSH 安装包检查上游预设基线漂移
node scripts/probe.mjs           # 在受控 PATH 下探测 Bash 与 Coreutils
```

## Windows 注意事项

Bash 命令使用 Bash 语法及 Git Bash/MSYS2 的路径约定。Microsoft Coreutils 遵循 Windows 的 ACL 与进程语义，不要假设 POSIX 信号、`/dev/null`、Unix 权限以及所有 GNU 工具的行为与 Linux 完全一致。

## 兼容性

`package.json` 声明 `engines.dsh: ^0.4.0-rc.1`、Cordis `~4.3.0`；Plan、LLM、Scope、工具与 Shell 等宿主 peer 范围以该清单为准。增强审阅针对 DSH Desktop `0.4.0-rc.1` 的 Web Client，使用原生 `planMode` 控制器、作用域工具限制、`sessionProjections`、`agent/pre-step`、`agent/status` 与认证 `webServer` 路由。声明的版本范围不等于所有版本都经过验证。

预设补丁替换内置预设的完整 `config`，调整 Shell、计划审阅、工具注册表及 PTC 读取和搜索。预设 `order` 与上游阵容一致（standard 1、chat 2、ptc 3、minimal 4、cordis 5），不覆盖 `chat`。DSH 预设结构变化时需要同步更新 [cordis.patch.yml](cordis.patch.yml)。PowerShell 和程序入口的提权说明按 DSH Desktop `0.4.0-rc.1` 的完整文案片段匹配。PTC 只重排可识别的 Node 说明、改写可识别的 SDK 前言；匹配失败时保留对应原文，权限裁剪仍独立生效。升级后请运行原生和 PTC 冒烟测试核对文案、签名与参数。

## 开发

实现与测试按组件分组。`npm test` 和 `npm pack --dry-run` 会先构建同一个 Client 产物，请串行运行。补丁测试按发行默认配置检查预设挂载位置。

- `tests/bash/unit.test.mjs`、`tests/bash/runtime-smoke.mjs`、`tests/bash/pwsh-smoke.mjs` — Bash 运行时解析、参数行为、真实执行与原生 PowerShell 可用性。
- `tests/native/registry.test.mjs` — 验证会话隔离、完整字段对匹配、定义身份、动态注册和撤销。
- `tests/native/runtime-smoke.mjs` — 在 DSH Desktop 的 Bash 中执行 `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/native/runtime-smoke.mjs`。用内存会话对照宿主组装的原生声明，验证权限切换与恢复、工具可见性、主机参数、实际 Bash 调用、参数校验、守卫与审批。通过 DSH 具名程序注册表验证 `cua_run_code` 的声明，不操作桌面。
- `tests/ptc/schema.test.mjs`、`tests/ptc/grep.test.mjs` — `run_code` 声明的会话隔离、外部 JSON Schema 归一化、字面量转义、参数互斥与正则兼容。
- `tests/ptc/runtime-smoke.mjs` — 在 DSH Desktop 的 Bash 中执行 `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/ptc/runtime-smoke.mjs`。独立 Cordis 上下文使用内存会话对照原生声明和 SDK，验证权限切换、参数校验、无审批服务时的拒绝、主机参数、恢复提醒、嵌套守卫和实际 ripgrep 搜索，不修改 profile，也不连接远端主机。
- `tests/shared/shared.test.mjs` — 薄共享内核路径、异步原子写与串行锁、统一 HTTP 端点鉴权/信封与客户端辅助原语。
- `tests/persona/persona.test.mjs`、`tests/persona/client-store.test.mjs` — 人格文件解析、目录覆盖与热刷新、命令与投影折叠、Agent 作用域覆盖生命周期、owner 鉴权、插件装配与客户端状态管理。
- `tests/plan/*.test.mjs` — 计划文件与批注的原子持久化、摘要与并发锁、分叉复制隔离、锚点定位与重定位、GFM 渲染与浮层交互、`meteoPlanFile` 投影（日志往返、收件箱 claim/取消、PTC 外层结果、手动进退与新周期）以及客户端共享 store（延迟保存、并发输入、409 重锚、稳定 `requestId`、过期响应与释放）。
- `tests/plan/runtime-smoke.mjs` — 在 DSH Desktop 的 Bash 执行 `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" tests/plan/runtime-smoke.mjs`。独立 Cordis Context 使用宿主控制器与工具流水线验证 `standard`、`cordis`、`ptc`：原生与增强工具/提示隔离、Cordis 动作桥接生命周期、同程序连续写改提交、失败退出重试、HTTP 审阅与幂等、外部修改后的摘要与快照、隐式批准边界、孤立批注、按钮与文本竞态及 `steer` 失败恢复；Agent、会话、投影注册、HTTP 传输与恢复使用测试替身。真实 Gateway、多端权限、完整界面与重启恢复需在安装后单独验收。
- `tests/assembly/bundle.test.mjs`、`tests/assembly/patch.test.mjs`、`tests/assembly/patch-host-smoke.mjs` — 清单与包导出对齐、单向依赖边界、双语词典校验、补丁生成一致性与真实 DSH 宿主 `applyPatches` 验证。
- `scripts/probe.mjs` — 在受控 PATH 下探测 Bash 与 Coreutils。
- `scripts/load-installed.mjs` — 使用 `DSH_PROFILE_DIR` 从已安装 profile 遍历验证全部 Host 导出入口。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
