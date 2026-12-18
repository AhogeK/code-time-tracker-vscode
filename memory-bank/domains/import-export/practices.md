# import-export — practices

> 来源：P5 实现、测试与真实宿主验收（`src/test/{export-format,data-transfer-worker,data-transfer-service,data-transfer-ui}.test.ts`、`.omp/acceptance/p5-import-export/`）
> 最后确认：2026-12-19 ｜ 适用范围：实现/修改导入导出与验收时的操作顺序 ｜ 状态：**已核实**

## 实现顺序

1. 先核对插件 `DataExportImportService.kt` / `ExportDataAction.kt` / `ImportDataAction.kt` 的字段与
   日期范围语义；格式契约变化先更新 `format.ts` 和 `export-format.test.ts`，再改 worker/service。
2. 新错误路径先确定固定公开文案（`DataTransferError` 或 `AppError` 投影）；不要在 UI/日志拼原始
   message、文件路径或文件内容。
3. 修改 worker 协议时同步 `worker-protocol.ts`、`worker.ts`、`worker-client.ts` 三处，并把新消息
   加入 `FIXED_WORKER_MESSAGES` 白名单；成功响应必须在主进程重新 `parseExportData` 校验。
4. 修改导出目标逻辑时同时考虑：绝对路径检查、父目录真实路径、tmp 路径同目录、rename 原子性、
   `0o600` 权限、目标不变断言（创建 tmp 前 + rename 前）、保护目标 inode/dev 比对和失败清理。
5. 修改导入时保持整批预检、1,000 行事务分块、`lower(session_uuid)` 碰撞查询与不覆盖既有行；
   若改仓储/RPC，必须同步 `src/storage/{params,models,repositories,client,worker}.ts` 与 p5 存储测试。

## 测试与验收

- 纯格式测试覆盖：精确根/会话键、未知/原型键拒绝、UUID/文本长度/日期边界、4 位年份 0100–9999、
  秒精度截断与退化区间拒绝、总数不匹配、序列化字段顺序与无内部字段。
- worker-client 测试用真实 worker/坏 worker fixture 覆盖：超时、退出、OOM/崩溃、畸形成功响应、
  路径/原始 message 不外泄、会话/字节上限。
- service 测试覆盖：只读导出、范围重叠语义、超限、受保护 DB/默认库/sidecar/symlink/hardlink/大小写变体、
  symlink+`..`、父目录被换、查询失败保留目标、导入预检/分块/大小写不敏感去重/软删跳过/部分导入计数。
- UI 测试覆盖：取消、逆序日期、所有会话/范围预填、默认文件名、单飞 busy、导入后刷新、失败固定文案。
- 真实宿主验收脚本在 `.omp/acceptance/p5-import-export/`（ignored）；最终截图和通知/数据库结果追加到
  `acceptance.md`。启动宿主后先检查 yabai 窗口（见 AGENTS §7 与 ui 领域配方），再驱动命令/对话框。
- 提交前运行：`pnpm run compile-tests && pnpm run compile`，再用真实 VS Code 宿主跑
  `out/test/**/*.test.js`（短 `/tmp` profile 避免 macOS Unix socket 路径上限），最后跑 preflight 隐私门。

## 常见坑

- `realpathSync` 在部分 Node 版本会对包含 `..` 的路径做错误归一化；路径比较必须使用
  `realpathSync.native` 保留内核 symlink 语义。
- 导出范围输入经 `trim()` 后交给 `buildInclusiveDateRange`；结束日期是包含式，内部转为次日 00:00:00
  的半开上界；不要在 service 层再次加一天。
- 导入 `userId` 允许 legacy 非 UUID 文本；`sessionUuid` 必须是 8-4-4-4-12 十六进制（大小写均可），
  保留原始 UUID 文本用于插入/去重显示。
- 日期输入取消与空字符串含义不同：取消直接返回不发通知，非法范围发固定错误且不打开保存框。
