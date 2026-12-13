# Codex 连接 · FduNav Desktop

通过官方 Codex CLI 的 ChatGPT 登录，让 FduNav 原有的聊天、通知摘要、日报和已获授权的模型插件使用 Codex。无需填写 API Key。需要有 Codex 使用权限和可用额度的 ChatGPT 账号。这个项目由第三方独立开发。

## 首次使用

1. 在运行 FduNav 的电脑上安装 [Node.js 24 LTS](https://nodejs.org/)（也支持 Node.js 22）。在终端安装或更新 [官方 Codex CLI](https://developers.openai.com/codex/cli/)。

   ```sh
   npm install -g @openai/codex
   codex login status
   ```

   如果状态不是 `Logged in using ChatGPT`，请运行 `codex login`，选择 ChatGPT 完成登录。已登录的用户可以直接复用登录状态。如果要保留已有 API Key 登录或独立隔离其他配置，可另设 `CODEX_HOME`，在同一终端登录和启动。

2. 保留下载的 **package.zip**，并将它解压到单独的文件夹。在该文件夹运行以下命令。Windows 也可以双击 `start.cmd`。

   ```sh
   node start.mjs
   ```

   复制终端显示的完整本机地址。它以 `http://127.0.0.1:` 开头，以 `/v1` 结尾。使用期间保持窗口开启，按 Ctrl+C 停止。下次使用只需再次启动，再打开 FduNav。

3. 在 FduNav 打开 **设置 → 插件 → 安装插件 → 从压缩包安装**，选择原来的 **package.zip**，启用「Codex 连接」。也可以选择「从文件夹安装」并指向解压后的目录。只需安装一次。
4. 在侧边栏打开 **Codex 连接**。若 LLM 处于关闭状态，请先点「启用 LLM」。这会启用宿主当前配置。粘贴完整地址，点「读取模型」，选择 Codex 默认模型或指定模型，然后点「测试连接」。测试会发送一条要求只回复 OK 的消息。
5. 测试通过后点 **应用到 FduNav**。原提示词、工具描述和响应上限会保留。若之前保存过 API Key，请先自行备份，确认勾选后保存时才会清除它。插件无法读出或恢复原密钥。保存会中断现有的模型任务。
6. 点「打开聊天」，试着问「请列出今天的日程」。校园工具由 FduNav 按原有权限与确认流程执行。

## 数据和权限

- 仅声明 `llm` 设置权限，不读取账号令牌文件，不申请邮件、校园账号或网络访问权限。连接程序通过 Codex 的标准输入输出协议检查 ChatGPT 登录。检测到 API Key 登录会停止。
- 「应用」会改变 FduNav 的全局 LLM 配置。模型请求可能含有聊天历史、个人偏好、邮件、课表、通知、工具结果或其他插件提供的内容，**会经 Codex 发往 OpenAI**，受账号的数据政策和额度限制。仅在允许处理这些数据时使用。程序不会主动同步校园数据。
- 连接程序只监听本机 IPv4 回环地址，拒绝网页来源和带 Authorization 的请求。随机配对路径仅在这台电脑上使用，保存在用户目录的 `.fdunav-codex/pairing`，保存后也存在 FduNav 的接口地址中。不要分享地址或包含它的截图。拥有本机访问权且知道地址的程序也能消耗额度。只安装可信插件，特别是有 LLM 设置权限的插件。
- 每次请求创建独立的只读临时会话，关闭环境访问、Shell、应用、插件和网页搜索，检查 MCP 隔离状态。连接程序不记录请求正文或回复。宿主及 Codex 自身仍按各自的数据策略处理信息。请在受信任的个人电脑上使用。
- 停用或删除插件不会自动撤销全局设置。先在 **设置 → LLM** 关闭 LLM 或恢复其他服务，再停止连接程序。如设置页还显示之前的内容，请重启 FduNav 后再修改。要更换配对地址，停止程序并移走配对文件，重启后重新配对。

## 常见问题

- **无法启动**。检查 `node -v`、`codex --version` 和 `codex login status`。程序使用 Codex App Server v2 的实验字段，建议使用 `@openai/codex@0.177.4` 或兼容版本。可用 `FDUNAV_CODEX_BIN` 指定官方可执行文件或 npm 的 `codex.js` 绝对路径。端口 46357 冲突时可设置 `FDUNAV_CODEX_PORT` 并重新配对。
- **模型列表正常，测试失败**。列表可能来自 Codex 缓存。请查看连接程序窗口的提示，确认 ChatGPT 登录、网络、模型权限与额度。若出现未授权错误，运行 `codex login` 重新认证。宿主测试连接的时限约 30 秒，非流式请求约 60 秒。慢速模型可能超时。
- **找不到页面**。请确认使用桌面版、已完成 FduNav 首次设置、启用了插件且未进入安全模式。若自定义整窗主题未显示插件页，切回默认界面。
- **手动配置**。可在宿主 LLM 设置填入终端显示的完整接口地址，API Key 留空，模型选择 `codex-default`。若原来有密钥，换站点时宿主要求清除它。请先备份并测试。
- **工具与流式响应**。使用 Codex 的动态工具接口，每轮返回至多一个工具请求，由宿主执行并回传结果。若模型未标记最终文本的阶段，程序等完整文本到达后再发送，以免将过程说明混入答案。仅适配 FduNav 使用的文本与工具请求。

## 实现依据

核对版本为 [FduNav-Desktop da0a099](https://github.com/CPJiNan/FduNav-Desktop/tree/da0a099896dc5b92ed1383811c59a75700052b71)。[插件发布规范](https://github.com/CPJiNan/FduNav-Desktop/blob/da0a099896dc5b92ed1383811c59a75700052b71/docs/development.md) 要求压缩包根目录含 `plugin.json` 和本地 HTML 入口。[插件 API 1](https://github.com/CPJiNan/FduNav-Desktop/blob/da0a099896dc5b92ed1383811c59a75700052b71/src/shared/plugins.ts) 提供 LLM 设置服务，未提供模型供应商注册或启动进程的接口。独立连接程序负责把宿主的 Chat Completions 请求转换成 [Codex App Server](https://developers.openai.com/codex/app-server/) 的临时会话。插件页通过宿主测试并保存本机地址，不需要修改 FduNav。
