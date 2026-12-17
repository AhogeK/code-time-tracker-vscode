# ai-workflow — meta

> 来源：本仓库 `AGENTS.md` + `../ctt-web` / `../ctt-server` 的规则演化（含事故记录）
> 最后确认：2026-12-18 ｜ 适用范围：本仓库的 AI 工作过程（非产品） ｜ 状态：**已核实**

## Boundary

Agent 在**本仓库内**如何工作：知识存在哪、怎么保证不漂移、工作如何被版本化与提交、如何被验证、
允许触碰什么。本领域讲**工作过程**，不讲产品。

**In scope**：记忆/知识维护、版本管理、提交粒度、分支与 worktree、验证证据、资源归属、只读边界、
多 agent 协作与效率。

**Out of scope**：

- 扩展本身的架构约定 → [`systemPatterns.md`](../../systemPatterns.md)
- 如何与后端交互 → [`server-api`](../server-api/meta.md)
- 同步引擎实现 → [`sync-client`](../sync-client/meta.md)
- 规则条文本身（在 `AGENTS.md`）—— 本领域承载规则**背后的实践与陷阱**，以及让规则站得住的理由

## Owned paths

| 路径 | 角色 |
|---|---|
| `AGENTS.md` | 约束性规则与路由（§0–§8），AI 维护 |
| `SKILL_GRAPH.md` | 技能索引（§7 治理），只列实际存在的技能 |
| `memory-bank/index.yaml` | 定位层：问题 → 文件，不承载结论 |
| `memory-bank/*.md` | 时间线层：状态、进度、横切模式 |
| `memory-bank/domains/` | 领域层：五件套知识 |
| `memory-bank/archives/` | 从时间线层冻结出来的历史 |
| `.omp/` | 本地 AI 工作产物（gitignore，不提交）；含长期主计划 `.omp/plans/code-time-tracker-vscode-development-plan/plan.md` |
| `.editorconfig`、`.gitmessage`、`.gitignore` | 仓库卫生 |

> 本仓库**没有** `.opencode/`：会话命令那套是 `../code-time-tracker` 早期使用的机制，
> 当前工具链不需要。会话初始化由 `AGENTS.md` §0 与 `memory-bank/index.yaml` 约束。

## 元语与消歧

**先消歧，再检索。** 本领域的词看着都懂，但**误读的代价是流程性错误**。
下表左列是本仓库的确定含义，右列是**必须区分**的近似说法。

| 元语 | 本领域的确定含义 | 别名 / 口语 | **非同义词（必须区分）** |
|---|---|---|---|
| **时间线层** | `memory-bank/` 顶层文件，回答「最近发生了什么」 | 「记忆」「memory」 | **领域层** —— 持久判断，不随时间失效 |
| **领域层** | `memory-bank/domains/` 五件套，回答「这里什么是真的」 | 「知识库」 | 时间线层；**也不是 changelog** |
| **横切规范** | 适用于所有模块的约定 → `systemPatterns.md` | 「规范」 | 领域专属判断 —— 重复即会漂移 |
| **原子提交** | 一个 commit 一件事，可独立理解与回滚 | 「小提交」 | **「拆得越细越好」不是它的含义** —— 过细无意义 |
| **验证证据** | 测量值 / 实际运行输出 / 截图 | 「测过了」 | **类型检查通过** —— 对 VS Code 集成「能编译 ≠ 能跑」 |
| **主工作树** | 始终停在 `develop` 的工作树，用于调度、只读、AI 文档与合并 | 「当前目录」 | 实现 worktree —— 必须在 `.worktrees/<topic>/` |
| **人工边界** | 口令/生物验证/MFA/必须本人登录的账号控制台/只有用户持有的新凭据 | 「需要用户」 | 可由 agent 自行完成的 SSH、sudo 会话、本地文件、脚本 |
| **回源** | 以当前代码/配置/一手文档核对记忆与结论 | 「查资料」 | 把旧记忆或转述当作事实 |
| **归因漂移** | 用「这应该是错的」掩盖「用户改过」 | 「记忆过时了」 | 真正的记忆过期 —— 先 `git log` 判断是哪种 |

### 边界

- 本领域**只讲过程**，不讲产品；产品语义在 `../server-api` 与 `../sync-client`
- **规则条文在 `AGENTS.md`**，本领域承载规则背后的**实践与陷阱**，以及让规则站得住的理由

## Where to start

| 要做什么 | 读哪个 |
|---|---|
| 即将改动任何东西 | `scenarios.md`（哪条流程适用） |
| 决定知识记到哪 | `principles.md` P4–P6 |
| 提交 / 版本化 / 分支 | `practices.md`，再看 `AGENTS.md` §2、§6 |
| 查一个记住的细节 | `references.md` |
| 想知道某个规则为什么存在 | `principles.md`（含事故记录） |
