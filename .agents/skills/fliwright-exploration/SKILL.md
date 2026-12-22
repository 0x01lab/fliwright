---
name: fliwright-exploration
description: 由当前 Agent 从空白地图开始操作 Flutter 应用，通过 Fliwright Server 记录页面、截图和跳转，实时更新 Studio。适用于探索应用、追踪遗漏入口和复用已验证路径。
---

# 用当前会话探索应用

先确认用户给定的项目、场景、操作边界和预算。复用 fliwright-cli-workflows 的 session、scenario、app 命令。由当前会话观察界面、选择动作、查看截图和维护进度。用户指定 Robot 计划、候选授权、策略执行或委托工具时，按 [Robot 流程](robot.md) 执行，保留其授权约束。

页面、跳转、截图和待查分支统一保存在 notebook。需要跨任务复用的业务约束或控件经验时，查阅[项目记忆](../fliwright-agent-memory/SKILL.md)，引用稳定页面位置即可，避免重复保存路径。

## 从已有进度开始

在目标项目根目录执行命令。执行 `pnpm exec fliwright explore notebook list --json`，从共享 Fliwright Server 获取当前项目的 `data.root` 和按更新时间排列的 `data.items`。Studio 提示词指定了 `DIR` 时核对它是该根目录的直接子目录，若不一致，先检查项目和运行目录。未指定时从列表选择或在该根目录下新建独立子目录。每个目录只存一个版本和场景。通过 CLI 写入，勿手改 map.json 或 .fliwright/app-map。交付时提供准确路径。已有地图先运行 `pnpm exec fliwright explore notebook status --directory "$DIR" --json`，从返回结果核对场景、进度、版本和最后一次访问。新会话重新观察实际起点，写入 `start:true`。构建或场景改变时另建地图。

新图默认直接从空白开始。无需源码、源码清单或白盒授权。指定已获授权的场景名，从 Server 返回的 `data.revision` 取 `REV`，整个任务复用它。

```sh
pnpm exec fliwright explore notebook init --scenario "$SCENARIO" --directory "$DIR" --json
pnpm exec fliwright explore notebook status --directory "$DIR" --json
```

新批次优先使用 `init` 返回的 `data.captureProfile.deviceId`，继续已有批次时读取 `status`。用 `session list --json` 匹配设备，没有对应会话时用 `session open --device-id "$DEVICE_ID" --json`。项目首次选择设备可执行 `explore notebook device --device-id "$DEVICE_ID" --json`。保留原图旁的 `.capture.json`，截图与项目设备、视口或显示设置不一致时暂停并恢复匹配环境。

每步操作前检查 `data.state`。只在 `running` 时操作 App。`paused` 时停止操作，间隔数秒查询状态，恢复后重新核对界面再继续。`stopped` 或 `completed` 时结束本轮，不自动新建任务。Studio 的暂停和停止由 Server 在记录边界执行，已经发出的设备动作可能完成。若当前记录被拒绝，保留现场，恢复后重新观察，避免重复点击。

使用界面提供的稳定路由，无法确认路由时用 `view:` 加稳定的业务名。同页分类、排序、空态和滚动位置共用原 location，写不同 title。

## 逐页分析导航层级

**每次进入、切换或返回页面后，必须先分析当前画面，再提交 `visit` 并决定下一步。** 结合截图、控件快照、可见路由和刚才的操作，逐项判断：

1. **页面用途与身份**。根据标题、主体内容和主要操作，判断当前是独立页面、页内 Tab、弹层，还是已有页面的状态变化。仅筛选、排序、滚动或数据变化时复用原 `location`，用 `title` 描述当前状态。
2. **导航层级与归属**。主导航中的所有 Tab（含首页或默认选中的 Tab）同级，按界面显示顺序排列，各自的子页面向右展开。若实际观察到闪屏等启动入口，记录其截图及进入主导航的真实过程。直接从主导航开始时，所有 Tab 并列在第一层，无需补造入口或把首页设为父页。先逐一访问授权范围内的主导航入口，再深入各分支。续探时核对已有地图和 Tab 归属。
3. **跳转关系**。对比操作前后的主导航选中项、页内选中项、页面内容和返回入口，区分切换主 Tab、切换页内视图、进入子页面和返回。跨模块跳转、返回或恢复 Tab 时复用已识别页面的 `location`，保留实际访问顺序。若点击某个 Tab 后出现登录页或弹层，只记录实际到达的界面，目标 Tab 仍待验证。
4. **后续入口**。检查可见的按钮、列表项、页内 Tab 和返回路径，对照已访问页面与 `pending`，用 `discover` 登记本轮暂未进入的有效分支。遇到自定义导航或归属不明确时，在 `issue` 中写明观察结果和待核实点，通过切换或返回复核，避免仅凭访问顺序推断父子关系。

使用 `app screenshot` 的原始视口 PNG，保留主导航选中位置和导航项总数。长截图、裁剪或重新编码的图片可能丢失这些信息。探索完主导航后，用 `explore notebook graph` 核对节点的 `navigation` 信息，检查启动入口证据、所有 Tab 的同级关系、顺序及子页面归属是否符合实际观察。

## 观察和记录

先执行 `session list --json`，按设备、应用和活动任务确认目标。CLI、VS Code 和 Studio 共用本机 Fliwright Server，`session open` 可能返回已有会话。用 `--session` 固定已核实的会话，应用已授权的具名场景。用 `app snapshot` 和 `app screenshot --output` 获取并查看现场。从当前控件、页面提示和已验证路径判断入口、前置条件和副作用。用 `app interact tap --key`、`--text` 或当前快照的 `--ref` 操作，滚动用 `app interact drag`。每步检查返回结果和新画面。不要凭坐标猜测、重试结果不明的写入或越过授权。需要恢复已知起点时单独记录恢复动作。不能把直接跳路由当成入口已验证。

从当前起点和 `status` 的 `pending` 中按用户选择的范围和优先级探索。发现暂不进入的分支，用 `pnpm exec fliwright explore notebook discover --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --location "$LOCATION" --json` 登记。操作前执行 `pnpm exec fliwright explore notebook focus --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --location "$LOCATION" --json` 通知 Studio，目标使用稳定 location，首次 focus 会自动发现节点。确认 focus 成功再执行动作。耗时超过两分钟时续报。visit 或 block 自动结束活动，暂停、放弃或结束时省略 `--location` 执行 focus 清除。focus 不代表已访问。

每次看到新画面或回到分叉点就记一条。示例中的 JSON 通过 `pnpm exec fliwright explore notebook visit --directory "$DIR" --input - --json` 从标准输入逐条传入，每次调用传入一个对象，替换为当前版本、场景和实际证据。

```json
{"revision":"REV","scenario":"guest","id":"v1","start":true,"location":"/home","title":"首页","action":"观察起点","image":"/path/home.png"}
{"revision":"REV","scenario":"guest","id":"v2","from":"v1","location":"view:menu","title":"账户菜单","action":"tap --key avatarButton","image":"/path/menu.png"}
```

`from` 必须是上一条记录的 id。`issue` 记录错误态、内容缺失或待验证项。`pnpm exec fliwright explore notebook path --directory "$DIR" --id v2 --json` 返回从该次起点到选中画面的真实顺序，包含回退和恢复。保存稳定选择器，避免持久化现场 ref、地址、凭据或个人数据。用 `pnpm exec fliwright explore notebook block --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --locations /profile --reason 需登录 --json` 标明已核实的阻塞。后续真实访问会解除阻塞。

优先走未探索分支，沿调用方反查遗漏页面。记录截图、操作、失败和成本，直到预算用完或可走分支耗尽。只关闭本次新建且无人共用的 session，保留共享服务，报告静态候选、实际到达、内嵌页、内容异常、未验证项和地图位置。

每次 `visit` 把观察和 PNG 一并提交，Server 生成 `node.captured`，仅有实际跳转证据时生成 `edge.confirmed`。单独执行 tap 或 screenshot 不会写入地图。用 `pnpm exec fliwright explore notebook events --directory "$DIR" --after 0 --json` 核对事件，每次最多 200 条，以下一页之前最后一条的 `seq` 继续查询。

完成授权范围后执行 `pnpm exec fliwright explore notebook control --directory "$DIR" --revision "$REV" --scenario "$SCENARIO" --action complete --json`。若需要后续续跑，保留 running 并清除 focus。用户明确要求时可用同一命令的 `pause`、`resume` 或 `stop`。完成和停止都是终态。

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
