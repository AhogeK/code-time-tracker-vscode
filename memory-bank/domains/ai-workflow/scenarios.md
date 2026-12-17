# ai-workflow — scenarios

> 来源：本仓库已实际执行的流程 + `../ctt-web` 的 ai-workflow 场景清单
> 最后确认：2026-12-18 ｜ 适用范围：遇到具体工作情境时的判断路径 ｜ 状态：**已核实**

触发 → 判断 → 动作。

## S1. 会话开始

1. 读 `memory-bank/index.yaml`（定位层），按 `answers` 命中项读取；先读 `projectbrief` 与领域
   `meta.md` 做消歧，再按需读取 `systemPatterns` / `techContext` / 领域文件。
2. 读 `AGENTS.md` 规则 —— 它们是**约束**，不是背景资料；不要盲遍历目录或先 grep 代码。
3. 3 步以上建 todo，`>5` 个文件先写 `.omp/plans/<topic>/plan.md`。
4. 主工作树确认在 `develop`；需要实现时创建 `.worktrees/<topic>/` 并在其中操作（顺序任务也使用）。

## S2. 改动代码

1. 先读完整文件（`AGENTS.md` §4/§5）—— 片段阅读产出的局部修复会破坏全局不变量。
2. 匹配现有模式；**不要**在已有约定旁引入第二套约定（`AGENTS.md` §4）。
3. 按 P3 验证 —— 证据类型匹配变更性质；改动类型/宿主 API 时跑 `pnpm run compile`，
   行为/宿主交互还要跑相关 `pnpm run test` 或 Extension Development Host。
4. 同一轮内更新 `package.json` 版本号（§6，若代码变更）与时间线层（§1）。
5. 完成本地门后按 §2 统一流水线提交/推送/PR；有阻塞或 require-human 边界时明确停下。

## S3. 提交与 PR

1. 确认工作在正确分支/worktree；主工作树不承载实现。
2. 检视 diff；确认没混入敏感、隐私或无关内容；privacy scan 不能命中宿主 IP/家目录/token。
3. 拆成原子提交：**代码**（一个连贯变更）→ **版本号** → **记忆**（§2）。
4. 提交信息：约定式前缀，subject ≤72 字符，body 说明**为什么**；**绝不**添加 AI 署名或 co-author 页脚。
5. 先在 `develop` 提交；`master` 只接受逐个 cherry-pick 的非 AI 提交（**永不**整分支合并）。
6. PR 标题描述性英文句子；正文包含 Summary / Verification / Residual risk / Checklist；开 PR 前同步基线。
7. 收尾：分支/worktree/PR 状态已核对，工作树回到 `develop`，不再需要暂时资源已清理。

## S4. 收到关于刚交付内容的反馈

1. 当成**报告**处理（P7）：改任何东西之前先取证据 —— 测量当前行为（实际输出、日志、截图），
   不要从意图出发辩护。
2. 区分两种失败：**方向错了** vs **执行错了**。修法相反，猜错浪费一轮。
3. 用户提出某个方向（「用统一渐变」「加内部滚动」）要认真对待 ——
   一个曾被否决的建议再次出现，说明当时的否决是错的。
4. 修复有取舍时**说出取舍**，不要默默选一个。

## S5. 「这边做不到」

1. 先用两次对照实验确认（不要先假设）。
2. 确实是能力缺口 → 写**需求报告**（`.omp/requirements/<topic>/requirement.md`，五段齐全），交给用户（§3）。
   不要伪造、不要在本仓库绕过去硬凑、不要碰关联仓库。
3. 同时让本仓库对限制**诚实**（注释/README 说明），而不是悄悄不一致。

## S6. 一轮结束后的知识维护

1. 分类：这是持久事实、决策规则、坑，还是仅近期历史？
   - 持久 → 领域文件（`principles` / `scenarios` / `practices` / `references`）
   - 近期 → `activeContext.md`
   - 里程碑 → `progress.md`
   - 无新知识 → **什么都不记**（不要灌水）
2. 主题已存在则**更新原条目**，绝不追加第二个互相竞争的版本。
3. 检查行数上限，超限时按 `domains/README.md` 的归档流程处理；同步 `index.yaml`（不记行数）。

## S7. 文件超出限额

1. 按性质拆分：**持久判断** → 领域；**历史** → `memory-bank/archives/YYYY-MM-DD-<name>.md`；
   **状态** → 一段简短现状。
2. 重写该文件为「状态 + 主题摘要 + 横切教训」。
3. 更新末尾的归档指引行，保证链路可追溯。
4. 完整性校验：归档前后总行数差 = 新归档文件头行数。

**注意**：文件超限但无超期条目时，**不得**为此归档热数据，也**不得**删内容 ——
先压缩措辞，再考虑把已完结的成组条目移入归档（`domains/README.md`）。

## S8. 启动 / 停止后台资源

- 长驻服务（`pnpm run watch`、Extension Development Host、`vscode-test` 宿主）：
  **后台静默启动**，日志走控制台 / Output Channel —— **不要**重定向到文件（§7/§1）。
  唯一的例外是确有必要留痕时，允许的长期服务日志文件，且**任务结束必须删除**。
- **绝不让命令挂起等输出**：前台等待会让整轮卡住。
- 收尾：按命令**行**匹配自己启动的进程再停；**不要**凭端口或记忆中的 PID 杀进程。
- 临时配置/令牌/载荷：删除。持久助手（测试账号、脚本）：保留并复用。
- 浏览器按 §7：用户 Chrome、无 incognito、不得全屏/置顶；工具创建窗口按 ID 删除并停 daemon。

## S9. 某个被跟踪文件显示已修改，但你没编辑过

症状：`git status` 列出你从未打开的文件 —— 当前仓库的典型嫌疑人是
`pnpm-workspace.yaml`（出现 `<package>: set this to true or false` 之类占位），
随后 `git checkout` 因该文件有本地改动而拒绝执行。

那是 **pnpm 的占位符**，不是谁的编辑。避免与处理：

1. `git checkout -- <file>` 恢复，然后重试原本要做的 checkout。
2. 本仓库已在 `pnpm-workspace.yaml` 固定 `allowBuilds` 决策，降低触发概率。
3. 确实需要批准新的构建脚本 → `pnpm approve-builds`，**那次是真的配置变更**，可以提交。
4. **不要在历史提交上跑包管理脚本**：`node_modules` 共享而 workspace 配置按提交，二者不匹配时
   pnpm 会改写该文件。
