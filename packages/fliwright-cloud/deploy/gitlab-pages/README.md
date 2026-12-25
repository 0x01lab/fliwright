# 发版测试报告

该仓库只托管一个 Cloud 项目的正式发版报告。请在 GitLab 的 Deploy → Pages 打开站点。报告地址为 `releases/<发版版本>/`。

1. 将本目录内的文件复制到独立私有报告仓库的默认分支根目录，启用 GitLab Pages、Package Registry 和 GitLab Runner。使用 GitLab.com 的独立 Pages 域名。
2. 保护默认分支，将 Pages、流水线和包仓库的访问范围均限制为项目成员，关闭匿名下载。限制包写入权限，确保该仓库只有一个 Cloud 发布端。将运行流水线时覆盖变量的最低角色设置为 `no_one_allowed`。
3. 在 CI/CD 项目变量中设置受保护的 `CLOUD_PROJECT_ID`，值为对应 Cloud 项目 ID。不要在此仓库配置 Cloud 服务端的令牌。
4. Cloud 端通过项目专用令牌读取绑定、上传 `release-site` 快照并触发默认分支流水线。Runner 使用 `CI_JOB_TOKEN` 读取最新归档，校验项目、版本、构建和全部测试结果，再发布完整站点。请保留最新版本包。

普通提交只运行测试。仅通过 API 触发默认分支流水线时才会部署。`site.example.json` 是本地测试夹具，不会进入发布目录。使用 Node 26 执行 `node --test build.test.mjs` 可验证模板。
