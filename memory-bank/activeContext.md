# Active Context

> 本文件只记「现在与最近」。**跨轮次可复用的判断在 [`domains/`](./domains/README.md)**（AGENTS.md §1）。
> 超 30 天或超 200 行的条目按 §1 归档至 `memory-bank/archives/`。旧 R1–R32 编号已退役，历史条目中的
> R 编号仅作回溯，不再作为现行规则引用。

## Current Status

- **阶段**：P0 工程底座已完成并合并（v0.2.0）；**下一步 P1 共享 SQLite 存储层**（无业务功能上线）
- **版本**：`0.2.0`（`package.json`；`CHANGELOG`、`README` Status 已同步）
- **分支**：`develop`（AI 工作分支；`master` 为发布分支，保持无 AI 文件）
- **验证**：`bash scripts/preflight.sh`（worktree guard + compile + 隐私扫描）exit 0；
  真实 VS Code Extension Host 测试 45 passing（VS Code 1.151.0）；`node:sqlite` 已在 1.137.0/1.138.0/1.151.0 实测。
- **最近合并**：PR #1（`74c0875` 代码 → `6b3470d` 版本 `0.2.0`），随后本记忆提交。

## 领域索引

| 领域 | 何时读 |
|---|---|
| [`ai-workflow`](./domains/ai-workflow/meta.md) | 关于「AI 在本仓库怎么工作」：记忆维护、版本、提交、验证、资源归属 |
| [`sync-client`](./domains/sync-client/meta.md) | 实现/调试同步引擎：pull/push、游标、LWW、设备注册、账号隔离（**写路径**） |
| [`server-api`](./domains/server-api/meta.md) | 调用服务端：认证、信封、错误码、分页/重试、统计读接口 |

## 已决的架构基线

### 后端方向（2026-09-15，ctt-server 转达）

| # | 方向 | 对本仓库的直接约束 |
|---|---|---|
| 1 | **语言字段发原生值**：发 VS Code `document.languageId`（`typescript`），**不做大小写转换、不做命名美化**；跨端归一化由 ctt-server 统一承担（GitHub Linguist 规范名） | **本地不得自建映射表**。**已由服务端源码核实**：`ignore` 与 `GitIgnore file` 都归一为 `Ignore List`；本地统计展示期可用内置词表合桶 |
| 2 | **共用 SQLite 时 schema 由 JetBrains 插件统一管理** | 本插件**不得迁移、不得新增列、不得改约束**；需要新列走需求报告给插件端。本地库**只存原生值** |
| 3 | **词表是各客户端内置的逐字节副本**，非 HTTP 接口。**本仓库已接入** `src/language/vocabulary.json`（v2：842 / 489 / 76，sha256 `be7de602…a8ea04`） | 用途**只有本地统计查询期合桶**，**不用于上报**。哈希由 `src/test/vocabulary.test.ts` 钉住 |
| 4 | **本次无 schema 变更**，语言列继续存原样值 | 归一化在**读取时**发生 |

### 早先决策（2026-09-14，用户确认）

1. **本地存储与插件端同一个 SQLite 库** —— `~/.config/code-time-tracker/coding_data.db`
   （macOS/Linux；Windows `%APPDATA%\code-time-tracker\`）；schema 变更权归插件端独占
2. **统计语义照 JetBrains 插件对齐** —— 服务端为裁决者（plugin parity）
3. **插件端做独立的 IDE 端统计** —— 本地视图不依赖服务端可用性

### P0 工程底座决策（2026-12-18）

细节与证据见 `techContext.md`「P0 已决」与本地 `.omp/design/p0-foundation/decisions.md`
（`.omp/` 不提交）。要点：内置 `node:sqlite`（不切 WAL，busy_timeout + 锁错误分类，P1 需 worker 线程）；
零新增运行时依赖（host `fetch`/undici、无图表库、无 JSON schema 库）；配置命名空间 `codeTimeTracker`
（同步设置 `application` 作用域，服务端地址无 localhost 默认，密钥只存 `context.secrets`）；
`deviceId` = 共享 `app_user.user_id`，跨账号绑定受服务端 `DEVICE_001` 限制（撤销不等于删除，
已写需求报告 `.omp/requirements/device-account-transfer/requirement.md`）；v1 不做本地删除（push 恒
`deleted=false`，pull DELETE 仅软删干净行）；账号隔离按 `owner_user_id` 谓词与事务化切换方案（受服务端能力限制，
切换逻辑为未来能力预留并由 mock 测试覆盖）。

---

## [2026-12-18] P0 工程底座完成（v0.2.0，PR #1）

- **决策与证据**：两轮独立评审（逻辑 + 安全）后 APPROVE。`node:sqlite` 在 VS Code 1.137.0 / 1.138.0 /
  1.151.0 宿主实测可用（SQLite 3.53/3.54）；删除日志模式下跨进程锁等待由真实 host 测试验证；
  缺库不创建、旧 schema 报 `DATABASE_SCHEMA_UNSUPPORTED`。
- **落地代码**（`src/common/`、`src/sync/server-url.ts`、`src/storage/`、`scripts/`）：
  配置契约与变更事件、`SecretStorage` API Key 存储、脱敏日志与 `AppError` 模型、跨平台共享库路径、
  只读 schema 契约与既有文件打开 helper（busy_timeout 2000、`isSqliteBusyError`）、服务端 URL 规范化、
  `check-worktree.sh` / `preflight.sh`（compile + 文件/变更行/提交/PR 隐私扫描，失败只报位置不泄内容）。
- **命令变更**：移除脚手架 `helloWorld`，改为 `code-time-tracker-vscode.showLog`。
- **验证**：`pnpm run compile` 通过；真实宿主测试 45 passing；`bash scripts/preflight.sh` exit 0；
  隐私门负向探针（临时文件含禁用路径）exit 1 且不回显匹配内容。
- **边界**：数据库 worker 线程、仓储、追踪、统计、UI、同步均在 P1+；master 未同步（develop-only PR）；
  跨账号设备重绑定受 ctt-server 限制，已起草需求报告。
- **提交**：`74c0875`（代码）→ `6b3470d`（版本 0.2.0）→ 本记忆提交；PR #1 已 rebase 合并。

## [2026-12-18] AI 产物统一收口到 `.omp/`

- 移除仓库内 `.plans/` 目录；长期主计划迁到 `.omp/plans/code-time-tracker-vscode-development-plan/plan.md`
  （`.omp/` gitignore、不提交）；同步 `AGENTS.md`、`memory-bank/`、`.vscodeignore` 中的引用（`b09c569`）。
- 规则：所有 AI 工作产物统一放 `.omp/`，不再另起 `.plan(s)` 目录。

## [2026-12-18] code-time-tracker-vscode 完整开发计划

- 长期主计划按 P0–P10 覆盖工程底座、共享 SQLite、追踪、本地统计、UI、导入导出、同步基础设施与引擎、
  隐私诊断、质量发布；计划位于 `.omp/plans/code-time-tracker-vscode-development-plan/plan.md`。
- 独立 review 修复 8 项后复审 APPROVE；已随 `2e5f5da` / `b09c569` 落库（计划本体在 `.omp/` 不提交）。

## [2026-12-18] AGENTS 架构对齐（章节式 §0–§8）

- `AGENTS.md` 从 R1–R32 编号规则重构为 §0–§8 章节式约束与路由；`memory-bank/index.yaml` 升到 v2
  只做定位；`ai-workflow` 五件套同步统一流水线、worktree、PR、人工边界与资源清理；`.omp/README.md`
  改为类别/主题目录布局。
- 已随 `2e5f5da` / `b09c569` 落库；§5 本地门已于 P0.9 更新为 `pnpm run preflight`。

## 归档

- 2026-09-14 至 2026-09-21 条目 → [`archives/2026-12-18-active-context-2026-09.md`](archives/2026-12-18-active-context-2026-09.md)
- 2026-09-15 知识库升级 → [`archives/2026-09-15-knowledge-base-upgrade.md`](archives/2026-09-15-knowledge-base-upgrade.md)
- 第一至五轮进度 → [`archives/2026-09-17-progress-rounds-1-5.md`](archives/2026-09-17-progress-rounds-1-5.md)

---

## 待办线索

- **下一步 P1 共享 SQLite 存储层**：worker 线程/串行后台任务承载 `DatabaseSync`（不阻塞扩展宿主主线程）；
  仓储（session/cursor/app_user）、事务与 `SQLITE_BUSY` 重试、并发/迁移安全测试、100k 行基准。
- **P0 遗留观察项**：代理支持在 P6 决策（明确支持或报错，不静默绕过）；`DEVICE_001` 需求待服务端能力。
- **技能索引**：任何时候新增/删除技能后，按 §7 重跑校验命令。
