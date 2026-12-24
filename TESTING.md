# 验证范围

## v1.6.1

- Windows 隔离测试对照上游 `185433f` 与[个人 fork 的 `5147b36`](https://github.com/kgwdonkey/FduNav-Desktop/tree/5147b367898065b624d6a6c9e3f446c02fd7d974)。两个界面均能显示 README 开头的提醒和命令。原版请求选择外置文件，增强版展示新版摘要，拒绝授权后未发出启动请求。
- 按 README 在临时目录运行单文件助手，确认待命时没有监听模型端口，随后正常退出。另用模拟 CLI 检查文件摘要、版本应答、启动、配对与停止。旧页启停覆盖至 v1.6.0，唤醒探测仍要求同版本。
- 浏览器回归让旧偏好在用户关闭接管后返回，再切换面板。修复前开关回跳，修复后保持关闭。原生表单 1,063 项对照通过。Electron 用例核对面板偏好的四次写入，同时断言未保存全局模型，并检查原生设置返回、独立窗口锁定和关闭。
- 两种宿主模拟从 v1.6.0 升级，检查文档更新、错误版本拒绝、其他 11 个插件和整窗选择。未覆盖日用安装，未用真实账号调用模型，未在 macOS、Linux 或移动设备真机复测。

## v1.6.0

同一安装包在 Windows x64 上分别核对了[原版 185433f](https://github.com/CPJiNan/FduNav-Desktop/commit/185433f191500cb26811b6fd21d3d4eb2dfb812e) 和[增强版 PR #94](https://github.com/CPJiNan/FduNav-Desktop/pull/94)（提交 `5147b36`）。两个版本都使用 API 1。只升级插件不会获得增强版宿主能力。

- 增强版通过 87 项 Node 测试和 1,063 项原版表单对照。另用原版运行 `tests/host.mjs`，12 项通过，1 项接管接口测试因宿主不具备该能力而跳过。
- 原版显示「绑定外置助手」，点击后请求选择文件，没有「接管全局 LLM」。增强版显示「启动并接管」，包内助手授权框展示的 SHA-256 与实际文件相同。拒绝后不启动。
- 增强版使用独立测试目录、模拟账号和离线模型验证接管、切页返回、关闭恢复、重复接管复用及重启。测试助手只存在于隔离测试包。公开 ZIP 包含正式助手。
- 原版与增强版的市场升级回归都使用旧版与新版安装包模拟市场响应，核对错误版本拒绝、其他 11 个插件和整窗选择。覆盖 v1.5.0 旧界面启停和新版握手时的版本检查。
- 模拟失败、测试中用户修改原配置、原服务已关闭等场景使用内存数据库。核对测试请求不携带原密钥。前端回归检查默认开启、手动关闭、刷新期间重新接管、API、Codex 与关闭三种模式。
- 多配置接口回归须将 `FDUNAV_ROOT` 指向增强版源码。原版不提供此能力，跳过该项。真实账号的一键唤醒和恢复在升版前的同一功能修订上测试过。未用 v1.6.0 在日用环境重新授权，也未在 macOS、Linux、Android 或 iOS 真机复测。

## v1.5.0

在 Windows 上另行覆盖了 npm x64 与 ARM64 安装布局、原生可执行文件回退、超长授权等待与关闭通道后的取消。检查时区分首次人工授权与授权后的助手响应，保留后者的时限。

在 Windows 上以 [桌面上游 185433f](https://github.com/CPJiNan/FduNav-Desktop/commit/185433f191500cb26811b6fd21d3d4eb2dfb812e) 和[随包助手分支](https://github.com/CPJiNan/FduNav-Desktop/pull/94)复测。官方基线保留外置绑定，增强版只在用户点击后授权随包助手。未把插件安装、窗口打开、Windows 登录等同于启动模型。

- 85 项 Node 测试和 1,063 项原版表单对照通过。旧版页面启停、取消、过期配对、隐藏或锁定窗口、原生设置返回和权限校验均在回归范围内。
- 在 Windows 打包版验证 FduNav 内的首次授权。默认焦点在「拒绝」，Esc 和隐藏窗口都会取消请求，页面脚本触发的点击无法完成授权。
- 使用独立用户目录、模拟账号与离线模型测试打包版。拒绝时不启动，允许时只需一次授权且不弹文件选择器。完全退出后重新打开，助手仍须用户点击才启动，同一文件不重复确认。
- 用同一市场清单模拟从 1.4.1 升级至 1.5.0，比较有无随包能力的宿主。校验来源、版本及文件摘要变化，并检查其他 11 个插件和所选整窗主题。复核内置界面、映景壁纸、新秩序与旧主题的原生回退。
- 移动端只支持模型设置与原版配置入口。未进行 macOS、Linux、Android 和 iOS 真机验收。

## v1.4.1

支持随包助手的宿主采用 `nativeHelperPackage` 能力握手。Windows 隔离测试使用带新接口的原生打包程序、模拟登录和离线模型。核验了拒绝时不启动、授权时展示入口与摘要、同意后不弹文件选择器、助手应答和模型目录匹配、重启后沿用授权。旧宿主覆盖了助手正在待命、立即点击与过期待命应答，只有单独选择绑定外置助手才会主动进入文件选择。

在 Windows 使用 [FduNav 371d4ed](https://github.com/CPJiNan/FduNav-Desktop/commit/371d4ed0fa283fd745862c1e8ea9f3b414ad1ff5) 的未修改 Electron 主程序、独立用户目录和模拟服务复测。82 项 Node 测试通过，包括旧页面启停、新版助手握手、权限校验和外观输入校验。浏览器通过 1,063 项原生表单对照。

使用映景壁纸和新秩序主题，从插件市场启动进入设置，验证完整资料、未登录、缺资料、没有扩展、重载、返回原版设置、切回扩展、默认宽度及窄窗口。外观测试不传递账号、文件、API 配置或密钥。未修改第三方主题。未接入的主题可用原生设置或桌面组件。未测试 macOS 或 Linux 桌面版。

## v1.4.0

- Windows 上通过下列 80 项 Node 测试，并完成浏览器交互、原版样式对照和两种 Electron 入口测试。安装包用构建脚本生成，安装后逐项比对 38 个文件。
- 用本机原版 FduNav 测试覆盖升级，原有 8 个其他插件、当前整窗主题、模型设置和密钥保存标记不变。映景壁纸下首次用命令行打开时曾读到窗口已创建但不可见。重新打开及在 FduNav 主窗口运行时复测，均可显示和关闭。核验了当前用户的登录快捷方式及其启动参数，助手待命时不监听模型端口。
- 在临时配置中通过 FduNav 调用本机 Codex 的 GPT-6.1 Terra，发送只要求回复 OK 的测试请求，耗时约 7.5 秒。未使用已保存的 API Key。等待模型缓存过期后，状态先进入核验中，约 9.5 秒后恢复在线。停止测试连接后，端口关闭，助手仍可应答。此结果只代表测试时的账号、网络及设备。
- 在 Windows 独立用户目录用桌面版从 1.3.1 覆盖安装，核对因新增 `widgets` 而需要再次启用，确认无新增侧栏。分别选中莱茵生命 1.0.0、映景壁纸 1.0.3、蔚蓝校园 1.0.0，检查独立窗口默认关闭、可从组件列表打开。用宿主渲染器与模拟数据复核窗口拖动、锁定、切换模式与关闭。
- 在原版桌面程序验证手动助手和单文件助手。用模拟 CLI 复查慢启动、休眠后缓存过期、桌面端退出、登录失效、助手重启、残留进程锁与重复请求。验证旧版页面仍可通过同版本协议启停连接。待命探测不得启动模型或监听端口。
- 在 [宿主改动 #61](https://github.com/CPJiNan/FduNav-Desktop/pull/61) 的独立 Windows 测试包中联调了 1.4.0 预览版与旧 1.3.1。验证原版和上述三种主题中的设置、返回与回退。原生唤醒测试使用模拟的文件选择、授权和模型回复，单独验证了正式助手的待命应答。这些宿主功能以实际版本的握手能力为准。
- 未重启用户电脑，未关闭正在使用的 Codex 桌面端。未在 macOS 或 Linux 桌面环境验证新版，也未逐个测试市场中的所有第三方主题。

## v1.3.1

参考 [FduNav Desktop da0a099](https://github.com/CPJiNan/FduNav-Desktop/commit/da0a099896dc5b92ed1383811c59a75700052b71)。Windows 测试使用本地 3bd511c 的宿主源码、已编译的渲染界面、Electron 45、Node 24.18、Python 3.14 与 Edge。对照过两版的插件 API、LLM 设置和嵌入逻辑。未修改宿主。

- **路由与权限**。通过 PluginStore 安装 ZIP、重新加载，确认仅声明 llm、只注册 settings.llm、没有独立页面。用原宿主测试插件 RPC、密钥保护、设置并发、聊天重试、工具往返、摘要、日报、检索核对、获授权插件的调用和取消。业务数据与生成结果为模拟，详见 [COVERAGE.md](COVERAGE.md)。
- **三种模式**。用单独的 Windows FduNav 用户目录和模拟密钥检查 API 模式下启停 Codex、确认关闭 LLM、在关闭状态启动和停止助手连接、恢复已保存 API。通过只读设置和临时端口确认当前模型、开关、密钥保存状态和监听服务符合预期。切换选项本身只改变预览。切换服务前仍需额外操作。
- **助手与启动**。测试待命、启动、重复点击、错误响应与重启，拒绝过期、重放、错误版本、停用与安全模式。测试目录含中文、空格和括号。手动模式测试从 ZIP 解压并验证配对地址复用，Windows 未核对 POSIX 权限位。
- **健康检查**。Windows 上实测官方商店版的窗口和内置 CLI。在模拟窗口、模拟模型与回环服务器中检查桌面退出、CLI 独立运行、断开、恢复、超时、旧回执、权限异常、模型撤销、缓存过期和端口冲突。没有终止真实用户的 Codex 应用。
- **界面**。沙箱浏览器测试以模拟数据检查按钮、表单与工作区、编辑保护、状态失效与恢复。常规表单对照原 LlmPanel 的控件布局与样式，纵向位置以常规标题为基准，排除新增控制区高度。Electron 测试使用宿主已编译的渲染界面和真实插件协议，用模拟数据验证三个选项、API 配置关闭再恢复、原生网页搜索、用量、记忆、断线提示及重新进入插件。该测试不访问用户的校园账号或原配置。
- **Windows 实机集成**。1.3.0 阶段验证了本机实际模型调用，1.3.1 另行验证了可选模式和按会话停止。单独的临时 FduNav 用户目录中，通过桌面版 CLI 完成 1.2.0 升级、重新授权、运行助手、启动与重复请求、确认旧设置未变化、计算机本地配对、测试并保存到临时配置、停止和重新配对。仅将 System32 放入助手的 PATH 后，使用已打开的 Microsoft Store 版 Codex 的内置 CLI 0.177.4，成功列出 9 个模型。要求仅回复 OK 的真实测试请求耗时约 6.8 秒。该结果不能代表所有账号的模型权限、额度或稳定性。
- **未实测**。macOS、Linux 的新版桌面流程，真实校园数据、发信和写入操作，以及真实账号下连续多轮聊天与工具流程。旧版交接包中的 Linux 验证记录仅适用于旧版。

## 离线复测

在插件源码目录运行。设置 `FDUNAV_ROOT` 指向可运行的宿主源码目录。Node 测试使用 Node.js 24。下例适用于 Windows PowerShell。

```powershell
$env:FDUNAV_ROOT = 'D:\work\FduNav-Desktop'
npm ci --ignore-scripts
python build.py
node tools/sync-native.mjs --check
node --test --test-isolation=none --test-timeout=60000 --test-reporter=spec tests/bridge.test.mjs tests/host.mjs tests/setup.test.mjs tests/adapters.test.mjs tests/health.test.mjs tests/helper.test.mjs tests/connector.test.mjs
python tests/startup.py
python tests/ui.py
& "$env:FDUNAV_ROOT\node_modules\electron\dist\electron.exe" tests/electron-view.cjs
& "$env:FDUNAV_ROOT\node_modules\electron\dist\electron.exe" tests/electron-view.cjs --widget
```

`tests/electron-view.cjs` 要求宿主已生成 out/renderer。它在独立临时目录中运行，可以把 `FDUNAV_TEST_OUTPUT` 设为现有目录保存日志和模拟截图。UI 测试需 Python Playwright 和 Chromium，可通过 `FDUNAV_CHROMIUM` 指定浏览器可执行文件路径。macOS 或 Linux 可另运行 `python3 tests/desktop.py` 核验传统双击启动脚本的伪终端流程。

要复现原版对照，先在独立测试目录准备依赖，再设置 FDUNAV_UI_DEPS 运行 UI 测试。以下安装命令需要访问 npm。运行对照本身无需联网。未指定 FDUNAV_UI_DEPS 时只运行插件交互与溢出检查。

```sh
export FDUNAV_UI_DEPS=/path/to/test-deps
npm install --prefix "$FDUNAV_UI_DEPS" --ignore-scripts --no-audit --no-fund react@19.3.1 react-dom@19.3.1 esbuild@0.25.12
python3 tests/ui.py
```

可选的安装包复测使用 `node tests/cli-package.mjs /path/to/codex-0.177.4-linux-x64.tgz`，文件应为当前平台对应的 npm 官方压缩包。脚本不会执行下载文件。

## 实机复核

在已获授权、有额度的个人环境中，`node tests/smoke.mjs` 会调用本机 Codex，发送一条只需回复 OK 的消息。会消耗少量额度。正式发布前还应在 Windows 与 macOS 分别核对双击、初次授权、登录、文件夹选择、在原生聊天发送及重试、摘要与日报。使用无敏感信息的示例，检查停用与卸载后的全局 LLM 设置。
