import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const host = resolve(process.env.FDUNAV_ROOT || resolve(root,'../FduNav-Desktop'))
const sdk = resolve(host,'src/plugin-sdk/index.ts')
if (!/export async function connect\(/.test(await readFile(sdk,'utf8'))) {
  throw Error('请将 FDUNAV_ROOT 指向提供 API 2 的桌面主程序源码。')
}
const common = {bundle:true, format:'esm', charset:'utf8', minifyWhitespace:true, legalComments:'eof'}
await build({...common,entryPoints:['page.mjs'],alias:{'@fdunav/sdk':sdk},outfile:'dist/page.js',
  platform:'browser',target:'chrome140'})
await build({...common,entryPoints:['backend.mjs'],outfile:'dist/backend.mjs',platform:'node',target:'node24'})
