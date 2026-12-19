import { randomBytes, randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rmdir, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { isDeepStrictEqual } from 'node:util'
import { createBridge } from './http.mjs'
import { BridgeError } from './protocol.mjs'
import { workspaces } from './workspace.mjs'
import { publishPair } from './desktop.mjs'
import { bridgeKey, provider as profile } from '../profile.mjs'

const home = join(homedir(), '.fdunav-codex')

async function localPairing() {
  const file = join(home, 'pairing')
  try {
    await writeFile(file, randomBytes(16).toString('hex'), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const id = (await readFile(file, 'utf8')).trim()
  if (!/^[0-9a-f]{32}$/.test(id)) throw new BridgeError(500, '本机配对文件损坏，请移走 ~/.fdunav-codex/pairing 后重试。')
  return id
}

export async function openBridge(start, { workspace, signal, managedByHelper = false } = {}) {
  const port = Number(process.env.FDUNAV_CODEX_PORT ?? profile.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('端口应在 1024 至 65535 之间。')
  await mkdir(home, { recursive: true, mode: 0o700 })
  const cwd = await mkdtemp(join(tmpdir(), 'fdunav-codex-'))
  const folderScope = new AbortController()
  let server, client
  const cleanup = () => rmdir(cwd).catch(() => {})
  function stop() {
    client = null
    folderScope.abort()
    if (!server?.listening) return
    server.close()
    server.closeAllConnections()
  }
  try {
    const folders = await workspaces(home, cwd)
    if (workspace) await folders.choose(workspace === 'auto' ? null : workspace)
    signal?.throwIfAborted()
    const { api, models: initialModels } = await start(profile, { home, cwd, workspace: folders.current, signal })
    let models = initialModels
    signal?.throwIfAborted()
    const pairing = await localPairing()
    const url = 'http://127.0.0.1:' + port + '/' + pairing + '/v1'
    const session = randomUUID()
    let lastPair, publishing = Promise.resolve()
    function publish(target) {
      const task = publishing.then(async () => {
        if (server.listening) lastPair = await publishPair(target, url, models, folders.info(), session, managedByHelper)
      })
      publishing = task.catch(() => {})
      return task
    }
    const folderClient = {
      async read(key) {
        const value = await client?.read(key)
        if (client) return value
      },
      write: (key, value) => client?.write(key, value)
    }
    const provider = {
      chat: api.chat.bind(api),
      desktopBound: api.desktopBound,
      models: api.models.bind(api),
      syncWorkspace() {
        const bound = client
        if (bound && profile.capabilities?.workspace) {
          void folders.sync(folderClient, session, folderScope.signal).then(changed => {
            if (changed && client === bound) return publish(bound)
          }).catch(() => console.error('无法同步工作区，请刷新插件页。'))
        }
      }
    }
    server = createBridge(provider, pairing, msg => console.error(msg), { session, models })
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    signal?.throwIfAborted()
    signal?.addEventListener('abort', stop, { once: true })
    const closed = once(server, 'close').then(() => publishing).then(cleanup)
      .finally(() => signal?.removeEventListener('abort', stop))
    return {
      url, folders, session, closed, stop,
      get models() { return models },
      usable() {
        return server.listening && lstatSync(cwd, { throwIfNoEntry: false })?.isDirectory()
      },
      async refresh(signal) {
        models = await server.refreshModels(signal)
      },
      async ownsPair(target) {
        await publishing
        return managedByHelper && !!lastPair && isDeepStrictEqual(await target.read(bridgeKey), lastPair)
      },
      async pair(target) {
        await publish(target)
        if (server.listening) client = target
      }
    }
  } catch (error) {
    stop()
    await cleanup()
    throw error
  }
}
