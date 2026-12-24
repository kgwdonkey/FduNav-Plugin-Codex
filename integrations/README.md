# 让其他插件使用同一模型

使用 FduNav API 1 的插件可直接复用全局模型服务。已经调用宿主 `sdk.llm` 的插件可以保持原样。用户选择新的全局服务后，它们的后续请求会使用新连接。自行请求第三方模型地址的插件需由其作者调整调用路径。

## 调用文本生成

1. 在调用方插件的 `plugin.json` 中声明 `llmGenerate` 并由用户授权。生成文本不需要设置权限 `llm`。
2. 通过上游 [connectPlugin](https://github.com/CPJiNan/FduNav-Desktop/blob/da0a099896dc5b92ed1383811c59a75700052b71/src/plugin-sdk/index.ts) 取得当前插件自己的 `PluginClient`。同一个页面复用现有握手。
3. 可直接调用 `sdk.llm.complete` 或 `sdk.llm.stream`。也可以把本目录的 [llm.mjs](llm.mjs) 放进调用方包，引用下面的封装。下面的 `sdk` 是已连接的客户端，`output` 和 `stop` 是调用方的文本元素和停止按钮。

```js
import { createModelClient } from './llm.mjs'

export async function summarize(sdk, text, output, stop) {
  const model = createModelClient(sdk)
  const controller = new AbortController()
  stop.onclick = () => controller.abort()
  output.textContent = ''
  try {
    const messages = [
      { role: 'system', content: '请用一句话概括用户提供的材料。' },
      { role: 'user', content: text }
    ]
    output.textContent = await model.generate(messages, {
      signal: controller.signal,
      onDelta: part => { output.textContent += part }
    })
  } catch (error) {
    output.textContent = error.name === 'AbortError' ? '已停止' : error.message
  } finally {
    stop.onclick = null
  }
}
```

省略 `onDelta` 会使用普通文本生成。`await model.status()` 仅表明全局模型开关是否开启。模型权限、连接和额度在实际请求时检查。消息类型和长度以 [宿主校验](https://github.com/CPJiNan/FduNav-Desktop/blob/da0a099896dc5b92ed1383811c59a75700052b71/src/main/plugin-llm.ts) 为准，当前仅支持非空的 system 和 user 文本。模型输出应作为文本展示。

每个调用方使用自己的插件 ID 和权限。宿主按插件、窗口和请求编号管理取消操作。不要把配对地址、登录信息或工作区路径传给调用方。此接口只提供文本生成，不授予插件读取校园数据、执行操作或注册聊天工具的权限。

## 扩展连接程序

| 需要调整的内容 | 维护位置 |
|---|---|
| 插件身份、版本、菜单和入口 | `plugin.json`。握手与安装器从清单读取身份。 |
| 默认模型、显示名称、认证文案、图标、导航、端口及工作区开关 | `runtime.json`。默认值和账号模型列表分开处理，用户已选且仍可用的模型优先。 |
| 提示词与工具 | `form.mjs` 按 `llm.get` 的实际字段渲染。已知分组、默认值和长度来自 `native/host.json`。新增字符串字段以 Prompt 或 Instructions 结尾即可被识别。未知字段缺少可靠默认值时不提供重置按钮。工具列表取自 `toolDescriptions`，调用时只接受本轮请求中声明的工具。 |
| 新的模型服务 | 在 `bridge/providers.mjs` 的本地注册表登记受信任的工厂。把对应文件列入 `files.json`，更新 `runtime.json` 的 transport、模型、兼容标记、收件方、能力和提示。新服务应使用独立存储键并关闭旧版配对兼容。 |
| 页面资源和启动程序 | `files.json` 是 ZIP 和目录安装共用的文件清单。启动程序在本机独立运行。 |

工厂接收 `{home, cwd, workspace, profile}`，返回 `{api, models}`。启动模型列表和 `api.models(signal)` 返回的列表应含本服务的 `automaticModel` 标记。实现 `api.chat(request, signal, onDelta)` 时遵循 [HTTP 层](../bridge/http.mjs) 和 [请求转换](../bridge/protocol.mjs) 的数据形状。启动前验证自己的登录方式，响应取消请求，按真实数据去向更新告知文案。配对协议 1 校验 transport 和能力。只有双方都支持工作区才显示选择器。发布包内仅注册 Codex。插件消息和外部配置没有动态加载或执行模块的入口。

## 随整窗主题显示

见[主题和局部插件接入示例](appearance/README.md)。已有设置插槽的主题只需发布外观提示。局部增强页在自身服务握手完成后读取可选外观，未收到时继续使用其默认界面。普通组件不参与。

## 设置页和启动按钮

v1.4.0 沿用 API 1 和 `views["settings.llm"]`，另注册 `codex-settings` 独立窗口。整窗主题没有原生设置入口时，用户可从系统托盘的「桌面组件」打开窗口。首次增加 `widgets` 权限时由用户重新启用插件。原有插件无需修改清单。

当宿主在握手中声明 `capabilities.settings` 时，设置替换页通过 `settings.showOriginal()` 返回原版 LLM 设置，独立窗口通过 `settings.open("settings.llm")` 请求宿主导航。旧宿主沿用关闭页面端口回退和原有组件导航。页面卸载不会启停本机服务。

`connector.mjs` 负责本机连接的启停。点击「启动连接」会写入 `launcher-request-v1`，其中只有固定动作 `start`、随机请求编号和时间。用户手动运行的 `helper.mjs` 通过桌面 CLI 确认当前插件、设置视图和启用状态，然后发布 `desktop-v1` 配对和带同一编号的 `launcher-reply-v1`。`stop` 请求还会带上会话标识，助手核对归属后只关闭自己管理的当前服务。独立启动程序和其他模型服务不会收到关闭命令。状态检测只读，不使用旧 API Key，不产生推理请求。

清单的可选字段 `nativeHelper.entry` 指向包根的 `fdunav-codex-helper.cjs`。只有握手同时声明 `capabilities.nativeHelper`、`capabilities.nativeHelperPackage` 时，点击启动连接才可直接请求授权随包助手。用户看到真实的宿主确认。插件只调用无路径、无命令参数的 `nativeHelper.wake()`，不会自行决定可执行文件。进程启动后，页面以 `launcher-probe-v1` 核对一次性请求和版本，再发起新的启动请求。未授权、文件变动或应答失效时停止操作。

旧宿主没有随包能力时，若同版本的外置助手已经启动，页面会等待同一轮探测并复用助手。仅在用户明确选择「绑定外置助手」时才请求旧宿主的首次文件选择。已绑定旧助手的唤醒保留。

随包助手与全局接管是两项独立能力。原版 `185433f` 只提供外置助手绑定。增强版的前台 `settings.llm` 视图和可见、未锁定的组件在握手声明 `capabilities.helperLlm` 时可以使用 [PR #94](https://github.com/CPJiNan/FduNav-Desktop/pull/94) 的 `client.helperLlm`。单独安装这个插件无法补全宿主接口。

- `status()` 返回当前插件是否正在接管。用户的接管开关是偏好，不能用来判断实际服务。
- 用户点击唤醒后，同一视图用 `activate({baseUrl, model})` 申请接管。本机地址须为回环地址。宿主执行无密钥测试，测试通过后才使用独立配置。请求不得传入其他配置 ID、配置名或密钥。
- `restore()` 释放当前插件的接管，保留配对。助手停止或退出也会释放。若用户在测试期间改变了当前配置，宿主会终止本次切换。

助手待命、服务配对、连接状态与保存全局设置分别核验。v1.6.1 助手接受 v1.3.1、v1.4.0、v1.4.1、v1.5.0 和 v1.6.0 原始清单的启停请求，但只对同版本页面确认唤醒探测。原生能力见 [FduNav 主程序 PR #61](https://github.com/CPJiNan/FduNav-Desktop/pull/61)。

## 随上游升级

以受信任的 FduNav Desktop 源码目录作为 `FDUNAV_ROOT`，执行 `node tools/sync-native.mjs --check` 比对版本和资源。需要升级时，先在独立分支运行 `node tools/sync-native.mjs`，复核原版 LlmPanel 的结构、样式、提示词、图标和许可，再按 [TESTING.md](../TESTING.md) 全量复测。同步工具不随安装包运行。模型服务与消费插件的离线示例见 [adapters.test.mjs](../tests/adapters.test.mjs) 和 [host.mjs](../tests/host.mjs)。
