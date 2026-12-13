// Pinned platform packages from the @openai/codex 0.177.4 npm lock, verified before extraction.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const integrity = {
  "darwin-arm64": "3oTLmYi96o82dAFaxdxj0k1csY1Jw4if54aIrYUB1rE5UWNPv/mLzCQW9R4HjsVkuAOn4PUltYc41IJMDBh/9Q==",
  "darwin-x64": "bOV0V5q7fUYrZngA2WTbhifGigA1OR4ihub5oBkiokG8uBtoeBoZm7cg4icYQPhqpcB/tuR2doKMa9xZKSFpuQ==",
  "linux-arm64": "vjnkpPe0ZsQRgJSin3gjQ7pxkwXwjNKl6JCVna1aATurelz76ezktRGvjhkZY+T8GK/bGsjFiBgVAtOXt1nM1Q==",
  "linux-x64": "DRvCCqRt4krDATyxcEYVHHniCshGkSlDOAyZXp0APe1y9F3ZFlDnNKZSnGVtQVUPhjR/h5t4GeT8jCp/kUnfFw==",
  "win32-arm64": "c4edkyME8PO+dq1lz5W9KsEqjcnGG3YpOS/lHKqgw0G9N9YMiRkAxHGlXVcA8xpVyl1rO3hYeLrN4vDWHNdAhg==",
  "win32-x64": "DYswDG//5F6E1/a5g16ymZV5lx5/zdhiY0tIMGqj2mYOD2/LO3/ymubqjP/HFdMfYv3Lx30mYrz8Fx/YscL+dg=="
}
const appVersion = '0.177.4'
const platform = process.platform + '-' + process.arch
const vendor = { win32: 'pc-windows-msvc', linux: 'unknown-linux-musl', darwin: 'apple-darwin' }
const triple = (process.arch === 'arm64' ? 'aarch64' : 'x86_64') + '-' + vendor[process.platform]
const relative = join('vendor', triple, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex')
const destination = home => join(home, 'codex-' + appVersion + '-' + platform)
export const installedBinary = home => join(destination(home), relative)

export async function downloadCli(home, request = fetch) {
  if (!integrity[platform]) throw Error('当前系统请先安装官方 Codex CLI。')
  const url = 'https://registry.npmjs.org/@openai/codex/-/codex-' + appVersion + '-' + platform + '.tgz'
  const stage = await mkdtemp(join(home, 'download-'))
  try {
    const file = join(stage, 'cli.tgz')
    const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(300000) })
    if (!res.ok || !res.body) throw Error('无法下载 Codex CLI，请检查网络。')
    const digest = createHash('sha512')
    let total = 0
    await pipeline(res.body, async function* (source) {
      for await (const chunk of source) {
        total += chunk.length
        if (total > 320 * 1024 * 1024) throw Error('下载文件超出预期大小。')
        digest.update(chunk)
        yield chunk
      }
    }, createWriteStream(file, { flags: 'wx', mode: 0o600 }))
    if (digest.digest('base64') !== integrity[platform]) throw Error('Codex 安装包校验失败，已取消安装。')
    const tar = process.platform === 'win32'
      ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar'
    const env = { ...process.env }
    delete env.TAR_OPTIONS
    await promisify(execFile)(tar, ['-xzf', file, '-C', stage], { windowsHide: true, timeout: 120000, env })
    const pkg = join(stage, 'package')
    if (!(await stat(join(pkg, relative))).isFile()) throw Error('安装包缺少 Codex。')
    await rename(pkg, destination(home))
    return installedBinary(home)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
