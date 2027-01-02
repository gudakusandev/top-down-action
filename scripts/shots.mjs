// 決まった場面を、同じ条件で撮る。先に npm run build しておく。
// 使い方: node scripts/shots.mjs [出力先] [場面名...]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const out = resolve(process.argv[2] ?? 'shots/tmp')
const all = ['near', 'far', 'big_slam', 'big_pillar', 'big_ray', 'ray_fire', 'apart', 'own_big', 'both_big', 'swings', 'big_short', 'just', 'low',
  'vs_small', 'small_dive', 'own_small', 'vs_huge', 'huge_quake', 'huge_press', 'huge_throw', 'own_huge', 'behind_huge', 'enter', 'swarm', 'swarm_big', 'swarm_behind', 'swarm_off']
const names = process.argv.length > 3 ? process.argv.slice(3) : all
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const url = (q) => `file://${resolve('dist/index.html')}?${q}`
const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
const errors = []
await Promise.all(names.map(async (n) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${n}: ${e}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${n}: ${m.text()}`) })
  await page.goto(url(`scene=${n}`))
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/${n}.png` })
}))
await browser.close()
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1 } else console.log(`${names.length}枚 → ${out}`)
