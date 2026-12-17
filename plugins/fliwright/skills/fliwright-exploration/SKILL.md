---
name: fliwright-exploration
description: 由当前 Agent 阅读 Flutter 源码，使用 Fliwright 点击和截图，建立可跨会话续跑的页面地图。适用于探索应用、追踪遗漏入口和复用已验证路径。
---

# 用当前会话探索应用

先确认用户给定的项目、场景、操作边界和预算。复用 fliwright-cli-workflows 的 session、scenario、app 命令。由当前会话阅读源码、选择动作、查看截图和维护进度。用户指定 Robot 计划、候选授权、策略执行或委托工具时，按 [Robot 流程](robot.md) 执行，保留其授权约束。

## 从已有进度开始

在目标项目根目录执行命令。使用 `pnpm exec fliwright explore notebook` 管理本地地图。`DIR` 取本机项目工作目录下按版本和场景分开的持久目录，交付时提供准确路径。已有地图先运行 `pnpm exec fliwright explore notebook status --directory "$DIR" --json`，阅读 `map.json` 的注册位置、待查项和最后一次截图。核对当前构建、源码版本、场景与现场画面。新会话重新观察实际起点，写入 `start:true`。若版本或场景变化，另建地图。

首次使用时从可信项目生成初始清单。

```sh
pnpm exec fliwright explore plan --mode whitebox --trust-project --json > "$PLAN"
pnpm exec fliwright explore notebook init --plan "$PLAN" --scenario "$SCENARIO" --directory "$DIR" --json
```

从输出取 revision 和 scenario。将 revision 保存到 `REV`。静态页面只是线索。源码中找不到的页面、弹层或内嵌视图，用稳定的 `view:` 名称单独记录。同页分类、排序、空态和滚动位置共用原 location，写不同 title。

## 观察和记录

用 `session open` 并指定目标构建，复用 `--session`，应用已授权的具名场景。用 `app snapshot` 和 `app screenshot --output` 获取并查看现场。沿路由和调用方阅读源码，找出入口、前置条件和副作用。用 `app interact tap --key`、`--text` 或当前快照的 `--ref` 操作，滚动用 `app interact drag`。每步检查返回结果和新画面。不要凭坐标猜测、重试结果不明的写入或越过授权。需要恢复已知起点时单独记录恢复动作。不能把直接跳路由当成入口已验证。

每次看到新画面或回到分叉点就记一条。示例中的 JSON 通过 `pnpm exec fliwright explore notebook visit --directory "$DIR" --input - --json` 从标准输入逐条传入，每次调用传入一个对象，替换为当前版本、场景和实际证据。

```json
{"revision":"REV","scenario":"guest","id":"v1","start":true,"location":"/home","title":"首页","action":"观察起点","image":"/path/home.png"}
{"revision":"REV","scenario":"guest","id":"v2","from":"v1","location":"view:menu","title":"账户菜单","action":"tap --key avatarButton","image":"/path/menu.png"}
```

`from` 必须是上一条记录的 id。`issue` 记录错误态、内容缺失或待验证项。`pnpm exec fliwright explore notebook path --directory "$DIR" --id v2 --json` 返回从该次起点到选中画面的真实顺序，包含回退和恢复。保存稳定选择器，避免持久化现场 ref、地址、凭据或个人数据。用 `pnpm exec fliwright explore notebook block --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --locations /profile --reason 需登录 --json` 标明已核实的阻塞。后续真实访问会解除阻塞。

优先走未探索分支，沿调用方反查遗漏页面。记录截图、操作、失败和成本，直到预算用完或可走分支耗尽。关闭自己的 session，报告静态候选、实际到达、内嵌页、内容异常、未验证项和地图位置。

用 `pnpm exec fliwright explore notebook report --directory "$DIR" --json` 校验截图并生成本地 `exploration.html`。按页面索引查看操作、问题和对应截图。更新记录后重新生成。移动报告时保留同目录下的 PNG 文件和 `map.json`。

## 页面关系

每个版本和场景单独建图。节点用稳定的 location 标识，静态路由使用清单中的模板，内嵌页可以用 `view:menu`。一次访问的 id 只标识当次截图。同一节点可以有多个入口，可以返回原页面，也可以依赖其他页面。

- `visit` 的 `from` 是上一条访问 id。换页默认产生有向跳转，同页默认只记观察。明确的同页跳转用 `--transition navigate`。独立观察和直接恢复分别用 `--transition observe` 和 `--transition reset`，两者只保留在访问历史里。新起点不传 transition。
- `link` 的 `from` 和 `to` 是页面 location。`navigation` 表示从源页面前往目标，`requires` 表示源页面依赖目标。声明关系不增加已访问数。相同类型、起点、终点和 action 的边合并，每次实测保留一对访问 id。
- `graph` 返回 nodes 和 edges。省略 location 可读全图，指定 location 可读该页的入边、出边和相邻节点。边上的 evidence 引用访问记录，空数组表示尚无实测证据。旧记录缺少 transition 时沿用同一默认规则，跨页恢复也可能被计为跳转。

```sh
pnpm exec fliwright explore notebook link --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --kind requires --from /profile --to /login --action '查看资料需要登录' --json
pnpm exec fliwright explore notebook graph --directory "$DIR" --location /profile --json
```

## 资源关联

每个版本和场景的 graph 返回 resources.nodes 和 resources.links。页面、路由注册位置、跳转、访问和截图自动加入。页面用 page:/home，内嵌页用 page:view:menu，访问用 visit:v1。跳转取 edges 中的 id，截图取 image: 加 PNG 文件名。相同图片只保留一个资源节点，每次访问都能追溯。页面关系的证据仍按访问对保存。

用 resource 注册其他资源。id 在本地图内唯一，写入时提供短名称，引用时加 resource: 前缀。kind 和 relation 可自行命名。ref 保存项目相对路径、文件内符号或稳定标识。引用仅作记录，不复制源码或执行测试。每个 target 都需存在，同一关系可重复写入。将一次运行关联到实际访问，避免将覆盖声明当成测试结果。

~~~sh
pnpm exec fliwright explore notebook resource --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --id profile --kind model --ref 'lib/profile.dart#Profile' --relation supplies --target page:/home --json
pnpm exec fliwright explore notebook resource --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --id home-test --kind test --ref '.fliwright/tests/home.test.ts#shows-profile' --relation covers --target page:/home --target resource:profile --json
pnpm exec fliwright explore notebook resource --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --id run-1 --kind run --ref 'run-1' --relation records --target resource:home-test --target visit:v1 --json
pnpm exec fliwright explore notebook graph --directory "$DIR" --resource resource:home-test --depth 2 --json
~~~

用 --location 或 --resource 查询时，资源图沿两个方向默认取两层。--depth 0 只看自身。省略两种条件可查询全图。HTML 的关联资源索引支持双向查看。
