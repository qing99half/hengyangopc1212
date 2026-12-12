# 阅读挑战 · 集成验证

在 `tooling/hackathon` 目录执行。需要 Node 24.15+ 与该目录已有的 Playwright 和 axe 依赖。Windows 默认用本机 Edge，其他环境可通过 `READING_BROWSER` 选择 Playwright 可用的浏览器通道。

```powershell
node --test reading/reading-api.test.mjs
pnpm exec playwright test --config reading/playwright.config.mjs
```

每个用例自己启动真实 HTTP 服务和临时 SQLite 数据库，并通过可控时钟进入指定日历日。关闭服务后删除临时数据库。平台核对强制使用规则回退，避免消费真实 AI 配额。办公网络、线上模型质量和真实支付不在这些用例的覆盖范围内。

| 用例 | 主要证据 |
|---|---|
| API 多账号交互 | 监督与收款角色的字段隔离、改约或补记导致旧确认失效、只有发起人能确认结果 |
| API 平台规则 | 缺失日期会影响结论时保持待确认、补记后可继续、规则结果对应当前记录版本 |
| API 并发与超时 | 同日并发写仅接受一个版本、退出单一会话、监督超时切换、原收款约定保留 |
| 浏览器桌面与手机 | 键盘登录、阅读接续、补记、邀请角色隔离、规则说明、浅色和深色、axe 与视口宽度 |
