# FduNav 全局模型接入范围

对照 [FduNav Desktop da0a099 的主进程](https://github.com/CPJiNan/FduNav-Desktop/tree/da0a099896dc5b92ed1383811c59a75700052b71/src/main) 核对。这个版本的模型消费者使用同一个 `LlmSettingsService`。只有用户明确启用 Codex 时，插件才会将已验证的本机地址和选定模型保存到该服务，密钥留空。继续使用原 API 或关闭全局 LLM 时不需要启动 Codex。FduNav 的业务页面、数据处理与权限检查保持原样。新请求无需经过插件页面，关闭页面后仍可使用。

| 功能 | 上游入口 | 对应的验证 |
|---|---|---|
| 全局设置、模型列表、连接测试 | `llm.ts` 和 `llm-settings.ts` | 读取 ChatGPT 模型、优先选择 Terra、无密钥测试、保留提示词、错误回滚 |
| 聊天、重试、多轮上下文、用量 | `chat.ts` 和 `llm-stream.ts` | 使用原版发送和重试处理器、内存 SQLite、流式文本与用量 |
| 课表、待办、日程、通知、记忆、邮件及检索工具 | `chat-tools.ts` 和 `research-tools.ts` | 真实工具清单的转换，模拟日程工具请求与结果回传。工具执行和审批留在宿主 |
| 长对话压缩、记忆候选 | `chat.ts` 和 `chat-context.ts` | 流式 JSON、上游压缩格式校验、记忆证据匹配 |
| 检索答案核对、修订 | `chat-review.ts` | 通过上游复核逻辑完成一次核对和一次改写 |
| 单条和后台通知摘要、相关性 | `notice-summary.ts` 和 `summary-queue.ts` | 上游摘要队列、结构化输出、模型标识、缓存复用 |
| 日报提取、综合建议 | `daily-report.ts` | 上游日报生成入口、合成通知、证据、概览和建议持久化 |
| 已获权限的插件和桌面组件 | `plugin-llm.ts` | 上游模型管理器的普通、仅系统消息和流式文本生成，拒绝无权限调用。两个不同插件可各自授权并使用相同请求编号 |

`bridge/http.mjs` 将 `GET /health/models` 用于本机状态查询，对外的模型请求仍使用 `GET /models` 与 `POST /chat/completions`。后者支持 JSON 和 SSE。流式与非流式共用 `bridge/protocol.mjs`、`bridge/codex.mjs` 和官方 Codex App Server。只将模型提出的工具调用作为数据返回。用户确认、数据权限、工具执行、记忆保存和资料检索由原应用负责。宿主的供应商扩展字段如 `thinking` 不会被当作 Codex 执行参数。

独立的搜索 API、校园登录、网络抓取和第三方插件自建的模型客户端不使用此全局服务。它们的认证方式与行为保持原样。测试没有实际寄送邮件、访问校园系统、调用外部检索或执行写入操作。模拟模型测试不能证明真实账号的模型权限或输出质量。

复核新上游版本时，在其源码根目录搜索 `getConnection(`、`completeLlm`、`streamLlmWithTools`、`/chat/completions` 与 `/responses`，确认新增路径是否仍使用全局设置。按 TESTING.md 重新跑集成测试。

## 界面和扩展边界

「常规」对照原版 `LlmPanel.tsx` 实现，响应上限与已知提示词支持原版重置行为。新增工具名按宿主返回值展示，新增提示词字段可动态识别。保存时重新读取设置并合并改动。如果发现同一字段已被修改，会停止保存。当前宿主没有版本锁，无法保证读取与写入之间的原子性。

插件只声明 `views["settings.llm"]` 和 `llm` 权限。FduNav 只允许替换整个视图。页面根据宿主实际配置展示 API、Codex 或关闭状态。自有 API 的输入和保存由宿主负责，点击「原版 LLM 设置」时关闭本次 MessagePort，通过宿主 PluginFrame 的视图回退机制显示原生 LlmPanel，包括 WebSearchPanel、UsagePanel 和 MemoryPanel。切走再进会创建新视图。如果环境没有 MessagePort 关闭事件，页面提供插件管理入口，临时禁用后即可查看原生设置。整窗插件如自行绘制设置页，可能不加载此视图。

`helper.mjs` 待命时只将本机存储文件变动作为信号，操作前通过 FduNav CLI 复核插件身份、版本、启用状态及请求。启动请求只包含固定动作、一次性随机编号和时间戳。停止请求还必须指定由本助手管理的当前会话。回执必须与本次编号、配对会话一致。重复点击会复用服务。助手不会替用户启用插件或全局 LLM，也不会终止其他进程。

`bridge/health.mjs` 将本机服务、桌面窗口、CLI、配对会话、当前模型和失败记录分别检查。状态请求仅在回环地址的配对路径生效。在允许探测的 Codex 面板可见且 LLM 开启时，通过密钥留空并排除宿主原密钥的临时配置调用 `llm.models`。健康查询与正常模型列表分开，不会触发工作区选择或发送生成请求。未成功确认状态时不显示「已连接」。CLI 登录和模型目录缓存最长 60 秒，已知模型调用失败会提前使状态失效。

其他插件按 [接入指南](integrations/README.md) 复用宿主模型。独立客户端需自行适配。
