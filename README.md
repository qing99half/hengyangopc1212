# 翻页 · 阅读挑战网站

M5 测试与迭代报告由 GitHub Pages 发布。报告源码位于 `site/index.html`，随附测试脚本、截图和回归清单位于 `artifacts/m5/`。其中部分测试脚本沿用原测试机器的目录和浏览器调试端口。[打开 M5 在线报告](https://qing99half.github.io/hengyangopc1212/)

当前交付目标为手机和桌面浏览器使用的网站。最新路线见 [网站规划](docs/web-plan.md)，页面设计见 [重新设计方案](docs/stickk-reverse-redesign.md)，业务流程见 [用户旅程](docs/stickk-user-journey.md)。

在项目根目录，使用 Node 24.4+ 执行：

```powershell
npm start
```

打开 [本地网站](http://127.0.0.1:4194)。注册自己的账号后即可创建阅读挑战。好友先在同一网站注册，再按其用户名发送站内监督或约定收款邀请。记录保存于服务端 `.reading-data/app.sqlite`。主流程包含阅读接续、逐日记录、独立好友角色、平台规则核对、结束与历史。

`npm test` 验证核心规则、认证与说明生成；完整 API 和桌面手机浏览器检查见 [验证说明](tooling/hackathon/reading/README.md)。`npm run bench` 测量内存数据库上的领域查询延迟。

AI 说明为可选能力。设置服务端环境变量 `READING_AI_API_KEY` 和 `READING_AI_MODEL` 后可调用模型；默认使用规则摘要，页面标明来源。模型仅选择说明的强调顺序，建议结果始终由固定规则计算。支付与到账验证留待后续。

服务默认仅接受本机访问。正式网站需部署到运行 Node 的服务器，配置 HTTPS 与持久数据库备份。通过受信 HTTPS 代理开放外网时，设置 `READING_SECURE_COOKIES=1` 和相应的 `READING_HOST`；代理应原样转发 Host。端口可通过 `READING_PORT` 设置，数据库位置可通过 `READING_DATABASE` 设置。

## 黑客松工作区工具

在项目目录打开一个新的 Codex 对话，用 `$hackathon-delivery` 进入比赛流程。把团队分工、用户原话和赛题约束贴给 Codex，先产出一页问题说明和一个可现场验证的目标。

| 从哪里开始 | 用什么 | 要留的证据 |
| --- | --- | --- |
| 定义真实问题 | `$hackathon-delivery` 与 `$grill-me` | 用户原话、现有做法、目标指标 |
| 设计与评审 | `$impeccable shape`、`$impeccable critique`、`ux_reviewer` | 顶层任务路径、用户试用和可复现卡点 |
| 开发与验证 | Playwright、axe、Promptfoo、Autocannon | 桌面与手机流程、意图失败样例、同条件性能基线 |
| 迭代、路演、反思与入馆 | 最近一轮观察、改动和复验记录 | 一条稳定演示路径和可复跑的方法 |

自定义 Agent 配置位于 `.codex/agents/`。例如可以发出「让 `ux_reviewer` 评审这个运行中的页面，给出阻断主任务的步骤」或「让 `intent_eval_reviewer` 检查这些中文用例的澄清和确认行为」。Impeccable 源码固定在 [上游提交 b1f13fb](https://github.com/pbakaus/impeccable/tree/b1f13fb119aae2a19c84545bc2f57d71c6cd2a20/.agents/skills/impeccable)，通过项目内技能目录加载。

## 在本机复跑

在 Windows 上，浏览器测试默认用本机 Edge。若指定 Chromium，用 `pnpm exec playwright install chromium` 安装对应浏览器后设置 `$env:HACKATHON_BROWSER = 'chromium'`。

```powershell
Set-Location tooling/hackathon
pnpm install --frozen-lockfile
pnpm test
pnpm bench
```

`pnpm demo` 启动本地活动调整样例，地址为 `http://127.0.0.1:4182`。演示只生成澄清或确认摘要。浏览器用例覆盖键盘操作、桌面及手机视口、API 错误恢复和 axe 自动检查。性能脚本先校验业务结果，再以固定请求和 8 个连接测本地接口。

## 接入实际的意图服务

默认评测用本地规则夹具，可以直接运行 `pnpm test:api`。需要 Promptfoo 的 Schema 检查或结果报告时，独立安装它的依赖。要测真实服务，将 `HACKATHON_INTENT_URL` 设为项目实际的意图入口。入口接收 JSON `{ input, previous }`，返回动作、活动、时段和下一步。实际产品需要调整契约时，同时更新用例、Schema 与断言。

```powershell
pnpm --dir eval install
$env:HACKATHON_INTENT_URL = 'http://127.0.0.1:4182/api/intent'
pnpm test:intent --output ../results/intent-http.json
Remove-Item Env:HACKATHON_INTENT_URL
```

也可以用当前已登录的 Codex CLI 对虚构样例做一次模型冒烟测试。模型只收到输入和上一轮文本，期望标签保留在本地。

```powershell
pnpm record:model
$env:HACKATHON_INTENT_RECORDING = '../results/model-recording.json'
pnpm test:intent --output ../results/intent-model.json
Remove-Item Env:HACKATHON_INTENT_RECORDING
```

演示和开发依赖在 `tooling/hackathon/` 内。赛题确定后，替换演示用户任务和请求样例，按实际技术栈选择后端性能工具。排班、匹配等约束问题可以在同一组数据上比较简单基线与求解器。
