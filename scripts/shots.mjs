// 決まった場面を、同じ条件で撮る。先に npm run build しておく。
// 使い方: node scripts/shots.mjs [出力先] [--look=画風] [場面名...]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const args = process.argv.slice(2)
const look = args.find((a) => a.startsWith('--look='))?.slice(7)
const [dir, ...picked] = args.filter((a) => !a.startsWith('--'))
const out = resolve(dir ?? 'shots/tmp')
const all = ['sample', 'sample_big', 'lantern', 'dark', 'near', 'far', 'big_slam', 'big_pillar', 'big_ray', 'ray_fire', 'apart', 'own_big', 'both_big', 'swings', 'big_short', 'just', 'low',
  'vs_small', 'small_dive', 'own_small', 'vs_huge', 'huge_quake', 'huge_press', 'huge_throw', 'own_huge', 'behind_huge', 'enter', 'swarm', 'swarm_big', 'swarm_behind', 'swarm_off']
const names = picked.length ? picked : all
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const url = (q) => `file://${resolve('dist/index.html')}?${q}`
const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
const errors = []
const shoot = async (n) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${n}: ${e}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${n}: ${m.text()}`) })
  await page.goto(url(`scene=${n}${look ? `&look=${look}` : ''}`))
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/${n}.png` })
  await page.close()
}
// 一度に開くのは4枚まで。全部を同時に開くと、込んでいるときに時間切れになる
for (let i = 0; i < names.length; i += 4) await Promise.all(names.slice(i, i + 4).map(shoot))
await browser.close()
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1 } else console.log(`${names.length}枚 → ${out}`)
