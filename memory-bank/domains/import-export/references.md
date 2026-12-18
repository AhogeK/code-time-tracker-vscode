# import-export — references

> 来源：P5 源码（`src/import-export/**`、`src/ui/data-transfer*.ts`、`src/storage/**`）与测试文件
> 最后确认：2026-12-19 ｜ 适用范围：文件、常量、协议、命令与测试速查 ｜ 状态：**已核实**

## 文件映射

| 文件 | 职责 |
|---|---|
| `src/import-export/format.ts` | `MAX_TRANSFER_FILE_BYTES=20*1024*1024`、`MAX_TRANSFER_SESSIONS=50_000`、`ROOT_KEYS`、`SESSION_KEYS`、`parseExportData`、`buildExportJson`、`buildInclusiveDateRange`、`toImportSessionInput` |
| `src/import-export/worker.ts` | `data-transfer-worker`：读取/校验/序列化/写入，使用受限 `resourceLimits`；只发固定错误文案 |
| `src/import-export/worker-protocol.ts` | 请求/响应精确键与结果类型 |
| `src/import-export/worker-client.ts` | `DEFAULT_TRANSFER_LIMITS`、`createNodeTransferRunner`、超时/退出/OOM/消息白名单 |
| `src/import-export/service.ts` | `createDataTransferService`、`databaseProtectionPaths`、`resolveExportTarget`、`assertExportTargetUnchanged`、`writeFileAtomically` |
| `src/import-export/errors.ts` | `DataTransferError`（`code`: `EXPORT_FAILED` / `IMPORT_INVALID`，`imported` 可选） |
| `src/ui/data-transfer.ts` | `createDataTransferFlows`、`buildInclusiveDateRange` 流程、单飞、结果通知、刷新、公开错误 |
| `src/ui/data-transfer-vscode.ts` | VS Code 对话框/InputBox/Progress/Logger 适配 |

## 命令、菜单与默认文件

- 命令：`code-time-tracker-vscode.exportData`、`code-time-tracker-vscode.importData`（均需在
  `package.json` `contributes.commands`、命令注册表与菜单静态项中一致）。
- 默认导出文件名：全部 `code-time-export-all.json`；范围内 `code-time-export-<start>-to-<end>.json`。
- 范围提示：`Start date (YYYY-MM-DD)`、`End date (YYYY-MM-DD, inclusive)`；范围输入默认预填开始日期。
- 成功通知：`Exported N session(s).` / `Imported I session(s), skipped S duplicate(s), failed F.`。
- 固定错误：JSON/版本/字段行号/超限/路径/受保护目标/位置变化/忙等（错误文案表在 `format.ts`、
  `service.ts`、`worker-client.ts`、`ui/data-transfer.ts`，修改时需同步测试与 UI 断言）。

## 上限与协议

- `DEFAULT_TRANSFER_LIMITS = {maxBytes: 20 MiB, maxSessions: 50_000}`；导出查询上限 `maxSessions + 1`
  以检测超限，避免先生成超大 JSON；导入先检查字节数/会话数。
- 时间格式：`YYYY-MM-DDTHH:MM:SS`（本地墙钟、4 位年份）；导入接受秒以外小数但按秒截断，
  截断后 `endTime <= startTime` 的行拒绝。
- 导出日期范围在 UI 将结束日期 +1 天转成半开上界；存储 `listSessionsForExport(startTime?, endTime?, limit?)`
  使用活跃行、重叠区间 `start_time < end AND end_time > start`，按 `start_time, session_uuid` 排序。
- 导入按 `MAX_BATCH_SIZE = 1000` 分块事务；每块候选查询 `lower(session_uuid) IN (...)`，
  大小写不敏感比较，跳过已有/软删行；新行 owner=NULL、is_synced=0。
- worker-client 的固定错误白名单见 `FIXED_WORKER_MESSAGES`、行原因见 `ROW_REASONS`；导出目标
  核心保护见 `databaseProtectionPaths` 与扩展 `extension.ts` 的活动/默认库保护列表。

## 测试文件

| 文件 | 覆盖 |
|---|---|
| `src/test/export-format.test.ts` | 格式严格解析/序列化、日期范围、4 位年份 0100–0999、上限、原型键、字段长度、错误脱敏 |
| `src/test/data-transfer-worker.test.ts` | 真实 worker 读写/上限/畸形响应/固定错误/超时/退出/OOM |
| `src/test/data-transfer-service.test.ts` | 原子导出/保留目标/受保护目标与别名/父目录切换/导入分块/去重/部分导入/初始化 |
| `src/test/data-transfer-ui.test.ts` | 命令流程/取消/范围/逆序/文件名/单飞/刷新/公开错误 |
| `src/test/p5-storage.test.ts` | `listSessionsForExport` 范围与 limit、`importSessions` 大小写/软删/保留原文本/批次 |
| `src/test/commands.test.ts`、`extension.test.ts` | 命令/菜单注册、配置与隔离数据库、导入后 UI 刷新 |

## 设计/验收（本地不提交）

- `.omp/design/p5-import-export/decisions.md`（Rev 3）
- `.omp/plans/p5-import-export/plan.md`
- `.omp/acceptance/p5-import-export/acceptance.md` + `shots/`（含最终导出/导入截图）
