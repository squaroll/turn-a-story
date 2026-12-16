# 站点共享 AI 维护指南

默认构建不启用共享 AI。这里介绍仓库附带的 Cloudflare Worker 实现，它使用部署者提供的服务凭据访问 z.ai。自建时先将 `worker/wrangler.toml` 中的 Worker 名称与 `ALLOWED_ORIGINS` 改为自己控制的服务和实际前端来源，不要沿用原站点配置。个人 DeepSeek 由浏览器直接连接 DeepSeek，使用者的 Key 只在标签页会话中保留。

## 配置与发布

1. 在 Cloudflare 对应 Worker 的 **Settings → Variables and Secrets**，确认 `ZAI_KEY` 使用 Secret 类型。新增 `QUOTA_HASH_KEY`，使用独立的、至少 32 字符的随机值。生产凭据从 Cloudflare 或本机授权终端配置。
2. 通过 `worker/wrangler.toml` 管理生产变量。仓库配置中登记的是原站点的 GitHub Pages 来源和 Toy 内嵌来源，不是自建部署的通用配置。B 站外层页面可以显示为 `www.bilibili.com`，共享 AI 校验的是实际运行 Toy 的内嵌页面来源。如果预览从其他地址加载，以请求实际发送的 Origin 为准，确认后再加入。各来源用逗号分隔，填完整 HTTPS Origin，省略路径。浏览器来源校验与 Worker 配额一起使用。
3. 在测试环境验证正常请求、额度耗尽、共享暂停和上游错误后，使用 `npx wrangler deploy --config wrangler.toml` 发布 Worker。此次部署会创建 SQLite Durable Object。确认自己的 Worker 验证通过后，使用 `python build.py --ai-proxy-url https://你的代理域名` 构建并部署前端；Toy 包需要额外指定 `--target toy`。填写基地址，不包含 `/chat`、密钥、查询参数或片段。

通过 Wrangler 配置秘密时，在 `worker` 目录使用 `npx wrangler secret put ZAI_KEY --config wrangler.toml` 或相同方式设置 `QUOTA_HASH_KEY`，并在隐藏输入提示中填写。该命令会发布 Worker 新版本。需要先验证再切换时，通过 Cloudflare 的版本和部署流程上传并切换。秘密留在 Cloudflare，网页配置、项目文件和操作文档只使用变量名。 [Cloudflare Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## 日常管理

| 事项 | 操作 |
|---|---|
| 限制费用 | 调整 `SHARED_PER_MINUTE`（默认每客户端 10 次）和 `SHARED_PER_DAY`（默认全站 500 次），保持为正整数。日额度按北京时间零点重置，每次通过校验并占用额度的共享请求计一次，包括已送上游后失败的请求。模型和请求长度也会影响实际费用。 |
| 暂停与恢复 | 设置 `SHARED_AI_ENABLED = "false"` 并发布，恢复时改回 `"true"`。暂停只影响共享通道。配置保存在版本中，后续发布沿用该值。 |
| 查看使用 | 在 Cloudflare Worker 面板看汇总请求数和错误率，在 z.ai 后台查看模型用量、余额和账单。配额存储仅含到期计数与短期带密钥散列，应用不记录提示词、原始 IP 或 API Key。 |
| 轮换凭据 | 在 z.ai 创建新 Key，替换 Cloudflare 的 `ZAI_KEY`，小流量验收后撤销旧 Key。轮换 `QUOTA_HASH_KEY` 会让正在计数的分钟桶重新识别客户端，当天全站计数保持。发现疑似泄露时先暂停共享服务，再轮换并查账。 |

共享 AI 会将完成当前任务所需的文字送往 z.ai。Worker 的日志及跟踪配置保持关闭；需要诊断时使用合成数据和汇总指标。z.ai 对 API 数据的处理见其 API 数据处理附录。 [z.ai API 隐私政策](https://docs.z.ai/legal-agreement/privacy-policy)
