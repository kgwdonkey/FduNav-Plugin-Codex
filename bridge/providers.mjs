// Trusted, local transports only. Use the same interface for future provider implementations.
import { createCodex } from './codex.mjs'
import { prepareCli, listWithLogin } from './bootstrap.mjs'

async function codex({ home, cwd, workspace }) {
  await prepareCli(home)
  const api = createCodex(cwd, undefined, workspace)
  const models = await listWithLogin(api, cwd)
  return { api, models }
}
const transports = new Map([['codex', codex]])

export async function startProvider(profile, context, registry = transports) {
  const factory = registry.get(profile.transport)
  if (typeof factory !== 'function') throw Error('尚未安装此模型提供方。')
  const { api, models } = await factory({ ...context, profile })
  if (typeof api?.models !== 'function' || typeof api?.chat !== 'function' || !profile.recognize(models)) {
    throw Error('模型提供方与连接协议不匹配。')
  }
  return { api, models }
}
