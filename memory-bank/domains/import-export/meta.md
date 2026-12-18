# import-export — meta

> 来源：P5 实现（`src/import-export/**`、`src/ui/data-transfer*.ts`、`src/storage/{models,params,repositories,time,worker}.ts`）+ 设计 `.omp/design/p5-import-export/decisions.md` + 逻辑/标准/安全三路两轮独立评审
> 最后确认：2026-12-19 ｜ 适用范围：JetBrains 插件兼容 JSON 导入导出、传输边界与命令入口 ｜ 状态：**已核实**

## Boundary

本领域覆盖 **Code Time Tracker 兼容 JSON 数据迁移**：格式校验/序列化、字节与会话上限、
worker 线程边界、导出原子写入与受保护目标、导入事务/去重、状态栏菜单/命令流程。

**In scope**：`src/import-export/{errors,format,worker,worker-protocol,worker-client,service}.ts`、
`src/ui/data-transfer.ts`、`src/ui/data-transfer-vscode.ts`。

**Out of scope**：
- 共享 SQLite schema/worker RPC/仓储原语 → [`local-storage`](../local-storage/meta.md)
- 状态栏、统计面板、命令注册表 → [`ui`](../ui/meta.md)
- 服务端同步/账号与推送循环 → [`sync-client`](../sync-client/meta.md) / [`server-api`](../server-api/meta.md)

## Owned paths

| 路径 | 角色 |
|---|---|
| `src/import-export/format.ts` | `exportVersion: "1.0"` 兼容格式、严格 parser、序列化、范围构建、`ImportSessionInput` 映射 |
| `src/import-export/worker.ts` | 传输 worker：读文件/UTF-8/JSON 解析/序列化/写导出，限堆、限时、上限 |
| `src/import-export/worker-protocol.ts` | 主机↔worker 精确请求/响应键与失败分类协议 |
| `src/import-export/worker-client.ts` | worker 生命周期、超时/退出/OOM 处理、固定错误文案、消息白名单 |
| `src/import-export/service.ts` | 导出目标解析与原子 rename、导入校验/分块/owner 标记/去重、进度前初始化 |
| `src/import-export/errors.ts` | `DataTransferError`（已审计公开文案 + 可选已导入计数） |
| `src/ui/data-transfer.ts` | 单飞命令流程、范围输入、进度提示、结果/错误显示、导入后刷新 |
| `src/ui/data-transfer-vscode.ts` | 保存/打开对话框、日期 InputBox、Progress 与刷新适配 |

## 元语

| 术语 | 含义 |
|---|---|
| export v1.0 | 插件根对象：`exportVersion`/`exportTime`/`totalSessions`/`sessions`；会话含 8 个必填字段与可选 `ideVersion` |
| protected target | 活动库与默认共享库（含 `-journal`/`-wal`/`-shm`）的规范化路径及同文件 inode 目标；不可导出覆盖 |
| transfer worker | 独立 Node worker 线程，负责大文件读/写与 JSON 处理，主扩展宿主只做校验与数据库 RPC |
| single-flight | `createDataTransferFlows` 的全局 busy 标记：任一导入/导出进行中，其他入口返回固定 busy 文案 |
| skipped duplicate | 导入时已有相同 UUID（大小写不敏感）或软删行；保留既有行且不报失败 |

## 相关

- 不变量：[`principles.md`](./principles.md)
- 故障排查：[`scenarios.md`](./scenarios.md)
- 实现/验收做法：[`practices.md`](./practices.md)
- 文件/常量/协议速查：[`references.md`](./references.md)
