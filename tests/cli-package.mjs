// Optional offline extraction check. Supply the official platform-specific 0.177.4 npm tarball.
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import assert from 'node:assert/strict'
import { downloadCli } from '../bridge/download.mjs'
const home = await mkdtemp(join(tmpdir(),'fdunav-offline-'))
try {
  const path = await downloadCli(home, async url => {
    assert.ok(url.endsWith('0.177.4-' + process.platform + '-' + process.arch + '.tgz'))
    return new Response(Readable.toWeb(createReadStream(process.argv[2])))
  })
  assert.equal(basename(path), process.platform === 'win32' ? 'codex.exe' : 'codex')
  assert.ok((await stat(path)).size > 1000000)
  console.log('Official Codex 0.177.4 platform archive passed SHA-512 and extraction. No login or network.')
} finally {
  await rm(home, {recursive:true, force:true})
}
