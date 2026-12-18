# Active Context

> 本文件只记「现在与最近」。**跨轮次可复用的判断在 [`domains/`](./domains/README.md)**（AGENTS.md §1）。
> 超 30 天或超 200 行的条目按 §1 归档至 `memory-bank/archives/`。旧 R1–R32 编号已退役，历史条目中的
> R 编号仅作回溯，不再作为现行规则引用。

## Current Status

- **阶段**：P0 工程底座（v0.2.0）、P1 共享 SQLite 存储层（v0.3.0）、P2 活动采集与追踪（v0.4.1）、P3 本地统计聚合（v0.5.1）、P4 状态栏/命令/统计视图（v0.6.0）已完成并合并；**下一步 P5 导入/导出与数据保全**
- **版本**：`0.6.0`（`package.json`；`CHANGELOG`、`README` Status 已同步）
- **分支**：`develop`（AI 工作分支；`master` 为发布分支，保持无 AI 文件，已同步至 v0.6.0）
- **验证**：`pnpm run compile` 通过；`bash scripts/preflight.sh --test`（worktree guard + compile + 隐私扫描 + 真实宿主测试）exit 0；真实 VS Code Extension Host 测试 **285 passing**（VS Code 1.151.0）。
- **最近合并**：PR #11（P4 → `develop`：`9d77e3c` 代码 → `05fa98b` 复评修复 → `06a3101` 版本 `0.6.0` → `2e7ef36` README 澄清）；PR #12（P4 → `master`：`fe6b081` → `da25b19` → `ca21728` → `133e0e9`）；PR #10（P3 → `master`）。

## 领域索引

| 领域 | 何时读 |
|---|---|
| [`ai-workflow`](./domains/ai-workflow/meta.md) | 关于「AI 在本仓库怎么工作」：记忆维护、版本、提交、验证、资源归属 |
| [`sync-client`](./domains/sync-client/meta.md) | 实现/调试同步引擎：pull/push、游标、LWW、设备注册、账号隔离（**写路径**） |
| [`server-api`](./domains/server-api/meta.md) | 调用服务端：认证、信封、错误码、分页/重试、统计读接口 |
| [`local-storage`](./domains/local-storage/meta.md) | 共享 SQLite：worker RPC、仓储/事务/锁、owner 隔离、游标、导入导出原语 |
| [`tracking`](./domains/tracking/meta.md) | VS Code 活动采集：事件门控、空闲/切换收口、checkpoint、测试隔离 |
| [`stats`](./domains/stats/meta.md) | 本地统计聚合：墙钟 ms、merge/accumulate/average 口径、语言展示归一、快照 RPC |
| [`ui`](./domains/ui/meta.md) | 状态栏/命令/统计 Webview：CSP/nonce、消息协议、有界快照、公开错误、a11y 与宿主验收 |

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

## [2026-12-18] P4 状态栏、命令与统计视图完成（v0.6.0，PR #11 / #12）

- 落地 `src/ui/{status-bar,status-bar-model,commands,current-project,stats-provider,statistics-html,statistics-panel,public-errors}.ts`、
  `src/webview/{main,protocol,render,render-model,styles.css}`、`src/common/duration.ts`、`src/stats/view-snapshot.ts`；
  存储新增 `computeStatsSummary` / `computeStatsViewSnapshot`（可选 `projectName` 严格校验 + SQL 绑定精确过滤），
  raw `computeStatsSnapshot` 契约保持不变。
- 语义：状态栏 5 周期 + Current Project Only + 真实 epoch 边界/30 s 定时器 + 单飞/generation/waiter 合同
  （stale 结果不写 UI/不记日志，所有 refresh 调用者拿到最终 applied failure）；RPC `nowMs` 用墙钟、
  面板 `generatedAtMs` 用真实 epoch；面板单例 + 严格 CSP/nonce + fail-closed 消息 + DOM API-only 渲染 +
  分布裁剪 12 项总和守恒（<48 KiB）+ 严格 parser（含 1969 年份边界）；公开错误固定文案、tooltip
  `escapeMarkdownInline`；命令/菜单静态查找、settings 写入目标白名单；`export`/`import`/`syncNow`
  延后 P5/P7 不注册占位（P10 记录）。
- 评审：设计 D1–D8 与实现经逻辑/标准/安全三路独立评审两轮，最终全部 APPROVE；真实宿主验收见
  `.omp/acceptance/p4-ui/acceptance.md`（20 张截图，隔离 profile + fixture DB，yabai 窗口浮动；错误/空/Retry
  恢复、深浅主题、200% zoom、窄布局、键盘数据表）。
- 验证：`pnpm run compile` 通过；`bash scripts/preflight.sh --test` 隐私扫描通过 + **285 host tests passing**；
  `git worktree`/分支清理；master 交付仅含非 AI P4 提交。
- 提交：`9d77e3c`（代码）→ `05fa98b`（复评修复）→ `06a3101`（版本 `0.6.0`）→ `2e7ef36`（README 措辞）；
  master 交付 `fe6b081` → `da25b19` → `ca21728` → `133e0e9`。新领域 `domains/ui/` 五件套 + `index.yaml`。
- 自进化：AGENTS §5 增补本机 yabai 宿主验收与测试隐私占位符规则；§2 增补阶段合并 develop 后立即开
  master 交付 PR；`ai-workflow/practices` 与 `stats` 领域同步 P4 契约。
- 边界：`watch:tsc` 仍只检查 host tsconfig；`render.ts` 无自动化 DOM 测试（由真实宿主验收 + eslint 守卫覆盖）；
  `export/import/syncNow` 延后 P5/P7。

## [2026-12-18] P3 本地统计聚合完成（v0.5.1，PR #4）

- 设计经逻辑/安全两轮、实现经逻辑/标准/安全三路两轮评审（首轮 CHANGES REQUESTED → 修复后全部 APPROVE）。
- 落地 `src/stats/{time-range,intervals,models,statistics,vscode-language-display}.ts`、
  `src/language/language-vocabulary.ts`、`src/common/local-date-time.ts`（存储/统计共享语法）；
  存储新增 `listSessionFactsForStats` / `buildSessionFactsForStatsStatement` 与 worker RPC
  `computeStatsSnapshot(owner, nowMs)`（宿主不克隆全量行、不在主线程计算）。
- 语义：naive 本地墙钟 ms（无时区/DST）、ISO 周一、半开区间；merge 视图（summary/daily/streaks/
  weekHour/timeOfDay）与 accumulate 视图（language/project/hourly）按服务端口径；分布类最大余数
  apportion 保证桶和 = 截断 total；weekHour 整周算术（相邻合并、不设 366 上限、整周块各格 +3600 s）、
  timeOfDay 整日批处理；daily 精确按区间裁剪，snapshot 的 streaks 用全部会话；坏行（畸形/退化/>7 天/
  越界年份）静默跳过；`nowMs` 限制 1970..9999 墙钟范围。
- 语言：服务端词表 v2 镜像（Java isWhitespace、`lookup`/悬空别名）+ 隔离展示映射
  （`plaintext→Text`、`notebook/scminput→Other`，仅 unknown）；固定 78-ID VS Code 审计矩阵
  （63 hit / 12 non-language / 3 unmapped）；缺口需求报告在 `.omp/requirements/language-vocabulary-vscode/`。
- 验证：真实宿主 211 passing；`bash scripts/preflight.sh --test` exit 0；隐私扫描通过；100k 行基准
  bound owner 66,667 行 RPC median 296.7 ms / p95 326.8 ms，EXPLAIN 用 `idx_sessions_min_time` 无临时
  B-tree（`.omp/acceptance/p3-stats/performance.md`）。
- 边界：本地统计是近似、服务端为权威；`timeOfDay` 按服务端 merge-first（插件未 merge）；未知自定义
  语言原样；无 UI（P4）。worktree/branch 已清理。

## [2026-12-18] P2 活动采集与追踪完成（v0.4.1，PR #3）

- 设计经逻辑 + 安全两轮 CHANGES REQUESTED 后修完；实现经同两名 reviewer 复评 APPROVE（第二轮少数 minor 已闭环）。
- 落地 `src/tracking/{tracker,controller,activity,project}.ts`、`src/common/platform.ts`；存储层新增
  `saveSessionCheckpoint` 原语（RPC 校验/协议/client/worker/仓储全链路）；`extension.ts` 接
  `onStartupFinished` 激活、模式感知数据库路径、背景初始化与有界 deactivate；新增错误码
  `SESSION_CONFLICT` 与 `describeError` 去栈脱敏。
- 关键语义：单条收口规则 `end = min(now, lastActivity + threshold)`；秒精度退化会话丢弃；30 s checkpoint
  共用同一 `sessionUuid`；瞬时失败（`DATABASE_LOCKED`/`DATABASE_ERROR`/`UNKNOWN`）重试、永久冲突丢弃；
  待写队列上限 64 并计数溢出；锁库时提前结束重试回合；空闲 tick 合并。
- 验证：真实宿主 153 passing；`bash scripts/preflight.sh --test` exit 0；隐私扫描通过。
- 边界：硬崩溃最多丢最后一个 checkpoint 间隔（30 s）尾部；无窗口级鼠标事件（选区变化近似滚动/点击）；
  远端/虚拟工作区不追踪；owner 作用域在 P2 为 unbound（fail-closed 只能改本安装创建且无主的行）。
- 提交：`b9ec2f3`（代码）→ `0ed391a`（0.4.0）→ `3eec352`（复评修复）→ `b5758af`（0.4.1）→ 本记忆提交；
  PR #3 rebase 合并，worktree/branch 已清理。新领域 `domains/tracking/` 五件套 + `index.yaml` 路由。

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

## [2026-12-18] P1 共享 SQLite 存储层完成（v0.3.0，PR #2）

- 设计与实现经独立评审：逻辑设计 APPROVE（4 轮收敛）+ 安全设计 APPROVE + 实现 review APPROVE（2 轮）。
- 落地 `src/storage/`：worker 独占连接（`dist/storage-worker.js`）、`StorageClient` 状态机 RPC 与参数校验、
  脱敏错误序列化/errcode 映射、单写事务与 3 次锁重试、owner/clean 守卫、原子 `switchAccount`、
  `app_user` 竞态安全初始化、游标 MAX/overwrite/last-push 回退、upsert 逐条跳过与 import 整批拒绝、
  秒精度规范化重叠查询（无 julianday）。
- 验证：真实宿主 98 passing；跨进程锁等待/耗尽（`DATABASE_LOCKED`）、双进程 app_user 竞态、
  `RAISE(ROLLBACK)` 连接可用性、schema/journal_mode 不变均有测试；100k 行基准（range ~3.7ms，
  dirty ~565ms）与 EXPLAIN 查询计划记录在 `.omp/acceptance/p1-storage/performance.md`。
- 边界：P7 pull/push 应用算法、P3 统计、P5 服务层与 UI 未实现；`markDeleted` 仅 P7 pull DELETE
  clean 行；`journal_mode` 保持 `delete`。
- 提交：`d8349b8`（代码）→ `6a1603b`（版本 0.3.0）→ 本记忆提交；PR #2 rebase 合并，worktree/branch 已清理。
- 新领域：[`domains/local-storage/`](./domains/local-storage/meta.md) 五件套 + `index.yaml` 路由。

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

- **下一步 P5 导入/导出与数据保全**：按主计划 P5 实现插件兼容 JSON 导出/导入、去重、事务与命令/UI；同步入口
  与同步引擎分别在 P6/P7；`watch:tsc` 扩展 webview tsconfig 属 P9 质量收口。
- **P0/P1 遗留观察项**：代理支持在 P6 决策（明确支持或报错，不静默绕过）；`DEVICE_001` 需求待服务端能力。
- **技能索引**：任何时候新增/删除技能后，按 §7 重跑校验命令。
