import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createCodex } from '../bridge/codex.mjs'
export const credentials = {instance:'ea6512f9-6625-4270-8f1c-f2fcc17c470b',apiKey:'a'.repeat(64)}
export function bridgeFetch(url, options = {}) {
  return fetch(url,{...options,headers:{Authorization:'Bearer '+credentials.apiKey,...options.headers}})
}
export function mockCodex(dir, scenario = 'chatgpt', watch = () => {}) {
  return createCodex(dir, cwd => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./mock-cli.mjs', import.meta.url)), scenario],
      { cwd, stdio: ['pipe', 'pipe', 'inherit'] })
    watch(child)
    return child
  })
}
