// Test only. Bundle the upstream General form without loading or modifying the Electron app.
// Unrelated settings panels are outside the comparison and cannot access any real service.
import {createRequire} from 'node:module'
import {resolve,join} from 'node:path'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const root = process.env.FDUNAV_ROOT
assert.ok(root && process.env.FDUNAV_UI_DEPS, 'Set FDUNAV_ROOT and FDUNAV_UI_DEPS')
const deps=resolve(process.env.FDUNAV_UI_DEPS)
const require=createRequire(join(deps,'package.json'))
const esbuild=require('esbuild')
const renderer=resolve(root,'src/renderer/src')
const result=await esbuild.build({
  stdin:{resolveDir:renderer,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'
    import {LlmPanel} from './LlmPanel'
    import {emptyLlmSettings} from '../../shared/llm'
    const settings={...emptyLlmSettings(),enabled:true,baseUrl:'https://example.invalid/v1',model:'gpt-6.1-terra'}
    window.llm={get:async()=>({ok:true,data:settings}),models:async()=>({ok:true,data:[settings.model]})}
    createRoot(document.getElementById('root')).render(<LlmPanel active={true}/>)
  `},
  platform:'browser',jsx:'automatic',format:'iife',bundle:true,write:false,
  nodePaths:[join(deps,'node_modules')],loader:{'.css':'empty'},
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'general-only',setup(build){
    build.onResolve({filter:/^\.\/(MemoryPanel|UsagePanel|WebSearchPanel)$/},args=>({
      path:args.path.slice(2),namespace:'excluded'
    }))
    build.onLoad({filter:/.*/,namespace:'excluded'},args=>({contents:'export function '+args.path+'(){return null}'}))
  }}]
})
const css=['tokens','base','app','llm'].map(name=>readFileSync(join(renderer,'styles',name+'.css'),'utf8')
  .replace("@import './tokens.css';",'')).join('\n')
process.stdout.write(JSON.stringify({script:result.outputFiles[0].text,css}))
