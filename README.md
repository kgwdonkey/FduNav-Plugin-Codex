# Codex 连接 · FduNav

在 **设置 → LLM** 里选择自己的 API Key、用 ChatGPT 登录的 Codex，或关闭 LLM。聊天、通知摘要、日报和获授权的插件沿用 FduNav 的全局模型。安装插件后会保留当前配置，侧栏不会增加入口。

[下载 v1.4.1 安装包 package.zip](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.4.1/package.zip) · [版本说明](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/tag/v1.4.1) · [使用与问题反馈](https://github.com/kgwdonkey/FduNav-Plugin-Codex/issues)

## 手机与平板

移动适配包含在当前源码构建的 `package.zip` 中。上方 v1.4.1 发行包仍是桌面版。使用 [FduNav Mobile](https://github.com/CPJiNan/FduNav-Mobile) 时，打开 **设置 → LLM** 可以查看模型、关闭 LLM 或恢复已保存的 API 配置。填写接口和密钥时点「原版 LLM 设置」，完成后点「返回 Codex 连接」。手机与平板上的配置由各自的宿主管理。

本机助手和 Codex 登录需要桌面环境。手机与平板不会启动助手、轮询桌面状态或连接电脑的本地地址。安装整窗主题时，在映景壁纸和新秩序之间选择一个使用，Codex 连接可以同时启用。原生设置与插件窗口共享当前设备的全局模型配置。

## 在桌面端从市场直接连接

1. 打开 Codex 桌面端，确认已用有 Codex 使用权限的 ChatGPT 账号登录。完成 FduNav 的首次登录和消息偏好设置。
2. 在「设置 → 插件 → 插件市场」搜索 **Codex 连接**，安装并启用。也可以从本页下载 `package.zip`，在「安装插件 → 从压缩包安装」中直接导入 ZIP。
3. 在「设置 → LLM」点 **使用 Codex → 启动连接**。支持随包助手的 FduNav 首次会展示来源、文件名和 SHA-256。确认信任后点 **授权并启动**。无需再下载、解压或选择助手文件。助手已经待命时会直接配对。
4. 看到「已配对」后可以先测试模型。仅在确定要切换全局服务时点 **测试并启用 Codex**。连接成功不会自动清除原来的密钥，也不会自动启用已关闭的 LLM。

**主程序版本要求**　直接授权随包助手需要 FduNav 支持 `nativeHelperPackage`。已发布的旧宿主仍可使用已有助手，首次使用的兼容步骤见下文。插件市场重新安装可更新插件，主程序的版本检查不会代为更新插件。

## 在整窗主题下打开

在默认界面、映景壁纸或新秩序中打开 **设置 → LLM**。支持设置插槽的 FduNav 会在主题内显示 Codex 连接。配色、按钮形状和留白可随主题变化，打开原版 LLM 设置时沿用宿主外观。对接方式见[局部插件外观示例](https://github.com/kgwdonkey/FduNav-Plugin-Codex/tree/main/integrations/appearance)。

其他整窗主题没有接入时，可按 **Ctrl+,** 或在系统托盘选「原生设置 → LLM」，也可用「桌面组件 → Codex 连接 → 显示」。使用旧版宿主时可从插件管理卡片打开独立窗口。独立窗口与主窗口共用配置。若窗口无法操作，请先在托盘菜单中解锁该组件。修改自己的 API Key 时，点「前往主窗口配置」。

## 选择模型来源

页面顶部显示当前生效的配置。三个选项用于查看相应操作，**点选本身不会切换服务**。

| 想做什么 | 操作 |
| --- | --- |
| 继续使用自己的 API Key | 保持当前配置即可，无需运行 Codex 或助手。要更换地址、密钥或模型，点「使用自己的 API Key → 打开原版设置」。 |
| 使用 Codex | 点「使用 Codex → 启动连接」。完成配对后，再选择模型并确认启用。 |
| 暂时不用模型 | 点「关闭 LLM → 确认关闭 LLM」。FduNav 会中断当前模型请求，保留已保存的配置和密钥。 |

**FduNav 只保存一套全局模型配置。** 如果已保存 API Key，请在正式切换到 Codex 前自行备份。启动、配对和单独测试都不会清除密钥。只有勾选「已备份原密钥，同意在切换成功时清除」并通过切换测试，才会清除原密钥。之后要换回原服务，请在原版设置中重新填写。若只是关闭过 LLM，原 API 配置仍在，可直接点「启用已保存的 API 配置」。

## 连接与更新

新配置优先显示 GPT-6.1 Terra。账号没有列出它时请选择可用模型。全局 LLM 已打开时可先点「测试连接」。正式切换会发送一条要求只回复 OK 的消息，使用少量额度。测试通过后才保存配置。点「打开聊天」即可回到原生聊天页。

**授权范围**　随包助手是具有当前用户本机权限的程序。仅在核对来源并信任该程序时授权。安装、启用、打开页面都不会自动启动它。不同来源或文件内容发生变化时，FduNav 可能要求重新授权。可在宿主原生插件管理中撤销授权。拒绝本次授权不会改动原来的 API 配置。

### 旧版 FduNav

- 已有同版本助手在运行时直接点「启动连接」。即使刚打开页面，也会先等待助手应答。
- 不支持随包授权时，可另行下载上方同版本 ZIP，解压到固定目录，在 Windows 双击 `helper.cmd`，在 macOS 双击 `helper.command`。看到「助手已待命」后回到 FduNav 点「启动连接」。
- 仅支持外置助手绑定的宿主可以在助手未响应时选择「绑定外置助手」，手动选定解压目录里的 `fdunav-codex-helper.cjs`。不要选宿主的插件安装目录。
- 从 v1.3.1 升级时需确认新增的桌面组件权限，重新启用插件。从 v1.4.0 升级时如有手动运行的旧助手，请先退出旧助手。若继续使用旧版宿主的登录待命，请更新快捷方式。

### Windows 登录后待命

这是可选功能。安装 [Node.js](https://nodejs.org/) 22 或 24 后，在解压目录的终端执行 `node login.mjs enable`，会为当前用户创建名为 FduNav Codex Helper 的 Windows 启动快捷方式。下次登录后助手在后台等待，**仍需手动点「启动连接」**。待命不会启动模型、占用连接端口或切换全局服务。

用 `node login.mjs status` 查看快捷方式，`node login.mjs disable` 取消登录待命。移动目录或升级后请从新目录再次运行 enable。未设置登录待命且宿主没有唤醒能力时，重启电脑或退出助手后需要重新运行助手。

![设置 → LLM 中的三种选项及 Codex 连接状态，使用模拟数据](https://raw.githubusercontent.com/kgwdonkey/FduNav-Plugin-Codex/v1.4.1/docs/llm-settings.png)

## 关闭与恢复

- **关闭 Codex** 会停止助手管理的当前连接，并暂停 Codex 状态检查。使用自己的 API 时，该服务会继续工作。如果全局模型正在使用 Codex，插件会同时停用它。再次使用时，点「使用 Codex → 启动连接」。
- **关闭 LLM** 只控制 FduNav 的全局模型开关。若还想停止本机连接，请同时关闭 Codex 或退出助手。
- **退出助手** 可在原生插件管理撤销随包助手授权。自行启动的助手可在 Windows 双击 `stop-helper.cmd`，也可在助手窗口按 Ctrl+C，或在解压目录运行 `node helper.mjs --stop`。用 `start.cmd` 或 `start.command` 独立启动的连接需在它自己的窗口按 Ctrl+C。
- **卸载插件** 前，如果设置过登录待命，请先执行 `node login.mjs disable`。然后切回需要的模型服务或关闭全局 LLM，再退出助手。停用或卸载插件不会自动还原旧配置。

## 连接状态

| 页面提示 | 含义与处理 |
| --- | --- |
| 等待启动 / 助手未响应 | 打开 Codex 后点击「启动连接」，按宿主提示授权。已有旧助手时先退出，再重试。 |
| 正在验证模型 / 模型待确认 | 首次打开、唤醒电脑或网络较慢时，助手会在后台核验登录和模型列表。稍等即可，页面会自动复查。 |
| 已配对 | 已取得本机地址。查看顶部的当前配置，确认是否还需要启用 Codex。 |
| 已连接 | 当前全局模型指向本机连接，最近检查确认桌面端、CLI 和所选模型可用。实际推理还取决于网络、权限和额度。 |
| 桌面端已退出 | 未检测到 Codex 主窗口。独立 CLI 可能仍可用，页面会提示。重新打开桌面端后会自动复查。 |
| 连接已断开 / 配对已失效 | 连接程序停止、暂时不可达或已更换会话。检查助手，重新启动连接或刷新。 |
| 旧版连接 / 桌面端状态未知 | 当前程序无法确认桌面端状态。请更新助手或单独测试连接。 |
| 模型不可用 / 模型请求失败 | 点击「获取模型」核对模型列表，检查登录与额度后重新测试。 |

Codex 面板可见、全局 LLM 已启用且已有配对时，通常每 3 秒检查一次，约 6 秒没有新结果就撤销上次的在线标记。失败后会降低重试频率。状态检查不会发起模型生成。使用自有 API 或关闭 LLM 时，留在相应选项下无需检测 Codex。

## 常见问题

**找不到三种选项，或 LLM 标签是灰色的。** 确认插件已启用，并已完成 FduNav 登录和消息偏好设置。旧整窗主题可能没有同步宿主修复。更新主题，或从托盘进入「原生设置 → LLM」。

**要编辑自己的密钥、网页搜索、用量或记忆。** 点右上角「原版 LLM 设置」。离开 LLM 标签再回来即可重新进入插件界面。若旧版宿主不支持直接切换，可临时停用本插件。

**助手找不到 Codex 或登录失败。** Windows 会先查找已安装的 CLI，找不到时可尝试使用正在运行的 Microsoft Store 版 Codex 内置 CLI。若需单独安装，请参阅[官方 Codex CLI 文档](https://developers.openai.com/codex/cli/)，用 `codex login status` 检查登录方式，必要时执行 `codex login` 并选择 ChatGPT。Codex 模式不接受 CLI 的 API Key 登录，这不影响 FduNav 自己的 API Key 模式。

**双击助手没有启动。** 可安装 [Node.js](https://nodejs.org/) 22 或 24 后，在解压目录执行 `node helper.mjs`。macOS 解压丢失执行位时也可运行 `sh helper.command`。Windows 便携版请先打开 FduNav，多个安装同时运行时可设置 `FDUNAV_INSTALL_DIR` 指向 FduNav.exe 所在目录。

**需要直接启动或手动配对。** 退出助手后，双击 `start.cmd` 或 `start.command`，按提示安装、登录和配对。直接启动时若缺少 CLI，程序会先询问是否下载 npm 官方平台包 0.177.4，校验 SHA-512 后解压到用户目录。也可以运行 `node start.mjs --manual`，把终端显示的完整地址粘贴到「使用 Codex → 接口地址」。

## 可选设置

- 默认使用只读临时工作区。配对后展开「工作区」可选择本机文件夹或恢复自动。手动模式可用 `node start.mjs --workspace "/absolute/path"` 指定目录，使用 `--workspace auto` 重置。
- 已连接时可调整响应上限、提示词和工具说明。只修改这些字段时，保存不会调用模型。旧版 `codex-default` 优先使用 Terra，缺少时沿用 CLI 的默认模型。
- `FDUNAV_CODEX_PORT` 可替换默认端口 46357。`FDUNAV_CODEX_BIN` 和 `FDUNAV_CLI_BIN` 可分别指定官方 Codex CLI 和 FduNav CLI 的绝对路径。使用自定义配置目录时，助手与 FduNav 的 `FDUNAV_USER_DATA_DIR` 需保持一致。

## 数据与权限

插件声明 `llm` 设置权限和 `widgets` 桌面组件权限。桌面组件用于提供独立设置窗口。自有 API 的密钥由 FduNav 原版设置管理。助手通过 FduNav 命令行核对本插件的启停请求，只处理自己管理的连接。它不读取登录令牌文件，不接收任意命令或程序路径。

**启用 Codex 后，模型请求会经 Codex 发往 OpenAI。** 内容可能包括聊天历史、个人偏好、邮件、课表、通知、工具结果和获授权插件提供的数据。校园身份认证、实际工具执行和审批仍由 FduNav 处理。每次请求使用独立只读临时会话，连接程序不记录请求和回复正文。

连接程序只监听本机 IPv4 回环地址。配对路径保存在用户目录的 `.fdunav-codex/pairing` 和本机插件存储中，启用后还会写入全局模型地址。知道地址的本机程序也能消耗额度，请勿分享完整地址或包含它的截图。工作区路径保存在 `.fdunav-codex/workspace.json`，插件页只显示目录名。

## 开发与验证

本插件采用 [FduNav 插件 API 1](https://github.com/CPJiNan/FduNav-Desktop/blob/77989e48b1f8528ceed8ff38eaa5c1243cdd0324/src/shared/plugins.ts)，替换 `settings.llm` 视图。使用 [FduNav 命令行](https://github.com/CPJiNan/FduNav-Desktop/blob/77989e48b1f8528ceed8ff38eaa5c1243cdd0324/docs/cli.md) 配对，通过 [Codex App Server](https://developers.openai.com/codex/app-server/) 连接模型。部分协议字段仍为实验接口。只适配 FduNav 使用的文本和工具请求，每轮最多返回一个工具请求。

开发者请在源码根目录先执行 `npm ci --ignore-scripts` 安装构建工具，再运行 `python build.py` 构建 `package.zip`。已在 Windows 上测试，macOS 的完整流程尚未实机验证。参阅[验证记录](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.4.1/TESTING.md)、[功能覆盖](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.4.1/COVERAGE.md)和[其他插件接入指南](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.4.1/integrations/README.md)。

这是独立开发的第三方插件。原版样式、图标路径和提示词来自 FduNav Desktop，保留 [GNU AGPL v3 许可](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.4.1/native/LICENSE)和[来源说明](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.4.1/native/NOTICE.md)。ChatGPT 名称和[服务图标](https://chatgpt.com/cdn/assets/startup-v2/optimized/assets/favicon.6a33781f61.svg)归 OpenAI 所有。
