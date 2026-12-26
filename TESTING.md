# Codex 2.1.1 离线验证

在插件根目录使用 Node.js 24 与 Python 3。`FDUNAV_ROOT` 指向已经运行 `npm ci`、`npx install-electron` 和 `npm run build` 的干净 API 2 主程序源码。页面测试使用 Python Playwright 与本地浏览器。可设置 `CHROMIUM` 为 Edge 或 Chromium 的可执行文件路径。无痕 CLI 测试还要求存在本机 Codex。

```powershell
$env:FDUNAV_ROOT = (Resolve-Path ..\FduNav-Desktop).Path
npm ci
npm run build
npm test
npm run test:host
npm run test:desktop
npm run test:ui
node tests/cli-offline.mjs
node tools/sync-native.mjs --check
```

## 验证边界

- 连接引擎通过模拟 app-server 的真实子进程验证登录检查、目录选择、按模型设置思考强度、进程取消、流式输出和工具续答。测试验证回环凭据轮换，拒绝缺失或错误的凭据。
- `tests/profiles.test.mjs` 不设置宿主路径时使用内存模拟，指定后使用真实 AppDatabase 的内存数据库与 LlmSettingsService。逐次中断创建档案、编辑和恢复的持久化写入，重建控制器并检查原密钥、开关和手动修改。
- `tests/host.mjs` 验证 ZIP 经原版 PluginStore 安装，确认无助手，测试真实模型业务模块和跨 API 版本的消费方。CLI 和安全存储在该组测试中为模拟实现。
- `tests/api2-backend.cjs` 使用隔离数据目录、真实 Electron 和本地 ZIP。加载组件、启动模拟 CLI、接管并执行模型调用，验证取消正在进行的接管测试、手动切走后的清理、停止、主程序直接禁用再启用、接管时强制退出后的冷启动恢复，以及插件内安全停用。测试输入和密钥均为合成数据，设置 `FDUNAV_TEST_OUTPUT` 可保存组件截图。
- `tests/ui-api2.py` 使用模拟客户端验证双击、方向键、取消、启动偏好、换行符、模型切换提示、布局、草稿、双窗口和确认弹窗。`tests/ui-session.test.mjs` 覆盖迟到结果、锁定、首次丢回包、连续丢回包与手动刷新。隐藏设置 iframe 后验证禁止点击和暂停读取，恢复时重读状态并保留草稿。双窗口延迟读也不能回滚最新的后台配置版本。额外停用两个布局观察器，验证首屏和反复覆盖后无需聚焦即可恢复可用状态。
- `tests/cli-offline.mjs` 用空白登录环境启动真实 CLI，验证初始化、未登录拒绝和服务回收，不发起模型调用。
- `tests/smoke.mjs` 是单独的在线测试，会实际调用模型。它不在上述命令中。

测试通过不证明真实账号登录、模型额度、线上工具兼容性或所有平台行为。停用和异常退出时的恢复依赖后续激活，未运行中的插件无法通过 SDK 切回档案。
