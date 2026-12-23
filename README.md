# Codex 连接 · FduNav

在 **设置 → LLM** 里选择自己的 API Key、用 ChatGPT 登录的 Codex，或关闭 LLM。聊天、通知摘要、日报和获授权的插件沿用 FduNav 的全局模型。安装插件后会保留当前配置，侧栏不会增加入口。

[下载 v1.5.0 安装包 package.zip](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.5.0/package.zip) · [版本说明](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/tag/v1.5.0) · [使用与问题反馈](https://github.com/kgwdonkey/FduNav-Plugin-Codex/issues)

## 桌面端按需启动

1. 打开 FduNav，在「设置 → 插件 → 插件市场」安装并启用「Codex 连接」。也可在插件管理中直接导入本页的 `package.zip`。
2. 打开 Codex 桌面端并通过 ChatGPT 登录。进入 FduNav 的 **设置 → LLM → 使用 Codex**。
3. 支持[随包助手和独立配置](https://github.com/CPJiNan/FduNav-Desktop/pull/94)的版本默认打开 **接管全局 LLM**。点击 **启动并接管**，首次核对助手来源和文件摘要，信任后选择「授权并启动」。
4. FduNav 先用一条简短消息测试模型。成功后显示 **已接管全局 LLM**，此时聊天、摘要和日报会通过 Codex 发送至 OpenAI。测试失败会继续使用原服务。只想配对时，先关闭接管开关，再点 **启动连接**。

Windows 登录、启动 FduNav、打开 LLM 设置都不会自动运行本机助手。由 FduNav 启动的助手随主程序完全退出而结束。仅关闭窗口到托盘时，FduNav 进程仍在运行。关闭 Codex 连接后端口释放，助手可在本次 FduNav 会话中继续待命。

在 Windows 上，插件会直接启动已安装的 Codex 原生程序，避免 npm 启动脚本再次打开终端。首次授权在支持该功能的桌面版内完成。可先核对来源和 SHA-256 再决定，等待确认时不会误报启动失败。助手内容更新后需要重新授权。

### 官方版首次绑定

上游桌面端 `185433f` 支持外置助手。请从[同版本安装包](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.5.0/package.zip)将 `fdunav-codex-helper.cjs` 解压到固定的独立文件夹，点「绑定外置助手」，选择该文件并授权。请勿选择 FduNav 已安装插件目录中的文件。首次授权后，再次启动不需要重复选择。升级或撤销授权后可能需要重新确认。

### 从旧版升级

已用 v1.4.x 开启 Windows 登录待命的用户，请在旧版或新版解压目录执行 `node login.mjs disable`。也可在 Windows 启动文件夹移除旧的「FduNav Codex Helper」快捷方式，并退出旧助手。v1.5.0 的登录项工具只支持检查与移除。插件在沙箱内运行，无法自行移除旧版创建的系统快捷方式。

## 手机与平板

使用 [FduNav Mobile](https://github.com/CPJiNan/FduNav-Mobile) 时，可查看模型、关闭 LLM 或恢复已保存的 API 配置。编辑地址和密钥请打开原版设置。移动端不启动助手，也不连接桌面端本地地址。

## 在整窗主题下打开

在默认界面、映景壁纸或新秩序中打开 **设置 → LLM**。支持设置插槽的 FduNav 会在主题内显示 Codex 连接。配色、按钮形状和留白可随主题变化，打开原版 LLM 设置时沿用宿主外观。对接方式见[局部插件外观示例](https://github.com/kgwdonkey/FduNav-Plugin-Codex/tree/main/integrations/appearance)。

其他整窗主题没有接入时，可按 **Ctrl+,** 或在系统托盘选「原生设置 → LLM」，也可用「桌面组件 → Codex 连接 → 显示」。使用旧版宿主时可从插件管理卡片打开独立窗口。独立窗口与主窗口共用配置。若窗口无法操作，请先在托盘菜单中解锁该组件。修改自己的 API Key 时，点「前往主窗口配置」。

## 选择模型来源

顶部「当前全局模型」显示真正提供服务的模型。主窗口与独立窗口各自记住上次查看的面板。**浏览面板、获取模型或单独测试连接都不会切换全局服务。** 接管偏好由两个窗口共用，首次默认开启，手动关闭后会记住选择。

| 想做什么 | 操作 |
| --- | --- |
| 继续使用自己的 API Key | 保持当前配置即可，无需运行 Codex 或助手。要更换地址、密钥或模型，点「使用自己的 API Key → 打开原版设置」。 |
| 使用 Codex | 打开「接管全局 LLM」，点「启动并接管」。如果已配对，打开开关即可测试并接管。 |
| 只连接 Codex | 关闭「接管全局 LLM」，点「启动连接」。已有接管会立即恢复先前的配置与启用状态。 |
| 暂时不用模型 | 点「关闭 LLM → 确认关闭 LLM」。FduNav 会中断当前模型请求，保留已保存的配置和密钥。 |

**支持接管的桌面端**由 FduNav 创建和复用单独的无密钥配置。原来的 API Key 仍由原配置加密保存，无需复制或清除。接管只在助手运行期间生效。停止连接、退出程序、撤销助手或停用插件后恢复先前的服务。若已手动切换到其他配置，插件不会把它切回去。

**旧版宿主**没有接管开关，仍使用「启动连接」和手动启用流程。它只能保存到当前配置。要保留原密钥，请先在原版 LLM 设置中新建并切换至单独的无密钥配置，不要勾选清除原密钥。

## 连接与更新

新配置优先显示 GPT-6.1 Terra。账号没有列出它时请选择可用模型。全局 LLM 已打开时可先点「测试连接」。正式切换会发送一条要求只回复 OK 的消息，使用少量额度。测试通过后才保存配置。点「打开聊天」即可回到原生聊天页。

**授权范围**　随包助手是具有当前用户本机权限的程序。仅在核对来源并信任该程序时授权。安装、启用、打开页面都不会自动启动它。不同来源或文件内容发生变化时，FduNav 可能要求重新授权。可在宿主原生插件管理中撤销授权。拒绝本次授权不会改动原来的 API 配置。

### 不提供助手唤醒接口的旧版

打开 FduNav 后，使用解压目录中的 `helper.cmd`（Windows）或 `helper.command`（macOS）手动运行助手，保留窗口并点「启动连接」。这种单独运行的方式需要自行退出助手。已有同版本助手待命时，插件会先尝试复用。若从 v1.3.1 升级，还需确认桌面组件权限。

![设置 → LLM 中的三种选项及 Codex 连接状态，使用模拟数据](https://raw.githubusercontent.com/kgwdonkey/FduNav-Plugin-Codex/v1.5.0/docs/llm-settings.png)

## 关闭与恢复

- **停止连接** 会结束本次接管并停止助手管理的连接。只关闭接管开关则保留配对，可以稍后重新接管。
- **关闭 LLM** 只控制 FduNav 的全局模型开关。若还想停止本机连接，请同时关闭 Codex 或退出助手。
- **退出助手** 可完全退出 FduNav，或在原生插件管理中撤销助手授权。自行启动的助手可在 Windows 双击 `stop-helper.cmd`，也可在助手窗口按 Ctrl+C，或在解压目录运行 `node helper.mjs --stop`。用 `start.cmd` 或 `start.command` 独立启动的连接需在它自己的窗口按 Ctrl+C。
- **卸载插件** 前，如果设置过登录待命，请先执行 `node login.mjs disable`。然后切回需要的模型服务或关闭全局 LLM，再退出助手。停用或卸载插件不会自动还原旧配置。

## 连接状态

| 页面提示 | 含义与处理 |
| --- | --- |
| 等待启动 / 助手未响应 | 打开 Codex 后点击「启动连接」，按宿主提示授权。已有旧助手时先退出，再重试。 |
| 正在验证模型 / 模型待确认 | 首次打开、唤醒电脑或网络较慢时，助手会在后台核验登录和模型列表。稍等即可，页面会自动复查。 |
| 已配对 | 本机连接可用，尚未接管全局 LLM。 |
| 已接管全局 LLM | Codex 已通过测试，当前为全局模型。关闭接管开关可恢复之前的配置。 |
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

本插件采用 [FduNav 插件 API 1](https://github.com/CPJiNan/FduNav-Desktop/blob/185433f191500cb26811b6fd21d3d4eb2dfb812e/src/shared/plugins.ts)，替换 `settings.llm` 视图。使用 [FduNav 命令行](https://github.com/CPJiNan/FduNav-Desktop/blob/185433f191500cb26811b6fd21d3d4eb2dfb812e/docs/cli.md) 配对，通过 [Codex App Server](https://developers.openai.com/codex/app-server/) 连接模型。部分协议字段仍为实验接口。只适配 FduNav 使用的文本和工具请求，每轮最多返回一个工具请求。

开发者请在源码根目录先执行 `npm ci --ignore-scripts` 安装构建工具，再运行 `python build.py` 构建 `package.zip`。已在 Windows 上测试，macOS 的完整流程尚未实机验证。参阅[验证记录](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.5.0/TESTING.md)、[功能覆盖](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.5.0/COVERAGE.md)和[其他插件接入指南](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.5.0/integrations/README.md)。

这是独立开发的第三方插件。原版样式、图标路径和提示词来自 FduNav Desktop，保留 [GNU AGPL v3 许可](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.5.0/native/LICENSE)和[来源说明](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.5.0/native/NOTICE.md)。ChatGPT 名称和[服务图标](https://chatgpt.com/cdn/assets/startup-v2/optimized/assets/favicon.6a33781f61.svg)归 OpenAI 所有。
