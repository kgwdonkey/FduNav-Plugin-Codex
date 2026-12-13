# 验证范围

基准为 [FduNav-Desktop da0a099](https://github.com/CPJiNan/FduNav-Desktop/commit/da0a099896dc5b92ed1383811c59a75700052b71)。测试使用 Linux、Node.js 24、Python 3.12 和 Chromium。没有改动宿主源码，也没有连接实际校园账号或读取校园内容。

- 通过上游 `PluginStore` 对 `package.zip` 完成解压、清单校验、首次启用、重载和资源定位。
- 使用上游 `PluginConnection`、`PluginRuntime`、LLM 处理器与流解析器，配合内存数据库和独立的模拟 CLI，测试模型列表、连接测试、旧密钥保护、保存、结构化摘要、日报提取、流式回复、工具回传和用量。
- 验证本机地址校验、拒绝 API Key 登录、拒绝网页来源、意外工具、消息大小、错误和中断处理。以上 Node 测试共 9 项。
- 从发布包解压后，用隔离的临时用户目录和模拟 CLI 验证启动、端口、配对文件权限、重启、模型列表和文本请求。界面测试用 Chromium 的模拟宿主和 MessageChannel 验证点击过程、中文提示词、旧密钥确认、导航、深浅色模式及三种宽度。
- 另以官方 CLI 0.177.4 对接回环模拟模型，核对动态工具事件、历史工具结果注入与最终文本分片。真实 ChatGPT 登录类型与模型列表可读取，但当前云环境推理返回 `unauthorized`。尚未在用户的真实账户、完整 Electron 桌面应用或 Windows、macOS 上做端到端验证。

## 复测

2026-12-13 Windows 本机复测：Node.js 24.18.0、Codex CLI 0.177.4；9 项宿主和桥接自动测试及隔离启动测试通过。真实 ChatGPT 登录读取模型并完成一条仅回复 OK 的生成测试。Windows FduNav 桌面应用从压缩包安装并启用插件，插件页读取模型及真实连接测试成功（7.6 秒）；未更改原有 LLM 设置或清除原密钥，因而未验证保存后的聊天及真实工具调用。Windows 启动测试未检查配对文件的 ACL。

在源码目录执行。宿主测试需要独立检出的 FduNav Desktop 源码。UI 测试要求系统已安装 Chromium 和 Python Playwright。

```sh
python3 build.py
export FDUNAV_ROOT=/path/to/FduNav-Desktop
node --test --test-isolation=none tests/bridge.test.mjs tests/host.mjs
python3 tests/startup.py
python3 tests/ui.py
```

独立运行 `node tests/smoke.mjs` 将使用本机 Codex 账号，向模型发送一次 `Reply with only OK.`。该命令会使用少量额度，不包含在离线测试中。
