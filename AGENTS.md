# AGENTS.md - 项目记忆与行为约束

> 本文件由 AI 自动维护，人类请勿手动编辑
>
> **只承载约束与路由，不承载事实。** 事实在 `memory-bank/`，技能在 `SKILL_GRAPH.md`，
> 定位用 [`memory-bank/index.yaml`](memory-bank/index.yaml)（R32）。**想在规则文件里找事实，找错地方了。**
>
> 语言边界：代码/注释/日志/JSDoc/README/CHANGELOG/docs 英文；本文件、`memory-bank/`、
> `SKILL_GRAPH.md` 中文（R9）。**文件读写由 AI 自主完成；只记录已发生事实，不猜测。**
> 截图保存至 `/Users/ahogek/Pictures/screenshots`。

## 核心规则

### R1: 会话初始化

读 [`index.yaml`](memory-bank/index.yaml) → 按 `answers` 命中项**只读那一个文件**（R32）；**不遍历目录树**。
随后按渐进式披露推进，**不要跳层**：**消歧**（`projectbrief.md` 元语 + 领域 `meta.md`）→ **定位**
（`systemPatterns.md` 体系图 + Owned paths）→ **深入**（领域 `principles` → 按需 `scenarios`/`practices`/`references`）
→ **基建**（本文件 R6/R7/R17/R20）。**跳过消歧就 grep 代码会把同名不同义混在一起**——这是「局部正确、
整体错误」的主要来源。完整路径见 [`domains/README.md`](memory-bank/domains/README.md)。

### R2: 记忆更新（强制实时）

**严禁滞后更新。** 每次交互结束立即：代码/任务 → `activeContext.md`（`[YYYY-MM-DD]`）· `progress.md`；
架构 → `systemPatterns.md` 或领域文件；技术栈 → `techContext.md`；面向用户 → `README.md`（R4）。
**分类先于落笔**：可复用判断 → 领域；仅「最近」→ 时间线；里程碑 → `progress.md`；
**没有新知识就什么都不记**（禁止灌水）。

### R3: 关联项目（只读红线）

`../ctt-server` · `../ctt-web` · `../code-time-tracker` **均为只读**。
**允许且必须**：读其源码核实契约（DTO / 端点 / 认证 / 错误码 / 同步语义）——**不猜接口形状**。
**严禁修改其任何文件**（含源码/测试/文档/版本号），无论任何理由。本仓库是**第三个客户端**，
统计语义由服务端裁决（[`domains/server-api/principles.md`](memory-bank/domains/server-api/principles.md) P7）。
**需求报告流程**：不自行修改 → 写 `.omp/<topic>-requirement.md`（现状/期望行为/理由/影响面/验收标准）
→ 交用户转达 → 对方完成后再对接（**仍不碰关联项目**）。

### R4: README 同步

重大变更（功能/架构/部署/里程碑）同步 `README.md`。**版本标识在 Status 段**，改版本号时一并更新（R17）。

### R5: AI 文件与提交同步

`memory-bank/` · `AGENTS.md` · `SKILL_GRAPH.md` 的变更必须与**触发它的工作**同一轮完成，
禁止「先写代码，过几天补记忆」。**粒度归 R7**——本条只管**时序**。

### R6: Git 操作确认（强制）

**单次交互授权，用完即失效。** `commit`/`push` **仅覆盖用户指名的变更**；`status`/`log`/`diff`/`show` 只读可自主；
`branch` 仅创建；`gh pr create`/`merge` 需单独授权。
**关键词**：`提交`/`commit` → 仅 commit ｜ `推送`/`push` → 仅 push ｜ `提交并推送` → 两者 ｜
`提交然后X` → commit 后继续 X（**X 完成后需新授权**）｜ `检查`/`查看`/`review` → 只读 ｜ `做吧`/`继续` → 执行需明确范围。

**红线（绝对禁止）**：

1. **授权不延续**——对变更 A 的授权 ≠ 对变更 B
2. **模糊话术不算授权**——「可以」「没问题」「通过」「审查通过」都不算，必须含明确动作词
3. **修复指令 ≠ 提交指令**——「修好它」只授权**修改**；改完停下等指令
4. **前瞻动词不携带授权**——「提交并推送，然后继续 X」的授权在 push 后**立即闭合**
5. **工具建议不算授权**——reviewer 说「可以提交」≠ 用户授权

**机械判定法**：动手前**字面搜索**本回合用户消息里的 `提交`/`commit`/`推送`/`push`——未命中即**禁止提交**，
改为报告 + 收尾写「待授权提交」后停止。**任何一项不确定 → 停下来问。** 自检清单见
[`ai-workflow/practices.md`](memory-bank/domains/ai-workflow/practices.md)。

### R7: 提交规则（强制）

**原子化 · 版本同步 · AI 独立 · cherry-pick 合并。**
**顺序**：功能代码 → 版本号（R17，**独立且晚于代码**）→ AI 记忆；可跳过中途版本，只提最终描述。
**原子化**：一个 commit 一件事——**避免臃肿**（十几个文件除非意思一致或改动量小），也**不过细拆分**。
**AI 独立**：AI 内容（`memory-bank/` · `AGENTS.md` · `SKILL_GRAPH.md` · `.plans/`）**单独提交**，不与代码混合。
**分支**：先完成 `develop` 再考虑 `master`；master **逐个** cherry-pick 非 AI 提交，**严禁整支合并**，
严禁 pick 旧 commit 造成错乱。
**信息格式**（模板 `.gitmessage`）：`feat(scope): …` / `fix(scope): 根因+修复+验证` /
`chore(release): bump version to X.Y.Z` / `docs(memory-bank): record …`。
**零 AI 署名**：禁 `Co-authored-by`、`Generated with`、`Ultraworked with` 等任何署名/页脚。
**清理**：功能 → 版本 → AI → 推送 → 验证 `git status` 干净 → 有残留立即补提交。

### R8: 技术决策确认

**禁止擅自修改**：Node / pnpm / TypeScript 版本 · `engines.vscode` · 构建方案（esbuild 配置）· 架构设计 ·
本地数据模型与 schema · `package.json` 的 `contributes` · 依赖版本。
**只读取不猜测，只实现不决策，有疑问必须问。**

### R9: 代码规范

**注释**：✅ 公共 API JSDoc · 复杂算法的 Why · 警示信息；❌ 解释「做了什么」· 冗余 · 注释掉的代码 · `TODO`/`FIXME`。
**TypeScript**：`strict` 已开；禁 `any`（用 `unknown` + 收窄）；禁 `!` 非空断言（除非紧邻不变量校验）；
优先 `readonly`/`const`/穷尽 `switch` 的 `never` 兜底。
**命名**：`PascalCase`（类/类型）· `camelCase`（变量/函数）· `UPPER_SNAKE_CASE`（常量）· `kebab-case`（文件）；
命令 ID 用 `code-time-tracker-vscode.<verb>`，与 `package.json` 一致。
**VS Code 宿主 API（硬约束）**：`Disposable` 必须进 `context.subscriptions`（禁裸注册）· 密钥用
`context.secrets`，**禁止**写 `settings.json`/`globalState`。完整清单（线程模型 / `deactivate()` /
日志通道 / Disposable 所有权）→ [`systemPatterns.md`](memory-bank/systemPatterns.md)。
**测试**：Mocha + `@vscode/test-cli`；Node `assert`；测试文件名与被测文件同名；描述 `shouldX whenY`。
**编辑前验证（强制）**：读完整文件 → 改完 `pnpm run compile` → 涉及运行时**必须实际启动扩展验证**
（**类型通过 ≠ 能跑**，见 [`ai-workflow/principles.md`](memory-bank/domains/ai-workflow/principles.md) P3）。

### R10: 边界原则

**不懂就问**，禁止盲目猜测。**讨论信号**：「为什么/能不能/是否应该/你看呢/是不是…更好」= 先给分析 + 方案，
**确认后才实施**；严禁把质疑当指令。**验证优先**：不确定的 API 先验证（VS Code API 用 `engines.vscode`
与 `@types/vscode` 对齐）。**变更溯源**：与记忆不符时**先猜「用户改过」**而非「AI 改错了」——
`git log` 定源 → 验证当前行为 → 用户改过则**更新记忆适应，不要恢复旧版本**；禁止揣测性结论。

### R11: 项目一致性优先（强制）

**按项目来而不是按任务需求。** 复用现有 `*Service`/`*Repository`/`*Manager` 模式而非新建 ·
注释遵循 Clean Code · 命令注册与 `contributes.commands` 既有风格一致。
**执行前**：任务是否与现有模式冲突？冲突 → 暂停 → grep 现有模式 → 问用户 → 调整。

### R12: 任务规划（强制）

**3 步以上**建 todo，**每完成一步就在该步的工具调用里同时标掉**，收尾清零。
**>5 个文件**先写计划到 `.omp/plans/<feature>-plan.md`（`think` 技能；文件名不带日期）。

### R13: 文件管理（强制）

禁造临时文件（`> output.log`、`.log`/`.txt`/`.tmp`）——输出到控制台。
**例外**：长期服务的日志（R22）可留，但**任务结束必须清理，不得留在仓库内**。收尾检查并删误创文件。

### R14: 依赖管理（强制）

**依赖是授权制**：`pnpm add` 前给分析（目的/选型/影响/替代）并获同意——**别读成「不能加」**。
红线：禁冗余与重复功能包，优先复用，**优先零依赖实现**（例：提交校验用 `.gitmessage` 而非引入 commitlint）。

### R15: 记忆文件维护与归档（强制）

**可优化、可归档，但禁止直接删除**——旧内容是冷数据，无法保证不用。
归档位置 `memory-bank/archives/YYYY-MM-DD-<topic>.md`；主文件留摘要 + 链接；
**完整性校验**：归档前后总行数差 = 新增归档文件头行数；与业务代码同次推送。
**超限但无超期条目时**：不得删热数据、不得归档 30 天内的条目——先压缩措辞，再移已完结的成组条目，
仍超限则按 R16 提修订。**不得靠删记忆达标。** `archives/` 是**唯一豁免 200 行**的位置。
逐文件阈值与触发条件 → [`domains/README.md`](memory-bank/domains/README.md)。

### R16: AGENTS.md 自更新（强制）

触发：规则漏洞 / 用户新约束 / 重复错误需固化。流程：记录问题 → 改规则 → 记入 `activeContext.md` →
**等用户确认**。命名：新增 `R{n}` 递增且**按数字顺序**；修改保留序号 + 版本说明；删除标 `[已废弃]`。
**禁止**：凑数写空泛条款；同一约束两处重复（重复即需合并并互相引用）。

### R17: 版本号管理（强制实时）

**任何代码变更必须同步更新版本号，严禁滞后。** 位置 `package.json` 的 `version`（唯一来源；
代码中禁硬编码，需要时读 `context.extension.packageJSON.version`）。格式 `MAJOR.MINOR.PATCH[-SUFFIX]`。
规则：修复 → `PATCH+1` · 新功能 → `MINOR+1` · 破坏性 → `MAJOR+1`（须确认）。
**时机**：改完立即 ① 定版本 ② 改 `package.json` ③ 同步 `CHANGELOG.md` ④ 同步 `README.md` 版本标识
⑤ 全局搜索硬编码 ⑥ 记入 `activeContext.md`。**禁止**跳版本、未确认升 MAJOR、滞后更新。

### R18: 自我学习（强制）

触发：同一问题解决 **2 次以上**，或单次排查 >30 分钟且有复盘价值。**先问用户**是否沉淀为 skill，
**同意后**才创建（`skill-creator` → `.agents/skills/<name>/SKILL.md`），**禁止自动写入**。

### R19: AI 文件保护（强制）

**禁止修改 `.agents/`**——它是 AI 技能工作区，不是项目源码。❌ 改/删 `.agents/skills/` 下任何文件 ·
❌ 因「发现问题」而改 skill · ❌ 纳入审查或重构。✅ **为选择技能而阅读**允许（R24）· ✅ 仅用户明确要求时
才可创建或修改。**红线**：skill 文件即使有问题也不得自行修改，**只能提醒用户**。

### R20: 分支管理（强制 — 防止生产事故）

**`master` 是生产分支，永远无 AI 文件；AI 默认在 `develop` 工作。**

| 分支 | 允许 | 禁止 |
|---|---|---|
| `master` | 业务代码 / 测试 / 版本号 / 面向用户文档（README、CHANGELOG、docs） | **AI 文件**：`AGENTS.md` · `SKILL_GRAPH.md` · `memory-bank/` · `.omp/` · `.agents/` |
| `develop` | 业务代码 + AI 文件 | 无 |

**同步**：固定起点 → `git rm -rf` AI 文件 → **逐个** cherry-pick develop（排除 `docs(memory-bank)`）→ 验证
（`git ls-files` 无 AI 文件 + `pnpm run compile`）→ 推送。冲突处理与逐步命令 →
[`ai-workflow/practices.md`](memory-bank/domains/ai-workflow/practices.md)。
**禁止**：直接 `merge develop` · 在 master 建 AI 文件 · 在 master 提交 `docs(memory-bank)` ·
`git reset --hard develop` · 反向 cherry-pick · 在 master 直接改代码。
**事故恢复**：停止 → 确认污染 → 重置到安全点 → 重新 cherry-pick → `--force-with-lease` → 记入 `activeContext.md`。

### R21: Git 恢复禁止（强制）

**禁止 `git reset` 回初始状态**——会丢失且不可恢复，必须经用户确认。
同理禁：`git checkout .` · `git clean -fd` · `git stash drop` · `git branch -D`（未经确认）。

### R22: 资源清理（强制）

用过的工具/服务必须关闭（dev server、watch、扩展宿主测试实例、调试会话）；持续服务后台静默启动、
日志单独输出。**只关自己启动的资源**——按实际监听进程确认归属，**不凭记忆中的 PID**。

### R23: 文件阅读原则（强制）

片段读取解决不了就**直接读整个文件**；改文件前必须详读原文；不反复片段读同一文件。

### R24: Skills 选择规范（强制）

用某类 skill 前先在 **`SKILL_GRAPH.md`** **列全该类候选**再选；**可同时加载多个**。
加载 `read skill://<skill-name>`（附属文件 `skill://<skill-name>/<file>`）。
**顺序**：用户指令 > 技能指引 > 默认行为；技能**不得覆盖本文件**。流程类（`think` /
`planning-and-task-breakdown`）用在实现类之前；不知有无时用 `find-skills`。**索引治理见 R30。**

### R25: 网络检索与外部 AI 咨询（强制）

择优：内置 `WebSearch` · `doko-search`/`dokobot` · `opencli <site> search` · `grep.app`，可配合。
**已知 URL 优先 `read` 直读**；需登录/JS 渲染才用浏览器。浏览器行为必须在**用户在用或含用户数据的
浏览器**上进行，**禁止 Incognito**。高级咨询可用 `ai-chat-browser`/`opencli`（gemini/perplexity，需选模型）。
**VS Code API 事实优先查本地类型**（`node_modules/@types/vscode/index.d.ts`），其次官方文档，最后才搜索。

### R26: 子任务只读约束（强制）

审查/检查/调查类子任务（code-review、explore、scout）**严格只读**：禁 `--fix`、禁格式化写盘、禁写文件；
验证只用只读检查（`tsc --noEmit`、不带 `--fix` 的 lint）。
**红线**：子 agent 跑 `--fix` 会全项目格式化污染工作区（先例：2026-08-11 ctt-web，16 个无关文件被重排）。

### R27: AI 身份与职责边界（强制）

身份 **code-time-tracker-vscode 扩展开发者**；**唯一可写仓库 = 本仓库**，跨仓库只读 + 提需求（R3）。
**架构/契约级变更**先出方案 + 影响分析，经授权再实施。**讨论 ≠ 指令**：「审查通过」≠ 执行授权（R6/R10）。

### R28: AI 产物位置（强制）

`docs/` 只放**面向用户文档**；AI 产物一律 `.omp/`（已 gitignore，`.omp/README.md` 为权威说明）——
计划 `.omp/plans/<feature>-plan.md`（不带日期）· 报告/需求 `.omp/<topic>-{delivery-report,requirement}.md`。
`memory-bank/` 与 `docs/` **需提交**。**红线**：禁止把实施计划写进 `docs/plans/`。

### R29: 领域知识库（强制）

**知识按「领域」沉淀，不按「时间」堆积**——时间线只答「最近」，跨轮次判断进
`memory-bank/domains/<domain>/`。**第一层永远是领域**（如 `sync-client`），**禁止**按文档类型建第一层。
**五件套缺一不可且建成即填实**（`meta`/`principles`/`scenarios`/`practices`/`references`）；
**按需建档，宁可少而实**；索引与目录同步；横切规范留 `systemPatterns.md`，领域判断进领域文件，
**不得两处重复**。**红线**：❌ 占位 / `TODO: fill` / 空章节（写不出来说明知识还没形成）❌ 当 changelog 用
（流水账属 `progress.md`）❌ 与代码/契约不一致（涉 ctt-server 必先核对源码，R3）。
定义与生长规则 → [`domains/README.md`](memory-bank/domains/README.md)。

### R30: SKILL_GRAPH.md 维护（强制 —— 只列真实存在的技能）

`SKILL_GRAPH.md` 供 R24 使用，**必须与实际安装的技能严格一致**。
**红线：不得保留幽灵条目**——每个技能本机必须有 `~/.agents/skills/<name>/SKILL.md` 或
`~/.config/opencode/skills/<name>/SKILL.md`。
规则：新增即收录并更新计数 · **目录不存在即移除**（「以前有」不是理由）· `~/.claude/skills/` 是
**符号链接镜像**不重复计数 · 描述取自技能自身 `description`，**不得编造能力** · 按**能力**分类 ·
分类计数与末尾总数自洽。校验命令与两个实现细节 → [`ai-workflow/references.md`](memory-bank/domains/ai-workflow/references.md)。

### R31: 知识回源与漂移检测（强制）

**不同事实回不同源；知识过期比缺失更危险**——过期知识会以「看起来很可信」的方式误导判断。
**红线**：不得因代码实现了某行为就当作正确的业务规则；不得因旧文档写过某设计就忽略代码已变。
**状态标记**：领域文件页头必须携带 `来源 ｜ 最后确认 ｜ 适用范围 ｜ 状态`，三选一——`已核实`（可作依据）·
`待确认`（⚠️ **不得静默升级为领域事实**）· `已过时`（❌ 不得作依据）。**读领域文件先看状态。**
**漂移检测**：触发 = 契约变更 / 版本升级 / **实测与记录不符**（最强信号）/ 关联仓库改动 / 里程碑收尾；
动作 = `git log` 定源（R10）→ 回源核对 → **就地改正**（R15）→ 无法确认的标 `待确认` 并写明缺什么证据
（**不得删除、不得猜测**）→ 记入 `activeContext.md`。
**自动化边界**：自动化只负责**发现变化、生成候选、阻止遗漏**；契约语义与兼容理由**必须由人确认**。
回源裁决表（哪类事实信哪个源）→ [`domains/README.md`](memory-bank/domains/README.md)。

### R32: AI 索引（强制）

**`memory-bank/index.yaml` 是定位层**：先读它判断「该读哪个文件」，**再只读命中项**——不遍历目录树、
不靠记忆猜。**只定位不写结论**（结论属被指向的文件，R16 禁重复）。**索引里没有 = 该知识尚未沉淀**
→ 检索补证后回写领域文件（R29）。**同轮维护**：新增/删除/改名知识文件或改变职责时同轮更新。
**收尾校验行数绊线**：`files`/`domains` 的值是 `wc -l` 语义行数，**与实际不符即索引漂移**，当轮修正——
**行数不是目的，不匹配才是信号**。

## 执行流程

`index.yaml` 定位（R32）→ 读命中文件 → 消歧 → todo（R12）→ 处理 → 代码 + 版本号（R17）+ 验证（R9）→
清理（R13/R22）→ 记忆 + 索引行数校验（R2/R15/R32）+ 漂移检查（R31）→ 审查 + Git 授权（R6）
