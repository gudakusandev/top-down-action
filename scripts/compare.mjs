// 同じ場面を全部の画風で撮り、縦に並べた1枚にする。先に npm run build しておく。
// 使い方: node scripts/compare.mjs [出力先] [場面名...]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const [dir, ...picked] = process.argv.slice(2)
const out = resolve(dir ?? 'shots/compare')
const names = picked.length ? picked : ['sample', 'sample_big', 'near', 'far', 'swarm_big', 'lantern', 'dark']
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const phone = await browser.newContext({ ...devices['iPhone 15 landscape'] })
const first = await phone.newPage()
const page = `file://${resolve('dist/index.html')}`
await first.goto(`${page}?dev`)
const looks = await first.evaluate(() => [...document.querySelectorAll('[data-set=look]')].map((b) => [b.dataset.value, b.textContent]))
await first.close()
const shot = async (scene, look) => {
  const p = await phone.newPage()
  await p.goto(`${page}?scene=${scene}&look=${look}`)
  await p.addStyleTag({ content: '#look { display: none } * { animation: none !important }' })
  await p.waitForTimeout(500)
  const png = await p.screenshot()
  await p.close()
  return png.toString('base64')
}
const sheet = await browser.newContext({ viewport: { width: 760, height: 600 }, deviceScaleFactor: 2 })
for (const scene of names) {
  const shots = await Promise.all(looks.map(([id]) => shot(scene, id)))
  const p = await sheet.newPage()
  await p.setContent(`<style>body { margin: 0; padding: 14px 14px 4px; background: #0b0e12; color: #f4eddc; font: 700 17px "Noto Sans CJK JP", sans-serif } figure { margin: 0 0 12px } img { width: 100%; display: block; margin-top: 5px; border-radius: 6px }</style>
    ${looks.map(([, name], i) => `<figure>${'ABC'[i]} ${name}<img src="data:image/png;base64,${shots[i]}"></figure>`).join('')}`)
  await p.screenshot({ path: `${out}/${scene}.png`, fullPage: true })
  await p.close()
}
await browser.close()
console.log(`${names.length}枚 → ${out}`)
