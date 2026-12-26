# Coreutils Bash for DeepSeek Harness

[简体中文](README.md) | [English](README.en.md)

这个 Bundle 将 DeepSeek Harness（DSH）在 Windows 上的 Bash 工具切换为由 Microsoft Coreutils 支持的原生 Bash，同时保留官方 PowerShell 能力。标准/ptc/cordis 预设同时提供一次性 `bash` 与 `pwsh`；minimal 预设同时提供持久 Bash 与持久 PowerShell。聊天预设不挂载任何 Shell 工具，本 Bundle 不改动它。

## 工作原理

Bundle 通过一份 [cordis.patch.yml](cordis.patch.yml) 补丁层接入 DSH 的标准组合流程：

- 保留根组合中的 `pwsh-sandbox` 执行器（`@deepseek-ai/dsh-pwsh-sandbox`），供 permission-presets 使用；每个可执行 Agent 预设再建立两个互不共享 `ctx.shell` 的隔离组：官方 `pwsh-sandbox` + `tool-pwsh`，以及本包的 `coreutils-bash-sandbox` + `tool-bash`。这样 Bash 和 PowerShell 各自保留完整的沙箱、审批与工具语义，不会因为两个 provider 注册在同一作用域而冲突。
- 重写 `standard`、`ptc`、`cordis`、`minimal` 四个内置预设的 Shell 行：前三者同时启用 `tool-bash` 与官方 `tool-pwsh`，minimal 同时启用持久 Bash 与官方 `tool-pwsh-persistent`；Bash 与 PowerShell 分别位于独立的 `shell`/`terminals` 隔离域。
- 向持久终端组（`optional-persistent-terminals`，来自官方终端 Bundle）注册 `coreutils-bash` 后端；该 Bundle 未启用时此插入被跳过并给出警告，不影响其余功能。
- 只有 Bash 子进程的 `PATH` 最前面会加上 Coreutils 命令目录和 bash 所在目录，并设置 `DSH_COREUTILS_BASH=1`、`DSH_COREUTILS_BIN`；原生 pwsh 的命令解析环境不受影响。
- 在根作用域插入 `coreutils-tool-schema-guard` 组件，监听 `tools/change`，把 MCP 等外部工具中不在 DSH 受支持 JSON Schema 子集内的 `parameters` 归一化，避免 PTC 的 SDK 生成把整份参数类型退化为 `unknown`。

Harness 现有的沙箱模式、审批流程、超时预算、输出限制、取消机制和进程清理均保持生效。

## 工具 schema 归一化

插件挂载 `dsh-coreutils-bash/tool-schema-guard`，在根作用域通过 `ctx.tools.getAll()` 读取当前可见的工具定义，并在 `tools/change` 后重新检查。只有 `assertSupportedJsonSchema` 拒绝的 `parameters` 会被重写；合法的 schema 保持原样。读取列表或处理单项定义失败时记录警告并跳过，不向 `tools/change` 事件抛出异常。

归一化器对外部 JSON Schema 的处理：

- 解析本地 `$ref`/`$defs`/`definitions`，带循环保护；
- 合并 `allOf` 对象结构，把 `anyOf`、类型数组与 OpenAPI `nullable` 映射为 `oneOf` 联合类型；
- 把数组元组 `items`/`prefixItems` 映射为联合元素类型，`required` 中缺失声明的属性会补成无约束属性；
- 保留 `type`、`properties`、`required`、`items`、`enum`、`const`，以及 `description`/`title`/`default`/`examples` 注解；
- 丢弃受支持子集无法表达的约束，例如 `$schema`、`minimum`/`maximum`、`exclusiveMinimum`、`minItems`/`maxItems`、`pattern`、`format`、`multipleOf`、`uniqueItems`。

组件处理根作用域无参 `ctx.tools.getAll()` 返回的定义及其 `origin` 链（MCP 等根作用域注册的工具由此覆盖）。按 DSH 根注册表契约，无参 `getAll()` 只返回当前未绑定作用域所选根注册表的条目，PTC 根注册表只返回程序入口 `run_code`；因此各 preset 或 Agent 根注册表内部绑定、但未出现在该视角中的工具定义不在覆盖范围内。被归一化丢弃的约束不再出现在已处理定义的模型可见 schema 中。

MCP 工具的 `outputSchema` 在工具定义到达插件之前已由 `@deepseek-ai/dsh-mcp-client` 按同一子集过滤；超出子集的部分被丢弃为 `{}`，插件层无法恢复原始 `outputSchema`。因此这类工具的 PTC 输出类型中 `structuredContent` 仍为 `JsonValue`，恢复它需要 DSH 上游保留原始输出 schema。

## 前置要求

- Windows（本 Bundle 只在 Windows 上有意义）。
- Git for Windows 或 MSYS2，提供 `bash.exe`。
- Microsoft Coreutils，可通过 `winget install Microsoft.Coreutils` 安装。
- 通过 CLI 标准流程安装时需要 `pnpm` 在 `PATH` 中。

Microsoft Coreutils 提供的是 `ls`、`cat`、`grep`、`find` 等原生 Windows 工具（基于 uutils），它并不是 Bash 解释器。因此本 Bundle 需要同时安装上述两个组件，并且绝不会静默回退到 PowerShell。

## 安装

本 Bundle 是标准的 DSH 第三方 Bundle（`package.json` 声明 `dsh.bundle.patch`），可通过 DSH 标准安装流程安装：

以下方式走同一条标准安装流程，效果一致：

- **桌面版 / Web 界面**：侧栏「插件」页 → 安装，填入安装 spec，一键完成。
- **Agent 工具**：让 Agent 调用 `plugin_manager` 的 `install_bundle`。
- **CLI**：`dsh plugin add <spec>`（指定 profile 用 `dsh plugin --profile <name> add <spec>`）。

推荐使用 GitHub 仓库 spec 安装，可直接获得最新发布版本。

支持的安装 spec：

| 形式 | 示例 |
| --- | --- |
| 本地目录（绝对路径） | `D:\github\dsh-coreutils-bash` |
| GitHub 仓库 | `github:fqscfqj/dsh-coreutils-bash` |
| Git URL | `git+https://github.com/fqscfqj/dsh-coreutils-bash.git` |

安装即默认启用。安装与启用会作用于该 profile 下的所有会话；`plugin_manager` 工具操作需要 `danger-full-access` 权限或当次审批。若依赖已存在（例如此前以 `link:` 方式手工接入），标准安装会报告 `already-installed`，先移除再安装即可走完整流程。

补充说明：

- 从本地目录安装时以 pnpm `link:` 方式接入，安装日志中的 peer dependencies WARN 属预期现象——这些 peer 由 DSH 运行时自身提供，不影响使用；GitHub / Git URL 安装为复制安装，不会出现该警告。
- 安装是 profile 级配置，已在运行的 DSH 实例需要重启（或新开会话）后才会加载新安装的 Bundle。

### 验证安装

在任意会话的 Bash 工具中执行：

```bash
echo "$DSH_COREUTILS_BASH"; command -v ls; ls --version
```

预期输出 `DSH_COREUTILS_BASH=1`、Coreutils 目录下的 `ls`，以及 `ls (uutils coreutils) …` 版本行。

## 配置

默认解析器会检查常见的 Git for Windows、MSYS2 和 Microsoft Coreutils 安装位置（`C:\Program Files\Git`、`C:\msys64`、`C:\Program Files\coreutils`、`%LOCALAPPDATA%\Programs\coreutils`、scoop 及 `PATH`）。Git 或 MSYS2 装在非标准位置时无需配置：解析器会从 `PATH` 中的 `…\Git\cmd`、`…\Git\bin`、`…\usr\bin` 等条目反推安装根目录并优先使用其中的 `bash.exe`。系统目录下的 `bash.exe`（WSL 启动器）不会被当作 Bash 解释器使用。如果安装位置无法从 `PATH` 推导，可以在插件行中覆盖以下字段：

### 执行器（`dsh-coreutils-bash/executor`）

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

### 终端后端（`dsh-coreutils-bash/terminal`）

除同样的 `bashPath` / `coreutilsPath` / `coreutilsBinPath` 覆盖外，还支持：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `backendType` | `coreutils-bash` | 注册到 `ctx.terminals` 的后端名 |
| `shellDialect` | `bash` | 仅支持 `bash` |
| `shellPath` / `shellArgs` | 由 runtime 推导 | 覆盖 shell 启动命令与参数 |
| `rows` / `cols` | `40` / `160` | PTY 初始尺寸 |
| `scrollbackLines` / `scrollbackMaxBytes` | `10000` / 4 MiB | 回滚缓冲 |
| `maxReadBytes` | `262144` | 单次读取上限（不得大于回滚字节上限） |
| `pollIntervalMs` / `exactProbeAfterMs` | `50` / `150` | 就绪轮询 |
| `idleSilenceMs` / `handoffGraceMs` | `3000` / `500` | 静默与交接宽限 |
| `promptTailGraceMs` | `0` | 提示符尾随容忍 |
| `timeoutMs` | `30000` | 启动就绪超时 |
| `disposeGraceMs` | `3000` | 关闭宽限 |

## 预设行为

- `standard`、`ptc` 和 `cordis` 同时提供一次性 `bash` 与 `pwsh`，每次调用都是新进程。
- `minimal` 同时提供持久 `bash` 与 `pwsh`：Bash 的 `cd`、`export`、函数和 PowerShell 的变量、函数、已导入模块各自保留；两者不共享当前目录或进程内状态。
- `chat` 不挂载任何 Shell 工具，本 Bundle 保持其上游声明不变。
- 官方持久终端 Bundle 仍保留 Windows 默认的 PowerShell `shell` 后端，本包只额外注册 `coreutils-bash`，没有替换它。

## 保留 PowerShell 能力

在 `pwsh` 工具中直接使用 PowerShell 语法，不经过 Bash 解析。例如，对象从创建、筛选到取属性都留在同一个 PowerShell 管道中：

```powershell
1, 2, 3 | ForEach-Object { [pscustomobject]@{ Value = $_; Double = $_ * 2 } } |
  Where-Object Double -gt 2 | Select-Object Value, Double | ConvertTo-Json -Compress
```

cmdlet、模块、Windows 路径、`$env:NAME`、注册表 provider 和 PowerShell 内的对象管道仍由原生 PowerShell 提供。本插件不把这些能力翻译成 Bash，也不重新实现 PowerShell 执行器。

边界与原生 DSH 一致：

- 一次性 `pwsh` 使用 `-NoProfile`，不会自动加载用户 profile；需要的模块应在命令中显式 `Import-Module`。跨调用状态使用 minimal 的持久 `pwsh` 或官方 PowerShell 持久终端。
- `read-only` 的 ConstrainedLanguage 限制 .NET 非核心类型、`Add-Type`、COM、反射等能力；workspace-write 或主机策略也可能限制操作。保留 pwsh 不会绕过沙箱或获得管理员权限。
- 跨 Bash/PowerShell 进程传递的是字节/文本，不是活对象；需要结构化结果时显式 `ConvertTo-Json`，回到 PowerShell后再 `ConvertFrom-Json`。
- 旧版或仅有 Bash 的会话仍可显式启动子进程：`pwsh.exe -NoLogo -NoProfile -NonInteractive -Command '$items = 1, 2, 3; $items | ForEach-Object { $_ * 2 }'`。外层单引号防止 Bash 展开 `$`；复杂脚本用 `-File` 加 Windows 路径或 UTF-16LE Base64 `-EncodedCommand`。子进程不保留 pwsh 状态，仍受父进程沙箱约束；遇到权限拒绝不要换 shell 重试。

默认继续使用 Bash 处理常规命令和 Coreutils；涉及 Windows 原生管理或 PowerShell 对象处理时使用 `pwsh`。无需取消本插件或在同一 shell provider 上切换方言。

## 故障排查

解析失败时，执行器会抛出包含以下内容的诊断信息：实际检查过的 `bash.exe` 候选路径、检查过的 Coreutils 命令目录、以及安装指引。遇到时：

1. 确认 `bash.exe` 可在 Git Bash/MSYS2 中直接运行。
2. 确认 Coreutils 命令目录中存在 `ls.exe`、`cat.exe`、`grep.exe`、`find.exe`。
3. 在插件行中显式设置 `bashPath`、`coreutilsPath` 或 `coreutilsBinPath`。

仓库自带两个自检脚本（需要 Node.js）：

```bash
node scripts/test-resolve.mjs   # 验证 runtime 解析与真实 bash 执行
node scripts/probe.mjs          # 在受控 PATH 下探测 bash + Coreutils 组合
```

## Windows 注意事项

Bash 命令使用 Bash 语法以及 Git Bash/MSYS2 的路径约定。Microsoft Coreutils 遵循 Windows 的 ACL 与进程语义，因此不要假设 POSIX 信号、`/dev/null`、Unix 权限以及所有 GNU 工具的行为与 Linux 上完全一致。

## 兼容性

`package.json` 通过 `engines.dsh` 声明兼容 `^0.4.0-alpha.1`，并将 `@deepseek-ai/dsh-bash-local`、`@deepseek-ai/dsh-bash-sandbox`、`@deepseek-ai/dsh-pwsh-sandbox`、`@deepseek-ai/dsh-tool-pwsh`、`@deepseek-ai/dsh-tool-pwsh-persistent`、`@deepseek-ai/dsh-sandbox`、`@deepseek-ai/dsh-terminal-bash`、`@deepseek-ai/dsh-tools` 的 peer 范围设为 `^0.4.0-alpha.1`（`@deepseek-ai/cordis` 为 `~4.2.2-alpha.3`，`@deepseek-ai/schemastery` 为 `^3.20.2-alpha.3`）。范围外的 DSH 版本会在安装或启动时被 `incompatible-version` 拒绝。执行器除继承沙箱执行逻辑外，覆写了命令 argv 与运行环境注入，并将 `program.executable` 指向解析后的 Bash 可执行文件路径。

预设补丁整行替换内置预设的 `config`，非 Shell 行与上游内置预设声明保持一致（保留 `progress-updates`、顶层 subagent 工具、`tool-skill` 配置和 `tool-plugin-market` 的上游开关策略），仅替换 Shell 相关行。补丁中的预设 `order` 与上游阵容一致（standard 1、chat 2、ptc 3、minimal 4、cordis 5），且不覆盖 `chat`。DSH 预设结构变化时需要同步更新 [cordis.patch.yml](cordis.patch.yml)。`scripts/parse-patch.mjs` 会校验必需条目、Shell 隔离组、计划模式锚点与 `order`，并拦截已从 DSH 移除的包引用（包括 workflow 工具包与旧 PTC 选择器）、`workflowEngine`/`delegation` 残留、`progress-updates` 缺失以及 `chat` 覆盖。

## 开发

- `scripts/parse-patch.mjs` — 校验补丁结构、Shell 隔离与上游阵容约束，并拦截已移除包的引用。
- `scripts/test-schema.mjs` — 校验外部 JSON Schema 归一化规则与子集边界。
- `scripts/test-resolve.mjs` — runtime 解析与真实 bash 执行的自检。
- `scripts/probe.mjs` — 受控 PATH 环境下的 bash + Coreutils 探测。
- `scripts/load-installed.mjs` — 从已安装 profile 加载执行器模块做冒烟检查。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
