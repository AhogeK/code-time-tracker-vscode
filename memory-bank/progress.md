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
| SQLite 对接（与插件端同一个库） | ✅ 完成（P1） | 0.3.0 |
| 统计与状态栏 | ⏳ 未开始 | — |
| 云同步（ctt-server 对接） | ⏳ 未开始 | — |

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

### AGENTS 架构对齐（2026-12-18，第九轮）

与 `ctt-server` 对齐，将 `AGENTS.md` 从 R1–R32 编号规则重构为 §0–§8 章节式约束与路由：

- 执行顺序 / 记忆与产物 / Git 流水线与 worktree / 协作与并发 / 代码与依赖 / 测试与发布 / 资源清理。
- 统一交付流水线取代旧的逐轮提交授权；人工边界仅保留口令、生物验证、MFA、本人控制台与本人新凭据。
- 明确主工作树留在 `develop`、实现进 `.worktrees/<topic>/`、AI-only 文档可落 develop、master 只收非 AI 内容。
- `memory-bank/index.yaml` 升级 v2，只定位不记录行数；`ai-workflow` 五件套同步新流程与 VS Code 验证配方。
- `.omp/` 改为类别/主题目录布局；旧 R 编号只在归档中保留作历史快照。

**验**：YAML 可解析（12 entries / 0 missing）、`memory-bank/index.yaml` 无行数字段、活跃文档无残留旧 R 引用、
`pnpm run compile` 通过；独立 review APPROVE；无代码改动，不触发版本号。

### AGENTS.md 索引化（2026-09-21，第八轮）

规则文件从**内容载体**改为**约束 + 路由载体**，并引入 YAML 定位层。

| 项 | 结果 |
|---|---|
| `AGENTS.md` | **561 → 264 行（-53%）**，旧规则集，**红线全留** |
| `memory-bank/index.yaml` | **新增** 181 行：`answers` 自然语言问题 → 路径，配 `read_when` / `source_of_truth`；旧版行数绊线已于 2026-12-18 移除 |
| 细则外移 | 旧自检 / master 同步 / 技能校验 / 阈值 → 三个领域文件，**无孤儿知识** |
| 删除重复 | 「知识地图」被索引取代；「记忆库结构」「约束」与现行 §0/§1 重复 → 删 |

**参考实现是 `../ctt-web`（255 → 160 行 + index.yaml），但未照抄**：
我方规则更多（32 vs 26）、红线更多，故落到 264 行而非 160；且 ctt-web 已有明确记载
「**YAML 只用于索引层，领域文件保持 Markdown**」——本仓库采纳同一取舍，未把领域文件 YAML 化。

**验**：索引可解析、12 个 path 存在、3 领域全覆盖、行数绊线通过、24 个记忆文件全收录、
规则升序唯一。本轮**无代码改动**，不触发版本号。

**状态**：✅ 完成并提交（4a1155f）。

### 语言词表 v2（2026-09-17，第七轮）

后端告知 v1 → v2（canonical 92 → 842、aliases 75 → 489），要求两端同步。
按 §1 回源核对（`shasum -a 256` + 解析 JSON），并**纠正了一处此前的定性错误**。

**核实**（全部吻合）：sha256 `be7de602…a8ea04` ✅ ｜ 39845 字节 ✅ ｜
canonical **842** / aliases **489** / nonLanguages **76** ✅ ｜
抽查 Astro、Elixir、Erlang、Haskell、OCaml、Scala、Solidity、Svelte、Nix、Zig、Nim、
Fortran、COBOL、Pascal、Ada **全部收录** ✅ ｜ 插件端**已是 v2**，同步只差本仓库。

**纠正**：词表**不是**「待服务端实现的 HTTP 接口」，而是**各客户端内置的逐字节副本**
（先例：插件端 `src/main/resources/language/vocabulary.json`）。此前记成「快照待对接」
是错的，已改为文件副本的约定与规格（`server-api/references.md`「语言词表」）。

**用途经证据确认**：插件端 `LanguageVocabulary.normalize()` **只在 `StatsRepository:551`
被调用**——本地统计查询路径，**不在上传路径**。印证「上传原样、展示时归一」，
也说明词表唯一用途是**本地合桶**。

**v1 → v2 修的是方向性错误**：v1 从「本机能枚举到的 IDE fileType」反推，
把某台机器装了什么当成语言全集 —— 750 种真实语言在服务端根本不存在，
客户端送这些值得到「未知语言」，**读起来像服务端不认识，真相是词表里从来没有它**。
v2 改为**词表 = 标准本身**（Linguist 全集 + 7 个本地扩展）。

**接入**（用户选定「内联进 bundle」）：

| 项 | 内容 |
|---|---|
| ① 复制 | `src/language/vocabulary.json` —— `cmp` 与服务端**逐字节一致** |
| ② 核对 | `shasum -a 256` = `be7de602…a8ea04` ✅；39845 字节 ✅ |
| ③ 测试 | 新增 `src/test/vocabulary.test.ts`（4 例）：sha256 + 大小、v2 计数 842/489/76、v2 新增的 15 种语言、分类合法性 —— **全绿** |
| 构建 | `tsconfig.json` 开 `resolveJsonModule`；`.vscodeignore` 已排除 `src/**` 与 `out/**` |
| 版本 | `0.1.0 → 0.1.1`（PATCH：新增数据资产与测试，无用户可见功能） |

**一个构建细节**：「逐字节一致」指**仓库里的源文件**，不是构建产物 —— `tsc` 会重新序列化
（39845 → 45488 字节），esbuild 内联时同样重新生成。故哈希测试钉源文件。

**尚未生效的部分**：`dist/extension.js` **还没有**词表 —— 无代码 import 它。
esbuild 的 JSON loader 是内置的，本地统计层一旦 import 即自动内联，**不需要改 esbuild 配置**。

**状态**：✅ 已完成并提交（`67c442e` 词表 → `d58e452` 版本 → `c23af0b` 记忆）。

### 术语碰撞与「回填」更正（2026-09-16，第六轮）

**触发**：用户指出 `server-api/scenarios.md` 的「不要归一化」与同领域 P10 的「归一化」是两个
互不相干的含义，而该行恰好含「语言」，会被读成「语言不要归一化」——与 P10 直接冲突。

**全库排查**（42 处「归一」）：用**时长语义**的只有 2 处，其中 `meta.md` 已消歧、
`scenarios.md` 那处有歧义。**但排查还发现第二处同类碰撞**：`sync-client/principles.md`
P10 的表格列头写作「谁做归一化」，却同时覆盖语言、时长、时区、schema 四行。

| 位置 | 处理 |
|---|---|
| `server-api/scenarios.md` | 改为「**不要按 merge 口径合并时长**」，并注明本行说的是时长语义、与 P10 无关 |
| `server-api/meta.md` | **把「归一化」这个词本身登记进消歧表**：两个含义并列，标注「本领域禁止裸用」 |
| `sync-client/principles.md` | 表格列头改为中性的「谁负责转化」；P10 末尾加术语提醒并指向消歧表 |

**顺手更正一处事实偏差**：此前多处写「归一化并**回填历史数据**」，而源码显示是
**读取时归一化**（`StatsCalculator` 查询期），列里始终存原样值——历史数据不是被改写，
而是每次查询时被重新解释。已在 5 个文件统一更正，`progress.md` 保留更正溯源。

**教训**：术语碰撞不会只出现在一处。**修一处必须全库搜同一个词**——这次搜出第二处
（P10 表格列头），否则下次仍会被误读。

**状态**：✅ 已完成并提交（`9e0c956` → `bfbf86f`）。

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

## 进行中

- **P3 本地统计聚合**：待开始（见主计划 P3 与 `.omp/plans/`）。

## Backlog

- `docs/` 面向用户文档（扩展使用手册、同步故障排查）—— 功能落地后再写

## 未决（需用户决策）

- SQLite 接入、存储层与空闲阈值均已定案（内置 `node:sqlite` worker / 默认 60 秒与插件一致）；
  当前 P2+ 待细化项见 `techContext.md`「尚需细化」，架构级变化仍按 AGENTS.md §3 取证与评审。
- 跨账号设备重绑定需要 ctt-server 能力（需求报告已起草）：当前终端报错且不动本地数据。
- 语言词表已落地为仓库内 v2 副本（`src/language/vocabulary.json`），不再等待后端对接文档。
