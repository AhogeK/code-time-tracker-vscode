# ai-workflow — practices

> 来源：本仓库工具链**实测**（pnpm / tsc / eslint / esbuild / @types/vscode）+ `../ctt-web` 的实践集
> 最后确认：2026-12-18 ｜ 适用范围：可直接照做的命令、参数与坑 ｜ 状态：**已核实**

## 统一交付流水线（AGENTS.md §2）

计划 → 评审计划 → 实施 → review 修改 → 本地门 → 提交推送 → PR（按需）→ review PR → 合并结束。

- 提交、推送、PR 创建/合并按流水线和本地验收执行，不再逐次等待用户授权；人工边界仅限
  `AGENTS.md` §2（口令/生物验证/必须本人登录的账号控制台/只有用户持有的新凭据）。
- 3 步以上建 todo；`>5` 个文件或跨模块先写 `.omp/plans/<topic>/plan.md`。
- 提交前必须能让 reviewer 复核：变更、验证命令与输出、残余风险、边界/未执行项。
- 旧的逐轮提交授权规则已退役；历史归档中的 R 编号只作快照。

## 分支与 worktree（AGENTS.md §2）

- AI-only/人机共读文档（`AGENTS.md`、`memory-bank/`、`SKILL_GRAPH.md`）可在 `develop` 直接落盘；
  AI 工作产物（`.omp/`，含长期主计划）只存本地、不提交。
- 非 AI 代码/配置/测试用 `feature/<kebab>`、`fix/<kebab>`、`hotfix/<kebab>` 或实际发布用的
  `release/<version>`，并在 `.worktrees/<kebab-purpose>/` 内完成。
- **主工作树始终留在 `develop`**；任何实现都在对应 worktree 内编辑、构建、提交。
  worktree 按当前任务创建（顺序任务也使用）；不得为预览或“以后可能用”预先创建；任务完成、失败或取消后
  立即 `git worktree remove` 并删除分支。
- 同步只用 `git merge --ff-only` / `git pull --ff-only`；禁止 `git reset --hard` 等不可恢复操作。
- PR 阶段固定一个实现 owner 与 reviewer；finding 按根因汇总，一轮修完只 push 一次。

## 提交形态与顺序（AGENTS.md §2 / §6）

```
feat(tracker): <改了什么>              # 代码 —— 一个连贯变更
chore(release): bump version to X.Y.Z  # 版本 —— 独立提交，且永远在代码之后
docs(memory-bank): record <记了什么>    # AI 记忆 —— 绝不与代码混在一起
```

- Subject ≤72 字符；body 说明**为什么**，附上支撑结论的测量值。修 bug 时 body 回答：根因、修复、验证。
- **零 AI 署名**：无 `Co-authored-by`、无 `Generated with`、无任何页脚。
- PR 标题是描述性英文句子，禁止 `type(scope):`；PR 正文 `Summary / Verification / Residual risk / Checklist`。
- issue 正文 `Summary / Expected / Actual / Evidence`；类型/区域/优先级用 labels。
- 提交后核对 `git show --stat --oneline HEAD`，确认代码 → 版本 → AI 的顺序；只改 AI 记忆与规则文件的提交
  不单独 bump 版本，随下一次产品交付体现。

## 版本号与发布（AGENTS.md §6）

- **每次交付都要有版本更新**：进入发布产物的改动（代码、UI、文档、资产、依赖）都伴随一次版本更新，
  更新哪一位由内容决定：修复/文案/样式/资产/文档 → PATCH；新功能/命令/设置/行为扩展 → MINOR；
  破坏性变更（配置、数据格式、命令或同步契约）→ MAJOR（须独立评审）。只改 AI 记忆与规则文件的提交
  随下一次产品交付体现，不单独升版本。
- **发布前只走 0.x**：`1.0.0` 保留给首个公开正式版（条件见 AGENTS.md §6），与家族其他产品一致
  （ctt-server、ctt-web、JetBrains 插件均为 0.x，已发布也未到 1.0）。未达条件不得出现 1.x。
- **未发布不得伪装成已发布**：发布前不打 tag、不建 GitHub Release；CHANGELOG 未发布内容归入
  `## [Unreleased]`，不写成带日期的已发布版本，也不链接到不存在的 release。
- **版本显示必须无歧义**：README、CHANGELOG、hero 徽标展示的版本号与 `package.json` 一致并标明
  「已发布 / 未发布」；扩展内（如诊断报告）只展示 `package.json` 的版本号——发布状态是仓库事实，写在
  文档里，不写进产物；宿主版本（VS Code `1.x`）不得出现在会被读成本扩展版本的位置（hero 徽标、标题
  附近、状态行）。`scripts/preflight.sh` 的版本门禁校验 README、hero、CHANGELOG 与 `package.json` 同版。
- **踩过的坑**：hero 徽标只放宿主要求 `VS Code ^1.137.0`，被用户当成扩展自身的 1.x 版本号。版本号必须
  出现在产品名旁边并自带发布状态；宿主版本只能留在 README 的 Requirements/Compatibility 段。
- **渲染图与源文件要绑住**：hero 是光栅图，改了 `hero.svg` 必须跑 `pnpm run render:hero`（同时刷新
  `assets/readme/hero.lock`），门禁会比对两份哈希，避免源改了图没改还发出去。
- **门禁必须能被证伪**：每个版本漂移场景（版本号缺失/残留、宿主版本混入徽标、hero 源与图不一致）都要
  实测过「会失败」，并把失败信息与修复命令写进提示语；只验证「当前状态通过」等于没验证。

## master 同步（AGENTS.md §2）

`master` 只收非 AI 内容；按 AGENTS.md §2 每个可独立验收阶段就开一次 master 交付 PR（不积压多个阶段），
但 tag 与 GitHub Release 只在里程碑或明确发布阶段产出。

```bash
git worktree add .worktrees/master-sync master
cd .worktrees/master-sync
# 起点必须是 master 的真实尖端，不是旧 develop 提交
git cherry-pick <feat-hash> <version-hash>          # 逐个，排除 docs(memory-bank)
git diff develop master --stat -- src/ package.json README.md CHANGELOG.md   # 必须为空
cd <main-worktree>
git worktree remove .worktrees/master-sync
```

**冲突处理**：memory-bank 冲突用 `git rm -f`；版本号冲突用 `--theirs`。

**逐提交甄别非 AI**（避免把 AI 提交带进 master）：

```bash
for c in $(git rev-list --reverse origin/develop..develop); do
  git show --pretty=format: --name-only $c | grep -qE '^(AGENTS\.md|SKILL_GRAPH\.md|memory-bank/|\.agents/|\.omp/)' \
    && echo "$c 含 AI（不得 pick）" || echo "$c 非 AI ✓"
done
```

**推送前验证**：在临时 worktree 中 `git ls-files` 无 AI 文件 + `pnpm run compile` 通过 + 远端 `git ls-tree origin/master`
不含 AI 文件。严禁整分支合并 develop；禁止误 pick 旧提交。完成后清理临时分支/worktree 并回到 develop。

## 验证配方（本仓库）

| 目的 | 命令 / 方法 |
|---|---|
| 类型 | `pnpm run check-types` |
| Lint | `pnpm run lint` |
| 构建 | `pnpm run compile`（= 类型 + lint + esbuild） |
| 生产构建 | `pnpm run package` |
| 宿主测试 | `pnpm run test`（真实下载并驱动 VS Code）；链接 worktree 从主仓库 cwd 用 `--config .worktrees/<name>/.vscode-test.mjs` |
| 本地门禁 | `pnpm run preflight` = worktree guard + compile + 隐私扫描；`bash scripts/preflight.sh --test` 再跑宿主测试 |
| 扩展实机行为 | VS Code 中 `F5` → Extension Development Host，手动执行命令并观察 |
| 本机 yabai 宿主验收 | 启动隔离 profile 的 Extension Development Host 后，先按本进程 PID 查 `yabai -m query --windows --pid <pid>` 的窗口 id/`is-floating`/宽高；按需 `yabai -m window <id> --toggle float`（或不受管理）并显式设置/确认正常宽高后才截图/缩放/交互；不要把操作者自己的 VS Code 窗口纳入测试，结束按 PID 清理 |
| 扩展日志 | Output 面板选中扩展的输出通道（`LogOutputChannel`） |

**提交前必跑**：`pnpm run preflight`（内含 `pnpm run compile`）。仅类型通过不够 —— lint 会拦住未使用的变量与风格漂移。
涉及行为或宿主 API 的改动还要跑相关测试 / 真实 Extension Host。当前仓库没有 CI；不要伪造 CI 全绿。

## 验证一个 VS Code API 行为

类型定义是**版本一致的事实来源**，比搜索可靠：

```bash
# 先查本地类型定义（与 engines.vscode 严格对应）
grep -n "onDidChangeTextDocument" node_modules/@types/vscode/index.d.ts
```

顺序：**本地 `@types/vscode` → 官方文档 → 网络搜索**（`AGENTS.md` §4）。
本地类型与 `engines.vscode` 来自同一版本，不会出现文档描述新版本 API 而宿主不支持的陷阱。

**类型通过 ≠ 能跑**：事件是否触发、激活时机、权限、Disposable 泄漏在 `tsc` 中全部不可见。
涉及宿主的改动必须在 Extension Development Host 里实际执行一次。

## 测试写法

- 纯逻辑（不 import `vscode`）→ 普通 Mocha，速度极快
- 宿主交互 → `@vscode/test-cli` / `@vscode/test-electron`
- 文件名与被测源文件同名；描述用 `shouldX whenY`
- 断言用 Node `assert`（`assert.strictEqual` / `assert.deepStrictEqual`）
- 隐私门会扫描 tracked+untracked 新文件的变更行：测试假路径/假凭据避开家目录绝对路径、长 API
  key/token 前缀、JWT、`Bearer <长串>`、邮箱、`-100<长数字>` 等模式；注入值与断言检查值必须是同一个
  占位符（否则是空断言）。每次提交前用 `bash scripts/preflight.sh --test` 复核。

**删掉通不过 P3 判定表的测试**：断言源码文本、断言「函数被调用过」、
断言某个默认值等于某常量 —— 这些测试锁住实现细节，重构时全是假失败。

## 交接与长任务

- 触及 >5 个文件 → 计划先落 `.omp/plans/<topic>/plan.md`（主题目录，不带日期；日期写文件内）
- 计划里写**已否决的替代方案与理由** —— 那部分是未来最省时间的
- 完成的计划**保留**，是机构记忆；`.omp/` 永不提交

## 读到「某个东西和记忆不一致」时

1. `git log` / `git diff` 确认变更来源
2. 验证当前行为是否正确（测试通过 = 逻辑对）
3. 若用户改过 → **更新记忆适应新逻辑**，不要恢复旧版本
4. 若是我改错 → 修代码

**禁止**直接下结论「这应该是错的」。真实的常见情况是：用户改了、我忘了。

## 资源收尾清单

- [ ] `pnpm run watch` 进程已停
- [ ] Extension Development Host 窗口已关
- [ ] `vscode-test` 下载的宿主实例已退出
- [ ] 临时脚本/载荷已删
- [ ] 浏览器 tab/window 与 opencli daemon 已按 §7 清理
- [ ] `git status` 干净（或已提交）

**按命令行匹配确认归属**，不按端口、不按记忆中的 PID。
