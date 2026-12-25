# 从 Fliwright Cloud 发布正式发版测试报告

**每个 Cloud 项目独占一个私有 GitLab 报告仓库。每次发版只归档一份最终报告。** 测试轮次、失败记录、重跑和调试证据留在 Cloud。正式报告创建前，GitLab 不接收这些数据，也不触发报告流水线。

## 创建和发布时机

1. 在 Cloud 持续执行和复测。按本次发版范围和最终候选构建核对每个配置的最终结果。先前失败后复测通过的项目以有效的最终结果为准，换构建后不能直接沿用之前的通过记录。
2. 全部测试通过才允许进入发版确认。范围不能为空，验证项必须齐全，非必测项也逐项检查。失败、待执行、执行中、阻塞、跳过、中断均阻止创建。Cloud 的 [计划汇总](../../../packages/fliwright-cloud/src/TestPlanStore.ts) 侧重必测项，仅检查 `conclusion === 'passed'` 不足以确认全部通过。
3. 团队确认其他发版要求已满足后，在 Cloud 选择「创建并发布发版报告」。服务端在同一事务中校验版本、候选构建、范围和最新结果。确认后若这些内容发生变化，应重新核验。全部通过本身不会自动创建或发布报告。
4. Cloud 固定最终结果，按项目和发版版本去重。报告包含版本、对应构建、测试范围和逐项最终结论。上传失败时重试同一份报告。再次发布同一版本不能用其他轮次覆盖已归档的内容。

## 团队怎样查找报告

首页按发版列出历史版本，点击版本直接打开报告。例如同一项目先后发布两个版本，站点结构如下。

```text
public/
  index.html
  version.json
  releases/
    v2.8.0/index.html
    v2.8.1/index.html
```

`version.json` 中的 `version` 是部署序号，`reports[].version` 是业务发版版本。站点不提供轮次、候选构建或单次执行的历史目录。发版版本由发布者指定，不能从测试轮次名推断。

## 项目隔离与部署

在服务端 releasePages 配置中一对一绑定 GitLab.com 报告项目数字 ID、专用凭据环境变量和核准的 Pages 地址。管理员可在项目设置中检查绑定。按项目独立管理成员、发布队列、历史快照和重试。未绑定时只提供原有的 Cloud 内部快照。绑定改变后不把旧任务转发给新仓库。

```mermaid
flowchart LR
  A[Cloud 核对发版范围] --> B{所有测试通过}
  B -->|否| C[继续测试]
  C --> A
  B -->|是| D{确认满足发版要求}
  D -->|是| E[创建最终报告]
  D -->|否| F[留在 Cloud 等待]
  E --> G[专属 GitLab Package Registry]
  G --> H[GitLab CI 校验并构建]
  H --> I[私有 Pages 版本目录]
```

Cloud 通过出站 HTTPS 上传该项目已确认的发版报告快照，再调用 GitLab API 创建流水线。Runner 通过 `CI_JOB_TOKEN` 读取本仓库最新的 `release-site` 包，校验项目和报告后部署整站。旧试点的 `report-site` 演示包不参与正式站点构建。Cloud 在流水线成功后读取受限的 `version.json` 及报告路径，确认上线后再回写链接。在 [WebMCP](../../../packages/fliwright-cloud/src/webmcp-contracts.ts) 的 `cloud_get_plan_report` 提供只读发布状态和已验证链接。

## 部署与验证

参见 [Cloud 部署说明](../../../packages/fliwright-cloud/deploy/README.md#gitlab-pages) 和 [独立仓库模板](../../../packages/fliwright-cloud/deploy/gitlab-pages/README.md)。管理员在最新计划修订的最新轮次中确认发版版本和构建。测试阶段曾用的 `report-site` 包与正式版本分开存放。首次正式部署成功后，首页仅展示发版版本。

[服务端测试](../../../packages/fliwright-cloud/tests/release-pages.test.ts) 覆盖发布条件、项目隔离、权限、去重、恢复与线上验证。[模板测试](../../../packages/fliwright-cloud/deploy/gitlab-pages/build.test.mjs) 覆盖发版数据校验、多版本浏览和文字转义。
