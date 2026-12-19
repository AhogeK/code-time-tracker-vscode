# Active Context Archive — P3–P5 与早期条目

> 从 `memory-bank/activeContext.md` 归档（2026-12-19，P9 收口时按 200 行规则移出）。
> 归档不移除历史事实；当前状态与最新阶段见主文件。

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
