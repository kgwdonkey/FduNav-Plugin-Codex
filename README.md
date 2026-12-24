# 重要提醒 · 首次使用 Codex 需要本机助手

**原版 FduNav** 先下载 [v1.6.1 单文件助手](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.6.1/fdunav-codex-helper.cjs)，放到插件目录外的固定文件夹。打开已登录 ChatGPT 的 Codex，在 FduNav「设置 → LLM → 使用 Codex」点 **绑定外置助手**，选择该文件，核对下方 SHA-256 后再授权。以后点 **启动连接** 即可唤醒。

**保留原 API Key** 时，请先在「原版 LLM 设置」选中独立的无密钥配置并点「设为当前」，再启用 Codex。首次新建请看下方「已有 API Key，如何单独保存 Codex？」。**不要勾选清除原密钥。** 只用自有 API 或关闭 LLM 可以跳过助手。

助手会以当前用户权限在插件沙箱外运行。请确认插件和助手版本一致，只运行你信任的文件。[核对发布文件](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.6.1/SHA256SUMS.txt)时，单文件助手的 SHA-256 应为

```text
e28c3720d83d185c51f2fd78e29c779444246805baf01f6565b9204dfaa5ba63
```

### Windows CMD 手动唤醒（可选）

没有绑定入口时，先打开 FduNav 并启用插件。安装 Node.js 22 或 24 后，在助手所在文件夹打开 CMD。可用 `certutil -hashfile ".\fdunav-codex-helper.cjs" SHA256` 核对摘要。确认来源可信、摘要相同后执行

```cmd
node ".\fdunav-codex-helper.cjs"
```

看到「Codex 助手已待命」后保留窗口，在插件里点「启动连接」。按 Ctrl+C 可退出手动助手。已由 FduNav 唤醒时无需重复运行。**待命、配对都不会切换全局模型。** 原版仍需手动测试并启用。

### 交给 Codex 准备文件（可选）

```text
请在 Windows 上为 FduNav 的「Codex 连接」准备外置助手。确认已安装并启用的 local.fdunav.codex 为 1.6.1，版本不符或无法确认就停止。
仅从 https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.6.1/fdunav-codex-helper.cjs 下载单文件。
校验 SHA-256 为 e28c3720d83d185c51f2fd78e29c779444246805baf01f6565b9204dfaa5ba63，不一致就停止。
将核验通过的文件保存在 %LOCALAPPDATA%\FduNav-Codex\1.6.1\ 下，保留原文件名。已存在就核验并复用，内容不同则停止，勿覆盖。
只告诉我校验结果、文件位置及如何在「设置 → LLM → 使用 Codex」里绑定。不要运行助手、代点授权、改启动项、替换主程序、改模型或读取密钥和配对信息。
```

## Codex 连接 · FduNav

[下载 v1.6.1 插件包](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.6.1/package.zip) · [版本说明及校验文件](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/tag/v1.6.1) · [反馈问题](https://github.com/kgwdonkey/FduNav-Plugin-Codex/issues)

在 **设置 → LLM** 里连接本机 Codex、使用自己的 API Key，或关闭全局 LLM。插件不新增侧边栏入口。安装、打开 FduNav 或浏览设置页都不会自动启动助手、发起推理或改变当前模型。

## 原版和增强版有什么区别？

两种桌面端使用**同一个插件包**。原版以 [上游 185433f](https://github.com/CPJiNan/FduNav-Desktop/commit/185433f191500cb26811b6fd21d3d4eb2dfb812e) 为准。增强版指[个人 fork 的 5147b36](https://github.com/kgwdonkey/FduNav-Desktop/tree/5147b367898065b624d6a6c9e3f446c02fd7d974) 构建。[PR #94](https://github.com/CPJiNan/FduNav-Desktop/pull/94) 未合并，随包授权和临时接管只在支持这些能力的构建中可用。**原版无需更换主程序即可唤醒外置助手。**

| 操作 | 原版 FduNav | 增强版 FduNav |
| --- | --- | --- |
| 判断方式 | 首次可见「绑定外置助手」，没有接管开关 | 可见「接管全局 LLM」和「启动并接管」 |
| 首次连接 | 解压同版本助手，选定外部文件并授权 | 核对包内助手，在 FduNav 内授权，无需选文件 |
| 全局模型 | 配对后手动测试并启用，保存到当前配置 | 接管开关默认开启，点击启动后先测试，成功才切换 |
| 保留原密钥 | 提前在原版设置中另建并选中无密钥配置 | 自动创建或复用独立无密钥配置，原 API Key 保留 |
| 恢复原服务 | 回到原版设置，手动把原配置设为当前 | 关闭接管即可恢复，Codex 仍可保持配对 |

### 安装与登录

1. 在「设置 → 插件 → 插件市场」安装并启用「Codex 连接」，或在插件管理中导入上面的 `package.zip`。
2. 打开 Codex 桌面端并通过 ChatGPT 登录，在 FduNav 打开「设置 → LLM → 使用 Codex」。
3. 按下方与你看到的按钮相符的步骤连接。若只要自有 API 或关闭 LLM，可跳过 Codex 登录与助手授权。

### 原版 FduNav

1. 下载[同版本外置助手](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.6.1/fdunav-codex-helper.cjs)，也可从安装包中解压同名文件。保存到固定的独立目录，避免使用 FduNav 已安装插件的目录。
2. 点「绑定外置助手」，选中该文件，核对后授权。以后打开 FduNav 点「启动连接」即可配对。
3. 当前配置为空时，配对后可打开「启用」开关，或选好模型后点「测试并启用 Codex」。想保留已有配置时，请按下方步骤另存。恢复原服务时，在原版设置中选回原配置并点「设为当前」。

#### 已有 API Key，如何单独保存 Codex？

已有独立的 Codex 配置时，在原版设置里将它设为当前即可。首次新建时，原版需要有效的模型列表，不能保存空地址和空模型。

1. 先停止已配对的连接。在已核验的完整插件包解压目录，用 Node.js 22 或 24 执行 `node start.mjs --manual`。只在自己的电脑上查看终端里的完整地址，勿把它发给他人、粘贴到聊天或截图。
2. 保留终端窗口，打开「原版 LLM 设置」，确认全局 LLM 已启用。在「API 配置」中选「＋ 新建配置」，命名为 Codex，粘贴本机地址，API Key 留空。点「获取模型」，选择可用模型并保存。确认原配置仍在，再将 Codex「设为当前」。
3. 按 Ctrl+C 结束这次手动连接。使用同一用户目录和端口时，回到插件点「启动连接」，确认顶部显示的全局模型。以后直接在两套配置间切换。若看不到配置下拉框，请保留原配置，先确认主程序支持多配置。

**插件 UI · 原版宿主对照**　右侧「绑定外置助手」和「启动连接」由插件绘制。左侧导航、设置分类与窗口框架沿用 FduNav 原界面。以下截图使用隔离的 Windows 测试配置。

![插件 UI，原版 FduNav 上首次绑定外置助手](https://raw.githubusercontent.com/kgwdonkey/FduNav-Plugin-Codex/v1.6.1/docs/stock-settings.png)

### 增强版 FduNav

- **要用于聊天、摘要和日报**，保留默认开启的「接管全局 LLM」，点「启动并接管」。首次核对来源、文件名及 [SHA-256 校验值](https://github.com/kgwdonkey/FduNav-Plugin-Codex/releases/download/v1.6.1/SHA256SUMS.txt)，信任后点「授权并启动」。
- **只想配对**，先关闭接管开关，再点「启动连接」。以后可直接打开接管开关。主窗口与独立窗口共用接管偏好，各自记住上次浏览的面板。
- **识别是否生效**，看顶部的「当前全局模型」。显示「已配对」时仍可继续使用原服务。只有显示「已接管全局 LLM」时，后续全局模型请求才转给 Codex。接管测试会发送一条简短消息，消耗少量额度，失败时继续使用原配置。
- **恢复原服务**，关掉开关即可。停止连接、完全退出、撤销助手授权或停用插件也会结束本次接管。若你已手动切换配置，插件不会覆盖你的选择。

**主程序 UI · 插件管理和助手授权**　[插件管理卡片](https://raw.githubusercontent.com/kgwdonkey/FduNav-Plugin-Codex/v1.6.1/docs/helper-card.png)中的「随附本机助手 需单独授权」和下图的「授权本机助手」对话框由增强版主程序提供。截图使用本地压缩包，市场安装时来源会不同。

![主程序 UI，宿主展示助手来源、文件名和摘要，默认拒绝](https://raw.githubusercontent.com/kgwdonkey/FduNav-Plugin-Codex/v1.6.1/docs/helper-consent.png)

**插件 UI · 接管和恢复**　右侧的模型来源选项、状态文字、「接管全局 LLM」开关和启停按钮由 Codex 插件绘制。主程序提供模型测试、配置保存和恢复能力。以下两张状态图沿用 v1.6.0 的离线模型演示。

![插件 UI，增强版中接管全局 LLM 后显示的状态](https://raw.githubusercontent.com/kgwdonkey/FduNav-Plugin-Codex/v1.6.1/docs/llm-settings.png)

[插件 UI · 查看关闭接管后仍保持配对的界面](https://raw.githubusercontent.com/kgwdonkey/FduNav-Plugin-Codex/v1.6.1/docs/paired.png)

### 从旧版升级

从 v1.6.0 或更早版本升级时，先停止连接并退出旧助手。v1.6.1 的助手摘要已变化。原版请下载新版助手并重新绑定，增强版需再次核对包内文件并授权。Windows 下由 FduNav 唤醒时直接启动原生 CLI，避免 npm 脚本二次打开终端。

曾在 v1.4.x 设置过 Windows 登录待命的用户，可在解压目录执行 `node login.mjs status` 检查，并用 `node login.mjs disable` 移除旧的登录项。插件沙箱无法代为移除已有的系统快捷方式。关闭主窗口到托盘时 FduNav 仍在运行。

## 手机与平板

使用 [FduNav Mobile](https://github.com/CPJiNan/FduNav-Mobile) 时，可查看模型、关闭 LLM 或恢复已保存的 API 配置。编辑地址和密钥请打开原版设置。移动端不启动助手，也不连接桌面端本地地址。

## 在整窗主题下打开

在默认界面、映景壁纸或新秩序中打开 **设置 → LLM**。支持设置插槽的 FduNav 会在主题内显示 Codex 连接。配色、按钮形状和留白可随主题变化，打开原版 LLM 设置时沿用宿主外观。对接方式见[局部插件外观示例](https://github.com/kgwdonkey/FduNav-Plugin-Codex/tree/v1.6.1/integrations/appearance)。

其他整窗主题没有接入时，可按 **Ctrl+,** 或在系统托盘选「原生设置 → LLM」，也可用「桌面组件 → Codex 连接 → 显示」。使用旧版宿主时可从插件管理卡片打开独立窗口。独立窗口与主窗口共用配置。若窗口无法操作，请先在托盘菜单中解锁该组件。修改自己的 API Key 时，点「前往主窗口配置」。

## 连接与更新

在支持随包助手的增强版中，宿主可沿用进程已有的无凭据回环 HTTPS 代理。宿主未提供代理变量时不自动设置代理。插件不会修改 Windows 代理设置。

新配置优先显示 GPT-6.1 Terra。账号没有列出它时请选择可用模型。全局 LLM 已打开时可先点「测试连接」。正式切换会发送一条要求只回复 OK 的消息，使用少量额度。测试通过后才保存配置。点「打开聊天」即可回到原生聊天页。

**授权范围**　随包助手是具有当前用户本机权限的程序。仅在核对来源并信任该程序时授权。安装、启用、打开页面都不会自动启动它。不同来源或文件内容发生变化时，FduNav 可能要求重新授权。可在宿主原生插件管理中撤销授权。拒绝本次授权不会改动原来的 API 配置。

### 不提供助手唤醒接口的旧版

打开 FduNav 后，使用解压目录中的 `helper.cmd`（Windows）或 `helper.command`（macOS）手动运行助手，保留窗口并点「启动连接」。这种单独运行的方式需要自行退出助手。已有同版本助手待命时，插件会先尝试复用。若从 v1.3.1 升级，还需确认桌面组件权限。

## 关闭与恢复

- **停止连接**（原版为「关闭 Codex」） 会结束本次接管并停止助手管理的连接。只关闭接管开关则保留配对，可以稍后重新接管。
- **关闭 LLM** 只控制 FduNav 的全局模型开关。如还要停止本机连接，请同时点停止连接或退出助手。
- **退出助手** 可完全退出 FduNav，或在原生插件管理中撤销助手授权。自行启动的助手可在 Windows 双击 `stop-helper.cmd`，也可在助手窗口按 Ctrl+C，或在解压目录运行 `node helper.mjs --stop`。用 `start.cmd` 或 `start.command` 独立启动的连接需在它自己的窗口按 Ctrl+C。
- **卸载插件** 前，如果设置过登录待命，请先执行 `node login.mjs disable`。然后切回需要的模型服务或关闭全局 LLM，再退出助手。原版桌面端不会自动撤销已保存的模型设置。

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

连接程序只监听本机 IPv4 回环地址。配对路径保存在用户目录的 `.fdunav-codex/pairing` 和本机插件存储中，启用后还会保存在对应的模型配置中。知道地址的本机程序也能消耗额度，请勿分享完整地址或包含它的截图。工作区路径保存在 `.fdunav-codex/workspace.json`，插件页只显示目录名。

## 开发与验证

维护者可先读[版本交接与界面归属](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.6.1/docs/HANDOFF.md)，其中列出了原版和增强版的握手差异、复测步骤及 PR 截图规则。

本插件采用 [FduNav 插件 API 1](https://github.com/CPJiNan/FduNav-Desktop/blob/185433f191500cb26811b6fd21d3d4eb2dfb812e/src/shared/plugins.ts)，替换 `settings.llm` 视图。使用 [FduNav 命令行](https://github.com/CPJiNan/FduNav-Desktop/blob/185433f191500cb26811b6fd21d3d4eb2dfb812e/docs/cli.md) 配对，通过 [Codex App Server](https://developers.openai.com/codex/app-server/) 连接模型。部分协议字段仍为实验接口。只适配 FduNav 使用的文本和工具请求，每轮最多返回一个工具请求。

开发者请在源码根目录先执行 `npm ci --ignore-scripts` 安装构建工具，再运行 `python build.py` 构建 `package.zip`。已在 Windows 上测试，macOS 的完整流程尚未实机验证。参阅[验证记录](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.6.1/TESTING.md)、[功能覆盖](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.6.1/COVERAGE.md)和[其他插件接入指南](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.6.1/integrations/README.md)。

这是独立开发的第三方插件。原版样式、图标路径和提示词来自 FduNav Desktop，保留 [GNU AGPL v3 许可](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.6.1/native/LICENSE)和[来源说明](https://github.com/kgwdonkey/FduNav-Plugin-Codex/blob/v1.6.1/native/NOTICE.md)。ChatGPT 名称和[服务图标](https://chatgpt.com/cdn/assets/startup-v2/optimized/assets/favicon.6a33781f61.svg)归 OpenAI 所有。
