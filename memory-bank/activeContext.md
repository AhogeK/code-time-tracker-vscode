# Active Context

> 本文件只记「现在与最近」。**跨轮次可复用的判断在 [`domains/`](./domains/README.md)**（AGENTS.md §1）。
> 超 30 天或超 200 行的条目按 §1 归档至 `memory-bank/archives/`。旧 R1–R32 编号已退役，历史条目中的
> R 编号仅作回溯，不再作为现行规则引用。

## Current Status

- **阶段**：P0–P7 已完成并合并；**P8 可观测性/隐私/诊断已完成并合并（v0.10.0）**；下一步 P9 质量/打包/发布
- **版本**：`0.10.0`（`package.json`；`CHANGELOG`、`README` Status 已同步）
- **分支**：`develop`（AI 工作分支；`master` 为发布分支，保持无 AI 文件）
- **验证**：非宿主单测 249 passing；真实宿主测试在远端 Mac（隔离 profile + loopback 桩 ctt-server）**538 passing**；P8 真实宿主验收见 `.omp/acceptance/p8-observability/acceptance.md`（`shots/` 11 张 + 剪贴板报告 + 隐私审计）；P7 验收见 `.omp/acceptance/p7-sync-engine/`。
- **最近合并**：P8 → `develop`（`f311b10` 代码 → `941d745` 版本 `0.10.0`，PR #19，merge `4821a1d`）；master 交付 PR #20（rebase `529cb03` + `40e382f`）。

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
| [`import-export`](./domains/import-export/meta.md) | 兼容 JSON 导入导出：格式校验、worker 边界、原子导出、受保护目标、导入去重与命令流程 |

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

## [2026-12-19] P8 可观测性、隐私与诊断完成（v0.10.0，PR #19 / master PR #20）

- 落地 `src/common/{logger,diagnostics,redact}.ts`、`src/sync/error-classification.ts`、
  `src/ui/{sync-status-model,observability-commands}.ts`、状态栏 `syncLine`、追踪/同步日志与
  `showSyncStatus`/`copyDiagnostics` 命令 + 菜单项；`public-errors.ts` 新增 `publicMessageForCode`。
- 语义：`createLogger(channel,{buffer,now})` 全部脱敏并写入有界环形缓冲（200×600）；
  `errorLogTag` 仅 code + 安全 traceId；`redactSecrets` 新增完整 URL/标签 ID/裸 UUID 遮蔽并保留独立
  `traceId=<uuid>`；`buildDiagnosticsReport` 允许列表 + 派生公开文案 + 校验时间戳 + 日志尾部 100 行
  + 16k 上限在最终脱敏后执行；`describeSyncStatus` 五态（disabled/unbound/ok/retrying/failed，
  终态共用 `isTerminalSyncError`）与 deviceState；状态栏 `getSyncStatus` 与统计并行、异常降级；
  extension 的 `syncOnce` 包装是手动/后台轮次完成后的唯一刷新点；项目名从追踪日志移除；
  诊断不含 key/prefix/origin/账号/设备/会话 ID 或会话内容。
- 评审：设计（逻辑 + 安全）与实现（逻辑 + 安全）各两轮；发现全部修复并复审 APPROVE。
- 验证：`preflight.sh`、`pnpm run compile/compile-tests` 通过；非宿主 249 passing；远端 Mac 隔离
  profile 真实宿主 **538 passing**；远端 EDH + loopback stub（ok/auth 模式）完成绑定→Show Sync
  Status→Copy Diagnostics（剪贴板核对、无 key/家目录）→状态栏菜单→Show Log→401 失败（日志/诊断含
  `traceId=trace-p8-401`、`SYNC_AUTH_FAILED`）→恢复真实交互验收（`.omp/acceptance/p8-observability/`，
  11 张截图 + 剪贴板报告 + `privacy-audit.md`）。
- 交付：PR #19（→ develop，`f311b10` + `941d745`，merge `4821a1d`）；PR #20（→ master，rebase
  `529cb03` + `40e382f`）。worktree/branch 已清理。

## [2026-12-19] P7 云同步引擎完成（v0.9.0，PR #17 / master PR #18）

- 落地 `src/sync/{types,api,mapper,applier,coordinator,scheduler,wiring}.ts` 与存储扩展
  （`markSyncedIfUnchanged`、`getPullCursor(deviceId, userId?)`、`upsertSyncedSessions` 更新
  `ide_name`/`ide_version`）；新增错误码 `SYNC_REQUEST_REJECTED`（400 归类，终态、固定公开文案）；
  `SyncStateStore.pendingReplay`（user+device 作用域，独占下界）。
- 语义：单飞一轮 = pull-all → push 500/批 → 收敛 pull；游标按**绑定账号**写入 `sync_cursor.user_id`
  并过滤读取，逐页持久化，账号切换后首轮从 0 + `overwrite=true` 后清 `cursorResetPending`；
  每次 pull 带 `replayFromChangeId=position`（独占下界），旧服务端 400 降级 plain 并按 URL 暂停
  60 分钟；`pendingReplay` 解决 push 输掉（`KEEP_EXISTING` 不写 change log）后的收敛；applier 按
  `change.deleted` 路由（快照权威）、页内 view/flush 顺序、clean 墓碑重复 DELETE 计 applied 不写
  marker、upsert 冲突 skipped 重读归因；`markSyncedIfUnchanged` 守卫并发本地编辑；scheduler 5 分钟
  默认/0 关闭、`retryAfterMs`/指数退避、终态停止、generation 防重入、dispose 不等待网络；手动
  Sync Now 命令 + 状态栏菜单项；`wiring.ts` 绑定/配置/项目变化触发。
- 评审：设计 + 实现各两轮逻辑/安全独立评审；blocker（pendingReplay off-by-one 独占下界）、
  major（push 并发编辑被清 dirty、push-loses 不收敛、400 毒化批次、applier UPSERT→DELETE 顺序、
  gate-busy 误判、scheduler 竞态等）全部修复并复审 APPROVE。
- 验证：`pnpm run compile`、`scripts/preflight.sh` 通过；非宿主单测 188 passing；远端 Mac 隔离
  profile 真实宿主 **469 passing**；远端 Extension Development Host + loopback 桩 ctt-server 完成
  绑定→自动同步（pull/push/converge）→Sync Now 命令→状态栏菜单 Sync Now 真实交互验收
  （`.omp/acceptance/p7-sync-engine/`，6 张截图 + stub 日志 + DB 状态）。
- 交付：PR #17（→ develop，`9932d11` + `b799d46`，merge `0554d8d`）；PR #18（→ master，rebase
  `d706746` + `54a1279`）。worktree/branch 已清理。

## [2026-12-19] P6 同步基础设施完成（v0.8.0，PR #15 / #16）

- 落地 `src/sync/{http,api,device,state,binding}.ts`、`src/ui/sync-commands.ts`；命令 `Bind API Key`、
  `Test Sync Connection`、`Unbind API Key`；新增错误码 `SYNC_INVALID_KEY` / `SYNC_DEVICE_CONFLICT` /
  `SYNC_NOT_BOUND` / `SYNC_PROXY_UNSUPPORTED` / `SYNC_RECOVERY_REQUIRED` 与固定公开文案。
- 语义：API key 只进 `context.secrets`，全局状态仅存非秘密元数据与绑定日志；一次尝试包含请求与正文
  读取（10s 超时 + AbortController、1 MiB 上限、`readText(maxBytes)` 契约）；`retryAfter` 只接受严格
  ISO-8601 且校验日历字段；origin/proxy 每次请求前 fail-closed；`pendingBinding` 崩溃恢复覆盖三阶段；
  同源账号切换在 `switchAccount` 前暂存、后仅清日志；损坏日志时的 unbind 清候选 owner 并强制
  `cursorResetPending`（唯一逃生通道，自动路径仍 fail-closed）；启动恢复后刷新状态栏并给
  `TrackingController` 传 ownerProvider。
- 评审：两轮逻辑 + 安全独立评审；round-1 的 8 项 + round-2 的 3 项（major/minor）均修复并复审。
- 验证：`pnpm run compile`、`scripts/preflight.sh` 通过；P6 单测 47 passing；远端 Mac 隔离 profile
  真实宿主套件 **387 passing**；远端 Extension Development Host + loopback 桩 ctt-server 完成
  绑定/测试连接/解绑真实交互验收（`.omp/acceptance/p6-sync-infrastructure/`，5 张截图）。
- 交付：PR #15（→ develop，`80c2edb`…`9797f15` + merge `802a5b3`）；PR #16（→ master，`9eda075`）。

## [2026-12-19] P5 导入/导出与数据保全完成（v0.7.0，PR #13 / #14）

- 落地 `src/import-export/{errors,format,worker-protocol,worker,worker-client,service}.ts`、
  `src/ui/{data-transfer,data-transfer-vscode}.ts`；`esbuild.js` 增 `data-transfer-worker` 产物；存储补充
  `listSessionsForExport(start?,end?,limit?)` 与导入大小写不敏感候选碰撞查询；命令/菜单/扩展接线
  `Export Data`、`Import Data`，版本/README/CHANGELOG 同步到 0.7.0。
- 语义：JetBrains 插件 `exportVersion: "1.0"` 格式（根/会话精确键、严格日期/文本/UUID、4 位年份），
  20 MiB / 50,000 会话上限，worker 线程解析/序列化/读写的堆/超时/白名单边界；原子导出（同目录
  `0o600` 独占临时文件 + rename，前后校验父目录 realpath/dev/ino 与保护目标，覆盖活动/默认共享库与
  sidecar、symlink/hardlink/大小写/`..` 别名）；导入整批预检、1,000 行分块事务、跳过已有/软删 UUID、
  保留原 UUID/语言/user_id、新行 owner=NULL/is_synced=0；单飞与导入后刷新状态栏/统计面板。
- 评审：逻辑/标准/安全三路两轮独立评审，round-2 修复后全部 APPROVE；修复包括 SQL 候选键去重、
  默认库保护、`realpathSync.native` 内核 symlink+`..` 语义、年份 0100–0999 补零、worker 失败文案
  白名单与导入回包二次校验、FIFO/边界测试。
- 验证：`pnpm run compile`、`pnpm run compile-tests` 通过；真实宿主 **340 passing**；最终代码在真实
  Extension Development Host 完成导出 2 条/导入 2 条跳过 1 条重复的端到端验收（数据库保留既有行、
  原始语言/用户值、状态栏 Today 01:30:00），截图归档 `.omp/acceptance/p5-import-export/shots/`；
  yabai 测试窗口按 AGENTS §7 检查/浮动/尺寸后操作并清理进程。
- 自进化：AGENTS §7 yabai 宿主验收规则收紧为“启动后先按 PID 查 yabai 窗口、确认浮动与宽高再交互”；
  新增 `domains/import-export/` 五件套与 `index.yaml` 路由；`ui`/`local-storage` 领域同步 P5 命令与存储原语。
- 边界：无云同步/网络调用（P6/P7）；`lower(session_uuid)` 去重按 1,000 行块扫描表，属于 50k 上限内
  可接受的 P5 方案；最终 rename 前仅剩极窄的本地父目录替换窗口（Node 无目录 fd 原子 renameat）。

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
- 2026-12-18 P0–P2 已完成条目 → [`archives/2026-12-19-active-context-p0-p2.md`](archives/2026-12-19-active-context-p0-p2.md)
- 2026-09-15 知识库升级 → [`archives/2026-09-15-knowledge-base-upgrade.md`](archives/2026-09-15-knowledge-base-upgrade.md)
- 第一至五轮进度 → [`archives/2026-09-17-progress-rounds-1-5.md`](archives/2026-09-17-progress-rounds-1-5.md)

---

## 待办线索

- **下一步 P9 质量、打包与发布**：测试矩阵、宿主/兼容性、VSIX 打包、版本/文档、发布门与全链路验收
  （见主计划 P9）；`watch:tsc` 扩展 webview tsconfig 属 P9 质量收口。
- **P8 边界**：同步状态未进统计 Webview 面板（tooltip/菜单/命令/诊断覆盖）；日志缓冲仅在内存；
  后台同步失败按设计不弹 toast；状态栏 tooltip 悬停未做交互式验收（由单测覆盖）。
- **P0/P1 遗留观察项**：代理支持在 P6 决策（明确支持或报错，不静默绕过）；`DEVICE_001` 需求待服务端能力；
  共享 SQLite 下其他客户端 `clearCursor` 会删掉本端游标行，依赖 replay 重新投递（旧无 replay 服务端受
  服务端 watermark 限制，已记录在 `sync-client` practices 与设计 risk）。
- **P7 残留观察**：多页 `hasMore`/replay 400/设备自愈/429/账号切换/push-loses 由单测与 loopback 覆盖，
  未做交互式真机；scheduler 退避在内存中（重启重置）；`pendingReplay` 在 VS Code globalState（无 schema 变更）。
- **技能索引**：任何时候新增/删除技能后，按 §7 重跑校验命令。
