import {execFileSync} from 'node:child_process'
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {createEngine} from '../bridge/engine.mjs'
import {executable} from '../bridge/codex.mjs'

const [bin,...args] = executable()
const root = await mkdtemp(join(tmpdir(), 'fdunav-cli-offline-'))
try {
  const temp = join(root,'tmp')
  await mkdir(temp)
  const env = {
    SystemRoot:process.env.SystemRoot, PATH:process.env.PATH, TEMP:temp, TMP:temp, CODEX_HOME:root,
    HOME:root, USERPROFILE:root, APPDATA:root, LOCALAPPDATA:root,
    HTTP_PROXY:'http://127.0.0.1:1', HTTPS_PROXY:'http://127.0.0.1:1', ALL_PROXY:'http://127.0.0.1:1'
  }
  for (const key of Object.keys(process.env)) delete process.env[key]
  Object.assign(process.env,env,{FDUNAV_CODEX_BIN:args[0] ?? bin})
  await writeFile(join(root,'config.toml'),'cli_auth_credentials_store="file"\ncheck_for_update_on_startup=false\n[analytics]\nenabled=false\n')
  const version = execFileSync(bin,[...args,'--version'],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:5000})
  assert.match(version,/^codex-cli \d+\./)
  const service = createEngine({directory:root})
  try {
    await assert.rejects(service.start(AbortSignal.timeout(15000)),/codex login/)
    assert.equal(service.status().running,false)
    console.log('PASS',version.trim(),'app-server initialization, empty login rejection, no active listener')
  } finally {
    await service.stop()
  }
} finally {
  await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:150})
}
