// 決まった場面を、同じ条件で撮る。先に npm run build しておく。
// 使い方: node scripts/shots.mjs [出力先] [場面名...]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const [dir, ...picked] = process.argv.slice(2)
const out = resolve(dir ?? 'shots/tmp')
const all = ['sample', 'sample_big', 'lantern', 'dark', 'near', 'far', 'big_slam', 'big_pillar', 'big_ray', 'ray_fire', 'apart', 'own_big', 'both_big', 'swings', 'big_short', 'just', 'low',
  'vs_small', 'small_dive', 'own_small', 'vs_huge', 'huge_quake', 'huge_press', 'huge_throw', 'own_huge', 'behind_huge', 'enter', 'swarm', 'swarm_big', 'swarm_behind', 'swarm_off', 'faint', 'faint_shots', 'things', 'things_on',
  'ui_home', 'f_start', 'f_lantern', 'f_light', 'f_wild', 'f_swap', 'f_break', 'f_vine', 'f_pond', 'f_dark', 'f_moon', 'f_lit', 'f_east', 'f_worn', 'f_fight', 'f_fight_dark', 'f_fight_pond',
  'ui_meet', 'ui_meet_pack', 'ui_won', 'ui_lost', 'ui_party', 'ui_party_add', 'ui_make', 'ui_tune', 'ui_tune_mid', 'ui_share', 'ui_practice', 'ui_travel']
const names = picked.length ? picked : all
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const url = (q) => `file://${resolve(process.env.DIST ?? 'dist', 'index.html')}?${q}`
const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
const errors = []
const shoot = async (n) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${n}: ${e}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${n}: ${m.text()}`) })
  await page.goto(url(`scene=${n}`))
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/${n}.png` })
  await page.close()
}
// 一度に開くのは4枚まで。全部を同時に開くと、込んでいるときに時間切れになる
for (let i = 0; i < names.length; i += 4) await Promise.all(names.slice(i, i + 4).map(shoot))
await browser.close()
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1 } else console.log(`${names.length}枚 → ${out}`)
