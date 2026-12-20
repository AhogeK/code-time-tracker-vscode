# Progress

> 里程碑进度。条目从「进行中」移入「已完成」时保留原描述（AGENTS.md §1）。
> 历史轮次中的 R 编号是旧规则快照，现行规则以 `AGENTS.md` §0–§8 为准。

## Milestone Overview

| 里程碑 | 状态 | 目标版本 |
|---|---|---|
| 仓库初始化（GitHub + 分支策略） | ✅ 完成 | 0.1.0 |
| AI 协作架构（AGENTS.md + memory-bank + SKILL_GRAPH） | ✅ 完成 | 0.1.0 |
| 非 AI 项目内容（README/CONTRIBUTING/CoC/SECURITY/LICENSE） | ✅ 完成 | 0.1.0 |
| **知识库体系升级（渐进式披露 + 回源 + 漂移检测）** | ✅ 完成 | 0.1.0 |
| **AGENTS 架构对齐（章节式约束 + 统一流水线 + worktree/agent 边界）** | ✅ 完成（`2e5f5da` / `b09c569`） | 0.1.1 |
| **P0 工程底座（配置/密钥/日志/共享库契约/本地门）** | ✅ 完成（PR #1，v0.2.0） | 0.2.0 |
| **P1 共享 SQLite 存储层（worker/RPC/仓储/游标/导入导出原语）** | ✅ 完成（PR #2，v0.3.0） | 0.3.0 |
| **P2 活动采集与追踪（事件门控 + 空闲检测 + 会话切分 + checkpoint）** | ✅ 完成（PR #3，v0.4.1） | 0.4.1 |
| **P3 本地统计聚合（墙钟时间、8 类视图、语言展示归一、worker 快照 RPC）** | ✅ 完成（PR #4，v0.5.1） | 0.5.1 |
| **P4 状态栏、命令与统计视图（状态栏/菜单/Webview/快照 RPC/可访问性/实机验收）** | ✅ 完成（PR #11 + master PR #12，v0.6.0） | 0.6.0 |
| **P5 导入/导出与数据保全（兼容 JSON/worker/原子导出/导入去重/菜单命令）** | ✅ 完成（PR #13 + master PR #14，v0.7.0） | 0.7.0 |
| **P6 同步基础设施（绑定/HTTP 边界/设备自愈/绑定日志/命令）** | ✅ 完成（PR #15 + master PR #16，v0.8.0） | 0.8.0 |
| **P7 云同步引擎（pull/push/游标/调度/Sync Now/账号隔离）** | ✅ 完成（PR #17 + master PR #18，v0.9.0） | 0.9.0 |
| **P8 可观测性、隐私与诊断（日志缓冲/脱敏/诊断报告/同步状态）** | ✅ 完成（PR #19 + master PR #20，v0.10.0） | 0.10.0 |
| **P9 打包发布与统计面板体验修复（VSIX/兼容矩阵/响应式图表/安装验收）** | ✅ 完成（PR #21 + master PR #22，v0.11.0，tag `v0.11.0`） | 0.11.0 |
| **P10.3a 统计面板项目筛选（协议/控制器/render-model/筛选栏/验收）** | ✅ 完成（PR #23，v0.12.0） | 0.12.0 |
| **P10.4 设置面板（对齐 JetBrains 设置页：Sync/Tracking/Status bar、绑定/连接探测、草稿与对账）** | ✅ 完成（PR #25 + master PR #26，v0.13.0，tag `v0.13.0`） | 0.13.0 |
| **热力图相对色阶 + 小时热力图满宽修复** | ✅ 完成（PR #27 + master PR #28，v0.13.1，tag `v0.13.1`） | 0.13.1 |
| **小时热力图并入两列图表行（与小时分布同排）** | ✅ 完成（PR #29 + master PR #30，v0.13.2，tag `v0.13.2`） | 0.13.2 |
| SQLite 对接（与插件端同一个库） | ✅ 完成（P1） | 0.3.0 |
| 统计与状态栏 | ✅ 完成（P3 统计 + P4 UI，v0.6.0；统计面板于 P9 响应式/视觉重构） | 0.6.0 |
| 云同步（ctt-server 对接） | ✅ P6 基础 + P7 主流程 + P8 诊断/呈现已完成（v0.10.0） | 0.9.0 |

## 已完成

### 完整开发计划（2026-12-18）

- 新增长期主计划 `.omp/plans/code-time-tracker-vscode-development-plan/plan.md`：P0–P10 全量阶段计划，含项目定位、架构基线、
  每阶段任务/交付物/验收、依赖并行矩阵与风险/未决决策；参照 `ctt-server` 写法与 `../code-time-tracker` 能力。
- 计划明确本地追踪仅基于 VS Code 事件，SQLite schema 由插件端独占，同步/设备/账号策略在后续阶段先回源。
- 独立 review 修复 8 项后复审 APPROVE；纯文档轮，不 bump 版本；已随 `2e5f5da` / `b09c569` 落库，
  计划本体在 gitignored `.omp/` 中维护。

### P0 工程底座（2026-12-18，第 10 轮）

- P0.1–P0.9 全部完成并合并：宿主实测 1.137/1.138/1.151；`node:sqlite` 选型（零新增依赖、不切 WAL、
  busy timeout + 锁分类、P1 worker 线程要求）；配置/SecretStorage/日志脱敏/错误模型；共享库路径与
  只读 schema 契约；服务端 URL 规范化；`check-worktree.sh` / `preflight.sh` 本地门。
- 决策经逻辑 + 安全两轮独立评审 APPROVE；实现经独立 reviewer 两轮 APPROVE；PR #1 复review APPROVE。
- 验证：`pnpm run compile` 通过；真实宿主 45 passing；`bash scripts/preflight.sh` exit 0；
  隐私门负向探针 exit 1 且不回显内容。
- 提交：`74c0875`（代码）→ `6b3470d`（版本 0.2.0）→ 本记忆提交；master 未同步（develop-only PR）。
- 边界：跨账号设备重绑定受 ctt-server `DEVICE_001` 限制（撤销不等于删除），需求报告已起草于
  `.omp/requirements/device-account-transfer/requirement.md`；P0 证据在 `.omp/acceptance/p0-foundation/`。

### 早期轮次（第六至九轮，2026-09-16 → 2026-12-18，已归档）

术语碰撞更正、语言词表 v2 入库、AGENTS.md 索引化与 AGENTS 架构对齐 → [`archives/2026-12-18-progress-rounds-6-9.md`](archives/2026-12-18-progress-rounds-6-9.md)。

### 第一至五轮（2026-09-14 → 2026-09-16，已归档）

仓库初始化 → AI 协作架构（旧编号规则集）→ 初期完善（移除 `.opencode/`、重建 `SKILL_GRAPH.md`、
补齐非 AI 文档）→ 知识库体系升级（渐进式披露、事实回源、元数据契约、漂移检测）→
接收后端方向并更正语言/schema 处理 → 语言归一化源码核实。

> 完整记录见 [`archives/2026-09-17-progress-rounds-1-5.md`](archives/2026-09-17-progress-rounds-1-5.md)

### P1 共享 SQLite 存储层（2026-12-18，第 11 轮）

- 落地 `src/storage/`（worker/client/protocol/params/repositories/time/models）与 `dist/storage-worker.js`；
  esbuild 双入口；`preflight --test` 支持从链接 worktree 用主工作树 cwd 跑宿主测试。
- 决策经逻辑设计 APPROVE（4 轮）+ 安全设计 APPROVE；实现 review 两轮后 APPROVE；PR #2 复review APPROVE。
- 验证：真实宿主 98 passing；`bash scripts/preflight.sh --test` exit 0；跨进程锁/重试耗尽、
  app_user 竞态、RAISE(ROLLBACK) 连接可用性、schema/journal 不变、100k 行基准（range ~3.7ms / dirty ~565ms）。
- 提交：`d8349b8`（代码）→ `6a1603b`（版本 0.3.0）→ 本记忆提交；worktree/branch 已清理。
- 新领域 `domains/local-storage/` 沉淀存储层契约与做法。

### P2 活动采集与追踪（2026-12-18，第 12 轮）

- 落地 `src/tracking/`（纯状态机 `tracker.ts` + 宿主适配 `controller.ts` + `activity.ts`/`project.ts`）、
  `src/common/platform.ts`；存储新增 `saveSessionCheckpoint` 原语（RPC 校验/协议/client/worker/仓储）；
  `extension.ts` 接 `onStartupFinished` 激活、模式感知数据库路径（Test 默认不建 client）、有界 deactivate；
  新增 `SESSION_CONFLICT` 错误码，`describeError` 再不输出堆栈。
- 语义：单条收口规则 `end = min(now, lastActivity + threshold)`；秒精度退化丢弃；30 s checkpoint 共用
  `sessionUuid`；瞬时失败（`DATABASE_LOCKED`/`DATABASE_ERROR`/`UNKNOWN`）重试、永久冲突丢弃；
  待写队列上限 64 并计数溢出；锁库提前结束重试回合；空闲 tick 合并。
- 评审：逻辑设计 + 安全设计各两轮（首轮 CHANGES REQUESTED，修复后 APPROVE）；实现 review 两轮同结论；
  复评修复见 `3eec352`。
- 验证：真实宿主 153 passing；`bash scripts/preflight.sh --test` exit 0；隐私扫描通过。
- 边界：硬崩溃最多丢一个 checkpoint 间隔（30 s）尾部；无窗口级鼠标事件（选区变化近似）；远端/虚拟工作区
  不追踪；P2 owner 作用域 unbound（写路径 fail-closed）。
- 提交：`b9ec2f3`（代码）→ `0ed391a`（0.4.0）→ `3eec352`（复评修复）→ `b5758af`（0.4.1）→ 本记忆提交；
  PR #3 rebase 合并，worktree/branch 已清理。新领域 `domains/tracking/` 五件套。

### P9 打包发布与统计面板体验修复（2026-12-19，第 19 轮）

- 用户验收反馈统计图表拥挤难读：`8248880`/`c6e911d` 重构统计面板布局（年热力图 7 行周一对齐
  + 周/月标签、HTML 柱图固定高度/网格线/不碰撞日期与小时刻度、周热力图响应式单元、图表/分布
  分区网格），`811ff14`/`53c56b0` 视觉打磨（主题表面卡片、摘要高亮、月份刻度、渐变柱、药丸分布条、
  标题网格）；`render-model` 新增年历对齐/月份刻度/坐标标签纯函数与测试。
- 打包/发布：`@vscode/vsce` 4.1.1、`package:vsix`、确定性 `verify:vsix` 脚本、紧凑 `.vscodeignore`、
  README（安装/隐私/功能/同步/排障）与 CHANGELOG；版本 0.11.0 独立提交。
- 评审：逻辑/UX APPROVE + 标准/安全 APPROVE（布局修复与视觉打磨两轮复审），无 blocker。
- 验证：`preflight.sh`、`pnpm run compile`、渲染模型 9 passing；远端宿主 **542 passing**（VS Code
  1.137.0 与 1.151.0）；master 提交 `96420c1` 构建的 VSIX 85,659 bytes（11 entries，SHA-256
  `a65ad9d0…3e437`）经安装验收完成编辑→状态栏→统计面板→导出→重复导入跳过→绑定/同步收敛→
  Show Sync Status→Copy Diagnostics（无密钥）→解绑→关闭落盘全链路；证据归档
  `.omp/acceptance/p9-release/`（16 张截图 + stub 日志 + test-matrix/compatibility）。
- 边界/残留：隔离 HOME 无法访问 macOS Keychain，API Key 不跨重启持久化（环境限制）；Linux/Windows
  未实机；VSIX 未签名；Marketplace/Open VSX 发布待用户凭据。
- 提交：代码 `8248880` + `811ff14`（develop `c6e911d`/`53c56b0`）→ 打包 `2f339ac`（`d78a828`）→
  版本 `96420c1`（`005ad9a`）；PR #21（develop，merge `0ed67db`）；PR #22（master，rebase）；annotated
  tag `v0.11.0` + GitHub Release 附 VSIX。`activeContext` P3–P5 条目归档。

### P8 可观测性、隐私与诊断（2026-12-19，第 18 轮）

- 落地 `src/common/{logger,diagnostics,redact}.ts`、`src/sync/error-classification.ts`、
  `src/ui/{sync-status-model,observability-commands}.ts` 与状态栏/命令/菜单/extension 接线；
  命令 `showSyncStatus`、`copyDiagnostics`；追踪/同步日志补齐事件且移除项目名。
- 语义：有界日志缓冲（200×600）+ `errorLogTag`；脱敏新增 URL/标签 ID/裸 UUID（保留独立
  `traceId=<uuid>`）；诊断允许列表 + 派生公开文案 + 16k 脱敏后上限；同步状态五态与 deviceState；
  状态栏 `getSyncStatus` 并行/降级；`syncOnce` 包装为唯一刷新点。
- 评审：设计 + 实现各两轮逻辑/安全独立评审，全部修复并复审 APPROVE。
- 验证：`pnpm run compile`、`preflight.sh` 通过；非宿主 249 passing；远端 Mac 真实宿主 **538 passing**；
  远端 EDH + loopback stub（ok/auth）真实验收 + 隐私审计（`.omp/acceptance/p8-observability/`）。
- 提交：`f311b10`（代码）→ `941d745`（0.10.0）→ merge `4821a1d`（develop，PR #19）；master 交付
  PR #20（rebase `529cb03` + `40e382f`）。worktree/branch 已清理；下一步 P9。

### P7 云同步引擎（2026-12-19，第 17 轮）

- 落地 `src/sync/{types,api,mapper,applier,coordinator,scheduler,wiring}.ts` 与存储原语
  `markSyncedIfUnchanged` / `getPullCursor(deviceId, userId?)` / `upsertSyncedSessions` IDE 列更新；
  新错误码 `SYNC_REQUEST_REJECTED`（400 终态）；`SyncStateStore.pendingReplay`。
- 语义：单飞一轮 pull-all → push 500/批 → 收敛 pull；游标以绑定账号为 `user_id` 过滤读写、逐页持久化；
  账号切换首轮从 0 + `overwrite=true` 后清 `cursorResetPending`；`replayFromChangeId=position` 独占下界，
  旧服务端 400 降级并按 URL 暂停 60 分钟；`pendingReplay`（独占下界 `max(0, skipped-1)`）解决
  push 输掉 `KEEP_EXISTING` 不写 change log 的收敛；applier 按 `change.deleted` 路由并页内排序
  flush；push 并发本地编辑由 `markSyncedIfUnchanged` 守卫；scheduler 5 分钟默认/0 关闭、
  `retryAfterMs`/指数退避、终态停止、generation 防重入、dispose 不等待网络；手动 Sync Now 命令
  + 状态栏菜单项。
- 评审：设计（逻辑 + 安全）与实现（逻辑 + 安全）各两轮；blocker/major 全部修复并复审 APPROVE。
- 验证：`pnpm run compile`、`scripts/preflight.sh` 通过；非宿主单测 188 passing；远端 Mac 隔离
  profile 真实宿主 **469 passing**；远端 Extension Development Host + loopback 桩 ctt-server 完成
  绑定→自动同步→Sync Now 命令→状态栏菜单 Sync Now（`.omp/acceptance/p7-sync-engine/`，6 张截图）。
- 提交：`9932d11`（代码）→ `b799d46`（0.9.0）→ merge `0554d8d`（develop，PR #17）；master 交付
  PR #18（rebase `d706746` + `54a1279`）。worktree/branch 已清理；下一步 P8。

### P6 同步基础设施（2026-12-19，第 16 轮）

- 落地 `src/sync/{http,api,device,state,binding}.ts` 与 `src/ui/sync-commands.ts`；命令
  Bind API Key / Test Sync Connection / Unbind API Key；错误码 `SYNC_INVALID_KEY`、
  `SYNC_DEVICE_CONFLICT`、`SYNC_NOT_BOUND`、`SYNC_PROXY_UNSUPPORTED`、`SYNC_RECOVERY_REQUIRED`。
- 语义：API key 只存 `context.secrets`；HTTP 边界单次尝试含正文读取（10s、AbortController、
  1 MiB 上限、`readText(maxBytes)`）、429/AUTH_004/5xx 退避与严格 ISO-8601 `retryAfter`；
  origin/proxy 每次请求前 fail-closed；设备注册 + 404 COMMON_002 单次自愈；非秘密 `pendingBinding`
  日志覆盖三阶段崩溃恢复；同源切换仅在 `switchAccount` 成功后清日志；损坏日志 unbind 为唯一逃生口。
- 评审：逻辑 + 安全两轮独立评审；round-1 8 项与 round-2 3 项发现全部修复并复审通过。
- 验证：`scripts/preflight.sh` 通过；P6 单测 47 passing；远端 Mac 隔离 profile 真实宿主 **387 passing**；
  远端 Extension Development Host + loopback 桩 ctt-server 完成绑定/测试/解绑真实交互验收
  （`.omp/acceptance/p6-sync-infrastructure/`，5 张截图）。
- 提交：`80c2edb`（代码）→ `e7e39d9` → `0394484`（0.8.0）→ `0513745` → `9797f15` → `802a5b3`（develop）；
  master 交付 `9eda075`。worktree/branch 已清理。

### P5 导入/导出与数据保全（2026-12-19，第 15 轮）

- 落地 `src/import-export/**`（格式/worker/协议/客户端/服务/错误）与 `src/ui/data-transfer*.ts`，
  `esbuild.js` 增加 `data-transfer-worker`；存储补充 `listSessionsForExport` 可选 `limit` 与
  `importSessions` 大小写不敏感候选去重；命令/菜单/扩展接线 Export Data / Import Data。
- 语义：插件 `exportVersion: "1.0"` 精确键格式、20 MiB / 50,000 会话上限、worker 线程解析/序列化
  与固定错误白名单；同目录 `0o600` 独占临时文件 + rename 原子导出，保护活动/默认共享库及 sidecar、
  symlink/hardlink/大小写/`..` 别名；导入整批预检、1,000 行事务分块、跳过已有/软删 UUID、保留原
  UUID/语言/user_id、新行 owner=NULL/is_synced=0；单飞与导入后刷新状态栏/面板。
- 评审：逻辑/标准/安全三路两轮独立评审，round-2 修复后全部 APPROVE（SQL 候选键、默认库保护、
  `realpathSync.native`、年份 4 位、worker 回包二次校验、FIFO/边界测试）。
- 验证：`bash scripts/preflight.sh --test` exit 0；真实宿主 340 passing；最终代码真实宿主导出 2 条/
  导入 2 条跳过 1 条重复，数据库/状态栏结果与 `.omp/acceptance/p5-import-export/` 截图归档。
- 提交：`8d3b7ff`（代码）→ `dbf9f25`（版本 0.7.0）合并 develop；master 交付 `78f25d5` → `835591d`。
  新领域 `domains/import-export/` 五件套；AGENTS §7 收紧 yabai 启动后窗口检查规则。

### P4 状态栏、命令与统计视图（2026-12-18，第 14 轮）

- 落地状态栏、命令/静态菜单、统计 Webview、公开错误投影与展示转义；新增 `computeStatsSummary`/
  `computeStatsViewSnapshot` RPC、有界 `toViewSnapshot` 与严格 parser；`src/ui/**`、`src/webview/**`、
  `src/common/duration.ts`、`src/stats/view-snapshot.ts`、`tsconfig.webview.json` 与 webview eslint 守卫。
- 语义：状态栏 5 周期 + 当前项目模式、真实 epoch 边界/30 s 定时器、单飞 + generation + waiter 合同；
  Webview 单例 + CSP/nonce + 精确键 fail-closed 协议 + DOM API-only 渲染；view snapshot 分布裁剪 12 项
  总和守恒、<48 KiB 断言、1969 年份边界；tooltip `escapeMarkdownInline`；公开错误固定文案；命令/菜单/
  settings 白名单；`export/import/syncNow` 延后 P5/P7。
- 评审：逻辑/标准/安全三路独立两轮，最终全部 APPROVE；PR #11/#12 复核 APPROVE；真实宿主验收
  `.omp/acceptance/p4-ui/acceptance.md` 20 张截图（yabai 浮动、深浅主题、200% zoom、窄布局、键盘数据表、
  缺 DB 错误/Retry/空状态恢复）。
- 验证：`pnpm run compile` 通过；`bash scripts/preflight.sh --test` 隐私扫描通过 + 285 host tests passing。
- 提交：`9d77e3c`（代码）→ `05fa98b`（复评修复）→ `06a3101`（v0.6.0）→ `2e7ef36`（README）；PR #11 合并
  develop，PR #12 master 交付 `fe6b081`→`da25b19`→`ca21728`→`133e0e9`；新领域 `domains/ui/` 五件套。
- 规则：AGENTS §5 增 yabai 宿主验收/隐私测试占位符；§2 增阶段合并 develop 后立即开 master 交付 PR。

### P3 本地统计聚合（2026-12-18，第 13 轮）

- 落地 `src/stats/{time-range,intervals,models,statistics,vscode-language-display}.ts`、
  `src/language/language-vocabulary.ts`、`src/common/local-date-time.ts`（共享语法）；存储
  `listSessionFactsForStats`/`buildSessionFactsForStatsStatement` 与 worker RPC
  `computeStatsSnapshot(owner, nowMs)`（参数校验/协议/client/worker 全链路）。
- 语义：naive 本地墙钟 ms、ISO 周一、半开区间；8 类视图按服务端 merge/accumulate/average 拆分；
  apportion 使分布桶和 = 截断 total；weekHour 整周算术与相邻合并、无 366 上限；timeOfDay 整日批处理；
  daily 精确半开裁剪、snapshot streaks 全历史；坏行静默跳过；`nowMs` 限制 1970..9999。
- 语言：服务端词表 v2 镜像（isWhitespace/lookup/悬空别名）+ 隔离展示映射（unknown 才生效）；
  78-ID VS Code 审计矩阵（63 hit / 12 non-language / 3 unmapped）；需求报告已写。
- 评审：设计逻辑 + 安全两轮、实现逻辑/标准/安全三路两轮（首轮 CHANGES REQUESTED，修复后全部 APPROVE）。
- 验证：真实宿主 211 passing；`bash scripts/preflight.sh --test` exit 0；隐私扫描通过；100k 行
  RPC median 296.7 ms / p95 326.8 ms，EXPLAIN `idx_sessions_min_time` 无临时 B-tree。
- 边界：本地近似、服务端权威；`timeOfDay` 按服务端 merge-first；未知语言原样；统计 UI 属 P4。
- 提交：`0c1b7c3`（代码）→ `face078`（0.5.0）→ `706b54f`（复评修复）→ `1242453`（0.5.1）→ 本记忆提交；
  PR #4 rebase 合并，worktree/branch 已清理。新领域 `domains/stats/` 五件套。

## 进行中

- 无（P0–P9 已交付；P10 候选待出现需求后单独评估）。

## Backlog

- `docs/` 面向用户文档（扩展使用手册、同步故障排查）—— 功能落地后再写

## 未决（需用户决策）

- SQLite 接入、存储层与空闲阈值均已定案（内置 `node:sqlite` worker / 默认 60 秒与插件一致）；
  当前 P2+ 待细化项见 `techContext.md`「尚需细化」，架构级变化仍按 AGENTS.md §3 取证与评审。
- 跨账号设备重绑定需要 ctt-server 能力（需求报告已起草）：当前终端报错且不动本地数据。
- 语言词表已落地为仓库内 v2 副本（`src/language/vocabulary.json`），不再等待后端对接文档。
