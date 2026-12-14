# 09 · Cloud 回归与本地复现

主责编号 `E01–E04`

负责 Swift `Cloud/` 与 Host `cloud/`。通过 02 进入独立工作面，复用 04 的任务通道。报告可在无地图的项目中验证，本地复现依赖 06。参考 [PRD §13](../../superpowers/specs/2026-12-13-fliwright-studio-prd.md)。

## 首次交付

1. 核对现有 Cloud API、项目版本和权限。若涉及 Cloud 新能力，检查 [WebMCP 工具](../../../packages/fliwright-cloud/src/webmcp-contracts.ts)并记录是否需要更新。
2. 展示计划、Build、队列、Worker 与执行报告。验证授权发起、取消、重试、查看失败阶段和工件。关闭界面后远端任务继续。
3. 用户选择本地复现后比较测试源、Commit、Build 和运行参数。确认后交给 06，版本不可得时说明原因，保留原项目状态。

## 验收与交接

在无 App Map 的项目执行回归，再在已有地图的项目验证查看、重试和下载报告时地图未被读取、写入或上传。将远端运行和本地复现分别记录。交给 07 的 Trace 只能来自 06 实际执行的本地任务。
