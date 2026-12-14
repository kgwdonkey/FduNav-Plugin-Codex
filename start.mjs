import { startProvider } from './bridge/providers.mjs'
import { openBridge } from './bridge/launcher.mjs'
import { BridgeError } from './bridge/protocol.mjs'
import { desktop, installPage } from './bridge/desktop.mjs'
import { confirm, canPrompt } from './bridge/bootstrap.mjs'
import { activate } from './fdunav.mjs'
import { provider as profile, manifest } from './profile.mjs'

async function setup(client, { url, models, pair }) {
  console.log('正在检查 FduNav 插件及桌面组件权限…')
  await installPage(client, confirm)
  const old = await client.llm('get')
  const preferred = profile.initial(models,old,url)
  const label = profile.label(preferred)
  const ready = old.enabled && old.baseUrl === url && !old.hasApiKey && models.includes(old.model)
  if (ready) {
    console.log('已恢复连接，可以直接使用 FduNav。')
  } else if (!old.baseUrl && !old.hasApiKey && preferred && canPrompt) {
    console.log('首次使用 • ' + label + ' • 无需选择工作区')
    if (await confirm('启用 ' + label + ' 作为全局模型？\n聊天、通知、日报和已授权插件的请求会经 ' + profile.name + ' 发送至 ' + profile.recipient + '。连接测试将使用少量额度。')) {
      try {
        await activate(client, old, url, preferred, false, msg => console.log(msg))
        console.log('已连接 ' + label + '，可以开始聊天。')
      } catch (error) {
        console.error(error.message)
        console.log('未替换原配置，请在「设置 → LLM」中重试。')
      }
    }
  } else {
    console.log('已自动配对。请打开「设置 → LLM」或「托盘 → 桌面组件 → Codex 连接」完成切换。')
  }
  await pair(client)
  await client.open()
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('请安装 Node.js 22 或 24。')
  console.log('FduNav  ·  ' + manifest.name + '\n正在检查' + profile.authLabel + '和模型…')
  const args = process.argv.slice(2)
  const index = args.indexOf('--workspace')
  const workspace = index < 0 ? undefined : args[index + 1]
  if (index >= 0 && !workspace) throw Error('请在 --workspace 后提供文件夹绝对路径。')
  const bridge = await openBridge(startProvider, { workspace })
  process.once('SIGINT', bridge.stop)
  process.once('SIGTERM', bridge.stop)
  let paired = false
  try {
    const target = !args.includes('--manual') && desktop()
    if (target) {
      await setup(target, bridge)
      paired = true
    }
  } catch (error) {
    console.error('自动接入未完成。' + (error.code ? '请检查 FduNav 安装。' : error.message))
  }
  if (!paired) {
    console.log('手动模式 • 在 FduNav 安装并启用插件，在「设置 → LLM → 接口地址」中粘贴本机地址。')
    console.log(bridge.url)
    console.log('请勿分享此地址。')
  }
  console.log('工作区 • ' + (bridge.folders.info().name || '自动（临时目录）'))
  console.log('使用中可最小化本窗口，按 Ctrl+C 停止。')
  await bridge.closed
}

main().catch(error => {
  if (error.code === 'EADDRINUSE') console.error('已启动或端口被占用。请打开 FduNav，或设置 FDUNAV_CODEX_PORT 后重试。')
  else if (error.name === 'TimeoutError') console.error('Codex 启动超时，请检查网络和登录状态。')
  else if (error instanceof BridgeError || !error.code) console.error(error.message)
  else console.error('启动失败，请检查本机目录和 Codex CLI。', error.code)
  process.exitCode = 1
})
