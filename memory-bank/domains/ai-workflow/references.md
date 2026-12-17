# ai-workflow — references

> 来源：本仓库配置实测（`package.json` / `tsconfig.json` / `esbuild.js` / `.vscode-test.mjs`）+ git 实际状态
> 最后确认：2026-12-18 ｜ 适用范围：事实性查表 ｜ 状态：**已核实**

## 记忆与文档布局

| 位置 | 内容 | 提交？ |
|---|---|---|
| `AGENTS.md` | 约束与路由（§0–§8） | 是（develop） |
| `SKILL_GRAPH.md` | 技能索引（§7 治理），只列实际存在技能 | 是 |
| `memory-bank/index.yaml` | 定位层：问题 → 文件；不记行数 | 是 |
| `memory-bank/*.md` | 时间线层（5 文件） | 是 |
| `memory-bank/domains/<d>/` | 领域层（五件套） | 是 |
| `memory-bank/archives/` | 冻结历史（唯一豁免 200 行） | 是（按需建立） |
| `.omp/` | 计划（含长期主计划）/ 报告 / 需求 / 研究 / 验收 / 笔记 | **否**（gitignore） |
| `docs/` | 面向用户文档 | 是（含 master） |

## 限额与格式

正式定义在 `AGENTS.md` §1（记忆与归档）与 §6（版本），此处只列常用值：

| 项 | 值 |
|---|---|
| 提交 subject | ≤72 字符 |
| 提交模板 | `.gitmessage`（需 `git config commit.template .gitmessage`） |
| 版本位置 | `package.json` → `version`（单一来源） |
| 计划文件名 | `.omp/plans/<topic>/plan.md`，主题 kebab-case；日期写文件内 |
| `index.yaml` | 只定位，不写结论、不记行数 |

## 本仓库已固定的配置

```
.npmrc             enable-pre-post-scripts = true
pnpm-workspace.yaml allowBuilds: { esbuild: true }
tsconfig.json      module Node16 / target ES2022 / strict true / rootDir src
esbuild.js         cjs / platform node / external ['vscode'] / outfile dist/extension.js
.vscode-test.mjs   files: out/test/**/*.test.js
```

## 常用命令

```bash
pnpm install                 # 安装
pnpm run preflight           # worktree guard + compile + 隐私扫描（提交/推送前必跑）
pnpm run check-worktree      # 主工作树必须在 develop
pnpm run compile             # 类型 + lint + 打包
pnpm run check-types         # 仅 tsc --noEmit
pnpm run lint                # 仅 eslint src
pnpm run watch               # 并行 watch（F5 用）
pnpm run test                # 宿主测试
pnpm run package             # 生产构建
```

## Git 事实

| 项 | 值 |
|---|---|
| remote | `git@github.com:AhogeK/code-time-tracker-vscode.git` |
| 发布分支 | `master`（无 AI 文件） |
| AI 工作分支 | `develop` |
| 初始提交 | `3d67739 first commit`（仅 README.md） |
| 默认分支（GitHub） | `master` |
| CI | 当前无 `.github/workflows/`；本地门为 `pnpm run preflight`（含隐私扫描）+ 相关测试 |

## SKILL_GRAPH 校验命令（AGENTS.md §7）

**必须零输出**：

```bash
comm -3 \
  <(find -L ~/.agents/skills ~/.config/opencode/skills \
      -mindepth 1 -maxdepth 1 -type d \
      -exec test -f '{}/SKILL.md' \; -print 2>/dev/null \
    | xargs -n1 basename | sort -u) \
  <(grep -oE '^\| `[a-z0-9._-]+`' SKILL_GRAPH.md | tr -d '|` ' | sort -u)
```

**第一列**（无前导制表符）= 有技能未收录 → 补进索引；
**第二列**（有前导制表符）= 已收录但无技能 → **幽灵条目，必须删除**。

**两个实现细节**（写错会得到错误结果）：

- 必须带 **`-L`**：`~/.config/opencode/skills/` 下大量条目是指向外部仓库的**符号链接**
  （如 gstack 系列），不带 `-L` 的 `find -type d` 会跳过它们，误报成幽灵。
- 必须用 **`-exec test -f '{}/SKILL.md'`** 而非只判目录：`~/.agents/skills/kami` 等目录
  没有顶层 `SKILL.md`，不是可注册技能。

## 只读关联项目

| 仓库 | 角色 | 路径 |
|---|---|---|
| ctt-server | 后端（唯一） | `../ctt-server` |
| ctt-web | Web 看板 | `../ctt-web` |
| code-time-tracker | JetBrains 插件（本仓库的来源项目） | `../code-time-tracker` |

契约核对从源码读，不转抄文档措辞（见 `../server-api/references.md` 的文档漂移表）。

## 领域清单

`ai-workflow`（本领域）· `sync-client` · `server-api` —— 索引见 `../README.md`。
