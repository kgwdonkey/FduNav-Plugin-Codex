// Development only. Run against a trusted local checkout, never from the installed plugin.
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

if (!process.env.FDUNAV_ROOT) throw Error('Set FDUNAV_ROOT to a trusted FduNav Desktop checkout')
const root = resolve(process.env.FDUNAV_ROOT)
const renderer = join(root, 'src/renderer/src')
const shared = pathToFileURL(join(root,'src/shared') + '/').href
const target = new URL('../native/', import.meta.url)
const check = process.argv.includes('--check')
const commit = execFileSync('git', ['-C', root, 'rev-parse','HEAD'], {encoding:'utf8'}).trim()
const icons = await readFile(new URL('icons.ts', shared), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return readFile(join(renderer, 'Icon.tsx'), 'utf8')
})
const glyphs = Object.fromEntries(['reset','chevron','refresh'].map(name => {
  const path = new RegExp('\\b' + name + ": '([^']+)'").exec(icons)?.[1]
  if (!path) throw Error('Missing host icon: ' + name)
  return [name, path]
}))
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL?.startsWith(shared) && spec === './llm-prompts') return {shortCircuit:true,url:shared+'llm-prompts.ts'}
    return next(spec, ctx)
  },
  load(url,ctx,next) {
    if (!url.startsWith(shared) || !url.endsWith('.ts')) return next(url,ctx)
    const source = next(url,{...ctx,format:'module'}).source
    return {shortCircuit:true, format:'module', source:stripTypeScriptTypes(Buffer.from(source).toString())}
  }
})
const llm = await import(shared+'llm.ts')
const prompts = await import(shared+'llm-prompts.ts')
// Keep the renderer data driven. Read display metadata at release time, without
// running any widget/plugin or bundling the host application into the plugin.
const panel = await readFile(join(renderer,'LlmPanel.tsx'), 'utf8')
const single = [...panel.matchAll(/\{key: '([a-zA-Z0-9_]+)', (?:read: [^,\n]+, )?label: '([^']+)'\}/g)].map(([,key,label])=>({key,label}))
const sections = [...panel.matchAll(/<PromptSection id="llm-([^"]+)" label="([^"]+)">([\s\S]*?)<\/PromptSection>/g)]
const groups = sections.map(([,group,label,body])=>{
  const fields = [...body.matchAll(/<label htmlFor="llm-([^"]+)">([^<]+)<\/label>[\s\S]*?<textarea id="llm-\1" value=\{settings\.(\w+)\}([\s\S]*?)\/>/g)]
    .map(([,id,label,key,attributes])=>({
      key,label,id,...(attributes.includes('rows={3}') ? {rows:3} : {}),...(key==='dailyInstructions' ? {optional:true} : {})
    }))
  return {group,label,fields}
})
const toolGroup = groups.find(group=>group.group==='tools')
const toolLimit = Number(/<textarea id=\{.llm-tool-[^>]+?maxLength=\{(\d+)\}/.exec(panel)?.[1])
assert.ok(single.length && toolGroup && toolLimit && groups.some(g=>g.fields.length),'Review LlmPanel structure')
const panels = [single[0], ...groups.filter(g=>g!==toolGroup), ...single.slice(1)]
const defaults = llm.emptyLlmSettings()
for (const item of panels) {
  for (const {key} of item.fields ?? [item]) assert.equal(typeof defaults[key], 'string', key)
}
assert.equal(panels.flatMap(p=>p.fields??[p]).length,
  Object.keys(defaults).filter(key=>/(?:Prompt|Instructions)$/.test(key)).length,'Review new host prompt fields')
const values = {
  commit, glyphs, panels, toolGroup,
  limit: { min: llm.minLlmResponseLimitMiB, max: llm.maxLlmResponseLimitMiB },
  max: { tool: toolLimit, prompt: llm.summaryPromptMaxLength, dailyExtractPrompt: prompts.dailyExtractPromptMaxLength,
    dailyGenerationPrompt: prompts.dailyGenerationPromptMaxLength, dailyInstructions: prompts.dailyInstructionsMaxLength },
  defaults
}
assert.ok(values.limit.min && values.limit.max && values.defaults.chatPrompt && values.defaults.toolDescriptions)
// Git may check the two projects out with different core.autocrlf settings.
const readText = async file => (await readFile(file,'utf8')).replace(/\r\n/g, '\n')
for (const file of ['tokens.css','base.css','app.css','llm.css','LICENSE']) {
  const from = file === 'LICENSE' ? join(root,file) : join(renderer, 'styles', file)
  const to = new URL(file, target)
  if (check) assert.equal(await readText(from), await readText(to), file)
  else await writeFile(to, await readText(from))
}
const data = JSON.stringify(values,null,2)+'\n'
const output = new URL('host.json', target)
if (check) {
  const recorded = JSON.parse(await readText(output))
  // The exact extraction commit remains part of the recorded provenance.
  assert.deepEqual({ ...recorded, commit }, values)
  if (recorded.commit !== commit) console.warn('Host revision differs from the recorded source:', recorded.commit)
} else await writeFile(output,data)
console.log(check ? 'Matched' : 'Synced', commit, '· 4 host stylesheets, icons, field labels, limits and prompt defaults')
