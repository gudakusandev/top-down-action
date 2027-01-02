// 直す前と後を、同じ場面で撮って左右に並べる。前の分は、直す前に dist/index.html を別の場所へ写しておく。
// 使い方: node scripts/pair.mjs 前のhtml [出力先] [場面名...]
import { createRequire } from 'node:module'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const [before, dir, ...picked] = process.argv.slice(2)
if (!before || !existsSync(before)) { console.error('前のhtmlを渡す: node scripts/pair.mjs 前のhtml [出力先] [場面名...]'); process.exit(1) }
const out = resolve(dir ?? 'shots/pair')
const names = picked.length ? picked : ['near', 'far', 'swarm_big', 'big_slam', 'lantern', 'dark']
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const phone = await browser.newContext({ ...devices['iPhone 15 landscape'] })
const shot = async (html, scene) => {
  const p = await phone.newPage()
  p.on('pageerror', (e) => { console.error(`${scene}: ${e}`); process.exitCode = 1 })
  await p.goto(`file://${resolve(html)}?scene=${scene}`)
  await p.addStyleTag({ content: '* { animation: none !important }' })
  await p.waitForTimeout(400)
  const png = await p.screenshot()
  await p.close()
  return png.toString('base64')
}
const sheet = await browser.newContext({ viewport: { width: 1500, height: 400 }, deviceScaleFactor: 1.5 })
const pair = async (scene) => {
  const [a, b] = await Promise.all([shot(before, scene), shot(`${process.env.DIST ?? 'dist'}/index.html`, scene)])
  const p = await sheet.newPage()
  await p.setContent(`<style>body { margin: 0; padding: 12px; display: flex; gap: 12px; background: #0b0e12; color: #f4eddc; font: 700 17px "Noto Sans CJK JP", sans-serif } figure { margin: 0; flex: 1 } img { width: 100%; display: block; margin-top: 5px; border-radius: 6px }</style>
    <figure>前<img src="data:image/png;base64,${a}"></figure><figure>後<img src="data:image/png;base64,${b}"></figure>`)
  await p.screenshot({ path: `${out}/${scene}.png`, fullPage: true })
  await p.close()
}
for (let i = 0; i < names.length; i += 2) await Promise.all(names.slice(i, i + 2).map(pair))
await browser.close()
console.log(`${names.length}枚 → ${out}`)
