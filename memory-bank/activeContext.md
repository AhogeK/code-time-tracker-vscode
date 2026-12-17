# Active Context

> 本文件只记「现在与最近」。**跨轮次可复用的判断在 [`domains/`](./domains/README.md)**（AGENTS.md §1）。
> 超 30 天或超 200 行的条目按 §1 归档至 `memory-bank/archives/`。旧 R1–R32 编号已退役，历史条目中的
> R 编号仅作回溯，不再作为现行规则引用。

## Current Status

- **阶段**：初期完善（脚手架 + AI 架构 + 项目文档），**尚无业务功能**
- **版本**：`0.1.1`（`package.json`；`CHANGELOG` 已同步）
- **分支**：`develop`（AI 工作分支；`master` 为发布分支，保持无 AI 文件）
- **验证**：AI 架构重构为纯文档轮（不改代码）；`memory-bank/index.yaml` 可解析、路径存在，
  `pnpm run compile` 仍通过（tsc + eslint + esbuild）。

## 领域索引

| 领域 | 何时读 |
|---|---|
| [`ai-workflow`](./domains/ai-workflow/meta.md) | 关于「AI 在本仓库怎么工作」：记忆维护、版本、提交、验证、资源归属 |
| [`sync-client`](./domains/sync-client/meta.md) | 实现/调试同步引擎：pull/push、游标、LWW、设备注册（**写路径**） |
| [`server-api`](./domains/server-api/meta.md) | 调用服务端：认证、信封、错误码、分页/重试、统计读接口 |

## 已决的架构基线

### 后端方向（2026-09-15，ctt-server 转达）

| # | 方向 | 对本仓库的直接约束 |
|---|---|---|
| 1 | **语言字段发原生值**：发 VS Code `document.languageId`（`typescript`），**不做大小写转换、不做命名美化**；跨端归一化由 ctt-server 统一承担（GitHub Linguist 规范名） | **本地不得自建映射表或词表**。**已由服务端源码核实**（`ctt-server/language/` 包，v0.74.2）：`ignore` 与 `GitIgnore file` 都归一为 `Ignore List` |
| 2 | **共用 SQLite 时 schema 由 JetBrains 插件统一管理** | 本插件**不得迁移、不得新增列、不得改约束**；需要新列走需求报告给插件端。本地库**只存原生值**，语言名归一化推到展示时进行 |
| 3 | **词表是各客户端内置的逐字节副本**，非 HTTP 接口。**本仓库已接入** `src/language/vocabulary.json`（v2：842 / 489 / 76，sha256 `be7de602…a8ea04`） | 用途**只有本地统计查询期合桶**，**不用于上报**。哈希由 `src/test/vocabulary.test.ts` 钉住。规格见 `domains/server-api/references.md`「语言词表」 |
| 4 | **本次无 schema 变更**，语言列继续存原样值 | 已核实：`coding_sessions.language` 保持 `VARCHAR(50)`，无新迁移；归一化在**读取时**发生 |

**这推翻了此前记录的一条判断。** 早先我们写的是「语言标识需与插件端使用同一套命名
（需建语言字典）」——那是错的：服务端已在读取时归一化，本地做任何转换只会制造与服务端打架的数据。
已就地改正 `techContext` / `projectbrief` / `server-api/meta`，并新增写路径不变量 **P10
（客户端只转发事实，不做语义转换）**。

### 早先决策（2026-09-14，用户确认）

1. **本地存储与插件端同一个 SQLite 库** —— `~/.config/code-time-tracker/coding_data.db`
   （已核实存在且含真实数据）；schema 变更权归插件端独占
2. **统计语义照 JetBrains 插件对齐** —— 服务端为裁决者（plugin parity）
3. **插件端做独立的 IDE 端统计** —— 本地视图不依赖服务端可用性

---

## [2026-12-18] AI 产物统一收口到 `.omp/`

- 移除仓库内 `.plans/` 目录；长期主计划迁到 `.omp/plans/code-time-tracker-vscode-development-plan/plan.md`
  （`.omp/` gitignore、不提交）；同步 `AGENTS.md`、`memory-bank/`、`.vscodeignore` 中的引用。
- 规则：所有 AI 工作产物统一放 `.omp/`，不再另起 `.plan(s)` 目录。

## [2026-12-18] code-time-tracker-vscode 完整开发计划

- 新增长期主计划 `.omp/plans/code-time-tracker-vscode-development-plan/plan.md`：
  以 ctt-server 主计划为结构模板、以 `../code-time-tracker` v0.22.2 能力为参照，按 P0–P10 覆盖工程底座、
  共享 SQLite、追踪、本地统计、UI、导入导出、同步基础设施与引擎、隐私诊断、质量发布。
- 计划明确 VS Code 与 JetBrains 的差异边界：采集限制在 VS Code 窗口与文档事件；不采集 OS 全局输入；
  共享 DB 只读写不迁移；设备身份/账号隔离/同步契约列为 P0/P6/P7 的取证与决策门。
- 独立 review 首轮 CHANGES REQUESTED 后已修复 8 项（VSIX 排除 `.plans`、owner/删除决策前移、
  recent 30 天、状态栏五项/项目范围/快捷菜单、同步可选 IDE 元数据、deviceName、领域名等），复审 APPROVE。
- 计划未改代码、未 bump 版本；当前全部为未提交改动。

## [2026-12-18] AGENTS 架构对齐（章节式 §0–§8）

- `AGENTS.md` 从 R1–R32 编号规则重构为与 `ctt-server` 对齐的章节式约束与路由：执行顺序、记忆与产物、
  Git/PR/worktree、协作与并发、代码与依赖、测试、发布、资源清理、速查。旧 R 编号退役，仅历史归档保留。
- `memory-bank/index.yaml` 升到 v2：只做定位（answers / read_when / source_of_truth），移除行数绊线；
  定位层不再承担维护行数的负担。
- `ai-workflow` 五件套同步新流水线：统一交付流水线、主工作树留在 develop、实现进 worktree、
  PR/issue 规范、等待低频 API、人工边界与资源清理；旧的逐次提交授权规则只保留历史说明。
- `.omp/README.md` 改为类别/主题目录布局（`plans` / `design` / `reports` / `research` / `notes` /
  `acceptance` / `requirements`），计划不再平铺，`.omp/` 仍不提交。
- 本轮无代码改动，不触发版本号提升（§6）；独立 review 已通过（APPROVE），当前改动尚未提交。

## [2026-09-21] AGENTS.md 索引化 + memory-bank/index.yaml

参照 `../ctt-web` 的一次加强（AGENTS.md 255 → 160 行 + 新增 `index.yaml`）重构本仓库的
知识索引方式。**没有照抄**——两处按我方情况调整。

**新增 [`memory-bank/index.yaml`](index.yaml)**（定位层，181 行）：

- `entries[].answers` 用**自然语言问题**映射到文件路径，配 `read_when` 与 `source_of_truth`
- `files:` / `domains:` 记录每个知识文件的**行数**——**行数不是目的，不匹配才是信号**：
  索引漂移即绊线触发
- 12 个 entry 覆盖 rules / index / state / milestones / crossCutting / stack / product /
  domainMap + 3 个领域 + skills
- **索引只定位不写结论**（§1 禁两处重复）；`source_of_truth` 直接复用 §1 的回源裁决，
  **不另造一套**

**`AGENTS.md` 561 → 264 行（-53%）**，旧编号规则集（新增索引规则）：

| 手法 | 说明 |
|---|---|
| 规则正文压成「一行 + 指针」 | 每条只留「是什么/怎么做」，`·` 分隔 |
| 删除重复段 | 「知识地图」被 `index.yaml` 取代；尾段「记忆库结构」「约束」与现行 §0/§1 重复 |
| 细则外移 | 逐条落进领域文件，**无孤儿知识**（见下） |
| **红线全留** | 旧编号规则与全部红线仍在文件内；2026-12-18 起改为 §0–§8 章节约束 |

**外移的细则与落点**（每条都在领域文件可查）：

- 旧提交授权自检与翻牌义务 → 已由 §2 统一流水线取代，见 [`ai-workflow/practices.md`](domains/ai-workflow/practices.md)
- master 同步命令、冲突处理、**逐提交甄别非 AI** 脚本 → 同上
- 技能校验命令 + 两个实现细节（`find -L`、`test -f SKILL.md`） →
  [`ai-workflow/references.md`](domains/ai-workflow/references.md)
- 行数阈值与归档流程 → [`domains/README.md`](domains/README.md)
- 宿主 API 完整清单 → [`systemPatterns.md`](systemPatterns.md)（原本就在）

**与 ctt-web 的两处不同**：① 我方**有** `SKILL_GRAPH.md`，为它加了 entry；② ctt-web 的
`domains/README.md` 里明确记着「**领域文件用 Markdown，YAML 只用于索引层**」——
理由是人机共读与既有表格结构，本仓库采纳同一取舍，**未把领域文件 YAML 化**。

**验**：索引 YAML 可解析；12 个 path 全部存在；3 个领域全部有 entry；
行数绊线通过；24 个记忆文件全部收录（9 根级 + 15 领域）；32 条规则升序唯一。

**本轮无代码改动 → 不触发版本号提升**（§6）。

**状态**：✅ 完成并提交（4a1155f），已推送 `origin/develop`。

## [2026-09-20] 漂移校准（状态标记与版本号）

会话起始按 §1 做例行回源，发现两处**实测与记录不符**（最强漂移信号）：

| 记录 | 实测 | 处理 |
|---|---|---|
| `activeContext` / `progress` 3 处状态写「待授权提交」 | 对应提交 `359a6bd` / `bfbf86f` / `c23af0b` **已在 `origin/develop`** | 就地改为实际哈希 |
| `activeContext` 版本写 `0.1.0` | `package.json` = `0.1.1`（`d58e452` 已 bump） | 就地改为 `0.1.1` |

**残留是系统性的，不是手滑**：第 3–7 轮共 **6 处**（每轮一处）。根因是旧规则要求每轮收尾写
「待授权提交」，而该标记**只在未获授权时有意义**——落库后无人翻牌。

| 位置 | 数量 | 处理 |
|---|---|---|
| 活文件（`activeContext` / `progress`） | 3 | 本轮改为实际提交哈希 |
| `memory-bank/archives/**` | 3 | **保持原样**——归档是时点快照，不改写历史 |

> 另有 1 处出现在 `domains/ai-workflow/principles.md`，那是**规则定义本身**（「…+『待授权提交』，
> 然后停」），不是残留。

已把翻牌义务写进 [`domains/ai-workflow/practices.md`](domains/ai-workflow/practices.md)「提交形态」。

`memory-bank/archives/**` 内的同名字样**保持原样**——归档是时点快照，不改写历史。

---

## [2026-09-15] 知识库体系升级（对齐业界实践）→ [已归档](../archives/2026-09-15-knowledge-base-upgrade.md)

对照「让 AI 理解复杂存量系统」实践文章补齐五处缺口，**核心判断：知识先对齐「领域」再谈 RAG**。
**当前仍生效的结论**：① `domains/README.md` 四层阅读路径（业务→架构→系统→基建，**不要跳层**）；
② 事实回源裁决表（现行 §1）；③ 领域文件元数据契约（来源/最后确认/范围/状态，`待确认` 不得
静默升级为事实）；④ 元语消歧（`projectbrief` + 三个 `meta.md`，游标/watermark/nextCursor 必须区分）；
⑤ 漂移检测与自动化边界。过程细节见归档。**提交 `9cee344` → `359a6bd`。**

## [2026-09-14] 第一、二轮（已完结，细节见 `progress.md`）

两次初始化的**过程细节**已沉入 `progress.md`（里程碑）与 `.omp/plans/ai-architecture-plan.md`
（决策与审查记录）。此处只留**当前仍生效的结论**：

- **AI 协作架构**（第一轮）：建立 `AGENTS.md`（规则集，后改为 §0–§8 章节约束）、`memory-bank/`（时间线 5 文件 +
  3 领域 × 5 件套）、`.omp/` 工作目录约定、`.editorconfig` / `.gitmessage`。契约事实**逐条核对
  ctt-server 源码**，发现并记录 8 处文档与源码不一致。双轴独立审查（逻辑 + 风格）首轮均 FAIL，
  3 个 blocker 全部修复——含「push 游标误用作 pull 起点会导致永不收敛」这一条。
- **移除 `.opencode/`**：boot/save 是插件端早期机制，当前工具链不需要；会话初始化改由 §0 约束。
  **本仓库永久不设该目录。**
- **`SKILL_GRAPH.md` 重建**：旧索引有 68 个幽灵条目。从文件系统重新测绘
  **432 个技能**（`~/.agents/skills` 368 + `~/.config/opencode/skills` 64，去重后），
  按能力分 30 类，描述取自技能自身 `description`。零幽灵、零遗漏。由 §7 治理。
- **非 AI 项目内容补齐**：`README.md`（重写）、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、
  `SECURITY.md`、`LICENSE`（**MIT**）、`CHANGELOG.md`。
- **三项架构决策**（写入 `techContext.md`「已决」）：与插件端**同一个 SQLite 库**
  （`~/.config/code-time-tracker/coding_data.db`，已核实含真实数据）、**统计语义照 JetBrains 对齐**、
  **插件端做独立本地统计**。*（其中语言对齐的细节已于第四轮被后端方向更正，见上。）*

---

## 待办线索

- **实现前必须细化**（`techContext.md`「已决」末段）：SQLite 接入方式、空闲检测阈值
- **等待后端**：语言词表快照的对接文档（服务端实现落地后提供）——**收到前不得自行设计格式**
- **首次业务开发前**：先定 SQLite 接地方案（影响打包体积与原生依赖，属 §4 依赖决策）
- **技能索引**：任何时候新增/删除技能后，按 §7 重跑校验命令
