# 在整窗主题和局部插件间共享外观

这里给出两个可以独立使用的接入点。主题负责选择宿主已经登记的设置扩展和分配显示区域。局部插件可以选择采用主题的面板色、文字色、强调色、按钮形状和留白。FduNav 继续管理实际窗口、权限、设置和插件生命周期。

[下载示例源码包](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.4.1/theme-integration.zip) · [宿主 SDK](https://github.com/CPJiNan/FduNav-Desktop/tree/77989e48b1f8528ceed8ff38eaa5c1243cdd0324/src/plugin-sdk)

示例采用 API 1。外观消息是本项目的可选约定，未加入宿主 SDK。没有接入的插件仍可正常运行。主题与局部插件升级可以分开进行。

## 整窗主题

将 `SettingSlot.tsx` 和 `pluginAppearance.ts` 复制到同一目录。示例使用 React 和 `@host/plugin-sdk`，请按你的 SDK 路径调整类型导入。使用现有的 `connectPlugin()` 客户端，无需再握手。保留宿主的首次登录、消息偏好和当前标签校验。父容器需要有确定的高度。

```tsx
import { SettingSlot } from './SettingSlot'

function Panel({client, tab, session, covered, children}) {
    if (!session.tabAllowed(tab)) return null
    if (tab === 'plugins') return children
    return (
        <SettingSlot key={tab} client={client} route={`settings.${tab}`} active={!covered}>
            {children}
        </SettingSlot>
    )
}
```

旧宿主、没有扩展或加载失败时保留原面板。浮层遮挡插槽时传入 `active={false}`。插件管理使用原管理器。勿在主题内创建其他插件的 iframe。若主题已经有挂载逻辑，只需在插槽组件中调用下方的 Hook。自由移动的小窗在拖动时还要调用宿主的 `setRegion`。示例见 [TNO 的 FrameSlot](https://github.com/kgwdonkey/FduNav-Plugin-TNOUI/blob/v1.4.1/src/FrameSlot.tsx)。

```tsx
import { usePluginAppearance } from './pluginAppearance'

const links = kind === 'settings' ? client.state.settings : client.state.pages
const owner = links?.find(link => link.route === route)?.pluginId
usePluginAppearance(mounted ? owner : undefined, 14)
```

第二个参数是期望扩展内容预留的像素数，允许 0 至 24。主题已提供内边距时传 0。主题需定义 `--panel-bg`、`--color-text-primary`、`--color-accent` 和 `--button-radius`，使用原版令牌的主题可直接复用。首屏读取用户资料应独立于具体设置页面，不能依赖用户先打开「消息偏好」。

## 局部增强插件

把 [appearance.mjs](../../appearance.mjs) 和 [appearance.css](../../appearance.css) 列入你的安装包。样式表在基础样式之后加载。在确认收到真实宿主握手且当前处于嵌入页面后执行一次。独立组件不需要执行。

```js
import { followAppearance } from './appearance.mjs'
followAppearance()
```

移动端使用不同的本机端口隔离插件。仅在宿主握手成功后调用 `followAppearance(pluginId)`，传入自身公开的插件标识。桌面端仍调用 `followAppearance()`。

示例沿用 FduNav 颜色变量。自有样式可消费 `--panel-bg`、`--color-text-primary`、`--color-accent`、`--button-radius` 等。紧凑控件可用 `html[data-appearance="compact"]` 限定覆盖范围。保留独立运行时的默认样式。

## 消息边界和回归

- 局部插件只向同一窗口的其他插件帧发出公开的外观请求。桌面端核对插件来源，移动端核对回环地址、同级窗口与当前插槽的公开插件标识，向发送请求的确切来源回复。没有服务调用、令牌、用户信息、图片、文件路径或 HTML。
- 接收方把外观消息当作不可信的显示建议。仅使用格式正确、对比度足够的六位色值、布尔形状和有限整数留白。未收到有效回复时保留默认值。外观响应不代表身份认证，不能用于授权、存储、导航或执行命令。
- 不接收任意 CSS、脚本、网址和用户自定义属性名。主题无法通过这段代码查看另一个插件的页面内容。不会将设置权限授予主题。
- 验证冷启动直达市场、资料不完整、无提供方、切回内置与返回扩展、窗口缩放、拖动、遮挡和卸载。使用 `FDUNAV_ROOT` 让类型、构建和测试指向同一套宿主源码。整窗包内置的组件随主题编译，上游修复此类组件后仍需重新打包。已通过插槽加载的扩展可单独更新。
