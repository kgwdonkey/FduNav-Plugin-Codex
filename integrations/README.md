# 让其他插件使用同一模型

FduNav API 1 和 API 2 的插件都可以复用宿主全局模型。切换全局服务后，后续请求使用新连接。自行请求第三方模型地址的插件需要调整调用路径。

## 调用文本生成

- API 1 插件在 `plugin.json` 中声明 `llmGenerate` 并由用户授权。通过 `connectPlugin()` 获得 `sdk.llm`。生成文本无需 `llm` 设置权限。
- API 2 插件使用 `connect()` 返回的 `ctx.model`。调用直接返回 `Result<T>`，先检查 `ok`，再读取 `data`。API 2 清单不接受 `permissions`。
- 两种插件都可以在自己的包中引用 [llm.mjs](llm.mjs)。把已握手的客户端或上下文作为下面的 `sdk` 传入，封装会统一处理返回值、错误、取消和流式增量。`output` 和 `stop` 是调用方的文本元素和停止按钮。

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

省略 `onDelta` 会使用普通文本生成。`await model.status()` 仅表明全局模型开关是否开启。模型权限、连接和额度在实际请求时检查。消息类型和长度以[当前宿主校验](https://github.com/CPJiNan/FduNav-Desktop/blob/a0cf5b9c84eb1496228cb07e8c796feef3606d0c/src/main/plugin-llm.ts)为准。模型输出应作为文本展示。

每个调用方使用自己的插件 ID。新版宿主按插件和请求编号管理取消操作，同一插件的多个窗口也应避免重复编号。不要把配对地址、登录信息或工作区路径传给调用方。此接口只提供文本生成，不授予插件读取校园数据、执行操作或注册聊天工具的权限。

## 本插件的连接方式

市场版 2.0 由 API 2 主程序直接加载插件后台。其他插件使用上文的全局模型接口，无需持有连接地址、调用连接管理动作或启动额外程序。工作区、模型切换和恢复由 Codex 设置页控制。主程序直接禁用后，后台会在重新启用时检查恢复记录。

## 随整窗主题显示

见[主题和局部插件接入示例](appearance/README.md)。示例基于早期界面协议，公开配色消息仍可复用。API 2 主题应通过 `ctx.ui.mount`、`setRegion` 和 `unmount` 挂载设置页。设置替换页通过 `ctx.ui.showOriginal()` 返回原版设置，桌面组件使用 `ctx.router.open('settings.llm')`。
