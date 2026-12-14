// The desktop host pins one file by hash. No scripts, JSON or node_modules
// should be resolved next to that file when it is launched.
import { build } from 'esbuild'
import { isBuiltin } from 'node:module'
import { fileURLToPath } from 'node:url'
import { writeFile } from 'node:fs/promises'
import manifest from '../plugin.json' with { type: 'json' }

const target = 'fdunav-codex-helper.cjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const result = await build({
  absWorkingDir: root,
  entryPoints: ['helper.mjs'],
  outfile: target,
  platform: 'node', target: 'node22', format: 'cjs',
  bundle: true, treeShaking: true, metafile: true, write: false,
  // installPage uses import.meta.url, but is not reachable from the helper.
  logOverride: { 'empty-import-meta': 'silent' },
  banner: { js: '// FduNav Codex helper v' + manifest.version + ' · bundled from helper.mjs' }
})
const output = result.metafile.outputs[target]
if (result.outputFiles.length !== 1 || !output ||
    output.imports.some(item => !item.external || !isBuiltin(item.path)) ||
    result.outputFiles[0].text.includes('import_meta.url')) {
  throw Error('本机助手必须独立运行，且只能引用 Node.js 内置模块。')
}
await writeFile(new URL('../' + target, import.meta.url), result.outputFiles[0].contents)
console.log(target, output.bytes, 'bytes')
