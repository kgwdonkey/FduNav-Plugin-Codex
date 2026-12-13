import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createCodex } from '../bridge/codex.mjs'
export const pairing = '0'.repeat(32)
export function mockCodex(dir, scenario = 'chatgpt', watch = () => {}) {
  return createCodex(dir, cwd => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./mock-cli.mjs', import.meta.url)), scenario],
      { cwd, stdio: ['pipe', 'pipe', 'inherit'] })
    watch(child)
    return child
  })
}
