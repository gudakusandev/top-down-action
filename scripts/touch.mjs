// 指の操作を実際に流して確かめる。先に npm run build しておく。
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const browser = await chromium.launch()
const url = `file://${resolve('dist/index.html')}?dev`
let bad = 0
const check = (name, ok, got) => { console.log(`${ok ? '○' : '×'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`); if (!ok) bad++ }

async function run(device) {
  const ctx = await browser.newContext({ ...devices[device] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check(`${device} エラーなし`, false, String(e)))
  await page.goto(url)
  await page.tap('[data-value=dummy]')
  await page.tap('[data-cmd=start]')
  const cdp = await ctx.newCDPSession(page)
  const vp = page.viewportSize()
  const rotated = vp.height > vp.width
  const W = rotated ? vp.height : vp.width
  const H = rotated ? vp.width : vp.height
  // ゲーム側の座標を、画面の座標へ
  const at = (x, y, id) => (rotated ? { x: vp.width - y, y: x, id } : { x, y, id })
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts })
  const me = () => page.evaluate(() => { const u = game.battle.units[0]; return { x: u.x, z: u.z, act: u.action.type, move: u.action.moveId ?? null, energy: u.energy } })
  // 待ちは、実時間ではなくゲーム内のコマ数で数える。重い機械でも、同じ条件で確かめられる
  const wait = async (ms) => {
    const end = await page.evaluate((n) => game.battle.tick + n, Math.round(ms * 0.06))
    await page.waitForFunction((t) => game.battle.tick >= t, end, { polling: 16 })
  }
  // 押す前から毎コマ見張り、その動作が出たかを返す。描画が遅いと、後から見に行った時には終わっていることがある
  const watch = (type) => page.waitForFunction((t) => game.battle.units[0].action.type === t, type, { polling: 'raf', timeout: 3000 }).then(() => true, () => false)
  const button = (name) => page.evaluate((n) => { const r = document.querySelector(`.btn-${n}`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, name)
  const sx = W * 0.15
  const sy = H * 0.65
  for (const [label, dx, dy] of [['上', 0, -40], ['右', 40, 0], ['下', 0, 40], ['左', -40, 0]]) {
    const a = await me()
    await touch('touchStart', [at(sx, sy, 1)])
    await touch('touchMove', [at(sx + dx, sy + dy, 1)])
    await wait(260)
    const b = await me()
    await touch('touchEnd', [])
    await wait(250) // 惰性が消えてから次を測る
    const mx = b.x - a.x
    const mz = b.z - a.z
    check(`${device} 指を${label}へ → 体も${label}へ`, Math.sign(Math.round(mx / 4)) === Math.sign(dx) && Math.sign(Math.round(mz / 4)) === Math.sign(dy), { mx, mz })
  }
  // 左手で動かしながら、右手で通常技と回避
  const n = await button('normal')
  await touch('touchStart', [at(sx, sy, 1)])
  await touch('touchMove', [at(sx, sy - 40, 1)])
  const moved = watch('move')
  await touch('touchStart', [at(sx, sy - 40, 1), { ...n, id: 2 }])
  check(`${device} 動きながら通常技`, await moved, await me())
  // touchEnd に渡すのは「離す指」。左手は触れたまま
  await touch('touchEnd', [{ ...n, id: 2 }])
  await wait(800)
  const z0 = (await me()).z
  await wait(150)
  check(`${device} 技の後も、左手の移動が続く`, (await me()).z < z0 - 3, [z0, (await me()).z])
  const d = await button('dodge')
  const dodged = watch('dodge')
  await touch('touchStart', [at(sx, sy - 40, 1), { ...d, id: 3 }])
  check(`${device} 動きながら回避`, await dodged, await me())
  await touch('touchEnd', [])
  await wait(500)
  const p0 = await me()
  await wait(150)
  check(`${device} 指を離すと止まる`, Math.hypot(p0.x - (await me()).x, p0.z - (await me()).z) < 0.5)
  await ctx.close()
}

/** 画面のボタンだけで編成を組み、交代と群れまで進める */
async function modes() {
  const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check('編成と群れでエラーなし', false, String(e)))
  await page.goto(url)
  const team = () => page.evaluate(() => [...document.querySelectorAll('[data-drop]')].map((b) => b.textContent.replace(/[0-9]/g, '')))
  await page.tap('[data-value=team]')
  while ((await team()).length) await page.tap('[data-drop="0"]')
  check('編成が空なら始められない', await page.locator('[data-cmd=start]').isDisabled())
  for (const id of ['test_small', 'test_huge']) await page.tap(`[data-add=${id}]`)
  check('足した順に並ぶ', (await team()).join() === '小型,巨大型', await team())
  check('上限いっぱいなら足せない', await page.locator('[data-add=test_small]').isDisabled())
  await page.tap('[data-cmd=start]')
  const r = await page.evaluate(async () => {
    const b = game.battle
    const first = b.units[0]
    for (const c of game.crews) c.think = () => {} // 相手は止めておく。ひるんでいる間に押した技は出ないことがあり、結果が運で変わるため
    first.hp = 0
    first.action = { type: 'down', t: 0 }
    const until = (f) => new Promise((ok, no) => { const end = b.tick + 400; const go = () => (f() ? ok() : b.tick > end ? no(Error('来ない')) : requestAnimationFrame(go)); go() })
    await until(() => b.lead(0).id !== first.id)
    const next = b.lead(0)
    await until(() => next.action.type !== 'enter')
    return { from: first.formId, to: next.formId }
  })
  check('倒れたら、次に決めたヨモリが出る', r.from === 'test_small' && r.to === 'test_huge', r)
  const n = await page.evaluate(() => { const q = document.querySelector('.btn-normal').getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } })
  const act = page.evaluate(() => new Promise((ok) => { const u = game.battle.lead(0); const end = game.battle.tick + 90; const go = () => (u.action.type === 'move' || game.battle.tick > end ? ok(u.action.type) : requestAnimationFrame(go)); go() }))
  await page.touchscreen.tap(n.x, n.y)
  check('交代した後も、同じボタンで技が出る', (await act) === 'move')
  await page.evaluate(() => game.toMenu())
  await page.tap('[data-value=swarm]')
  await page.tap('[data-cmd=start]')
  const s = await page.evaluate(() => ({ foes: game.battle.units.filter((u) => u.team === 1).length, target: game.battle.units[0].targetId }))
  check('群れは、始めから全員が場に居る', s.foes > 1, s)
  const l = await page.evaluate(() => { const q = document.querySelector('.btn-lock').getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } })
  await page.touchscreen.tap(l.x, l.y)
  await page.waitForFunction((t) => game.battle.units[0].targetId !== t, s.target, { timeout: 5000 }).then(() => check('狙い替えボタンで、次の敵へ移る', true), () => check('狙い替えボタンで、次の敵へ移る', false))
  await ctx.close()
}

/** AI同士の対戦を何度も始め直し、エラーや、描画の部品の増え続けがないか見る */
async function soak() {
  const page = await (await browser.newContext({ ...devices['iPhone 15 landscape'] })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(url)
  const r = await page.evaluate(() => {
    const seen = []
    for (let i = 0; i < 12; i++) {
      game.toMenu()
      for (let t = 0; t < 600; t++) { game.tick(); if (t % 6 === 0) game.draw(1, 0.1) }
      seen.push(game.view.geometries)
    }
    return seen
  })
  // 出る型と体数は毎回変わるので、後半の最小が、前半の最大を超えないことで見る
  check('始め直しても、描画の部品が増え続けない', Math.min(...r.slice(6)) <= Math.max(...r.slice(0, 6)), r)
  check('連続対戦でエラーなし', errors.length === 0, errors)
}
await Promise.all([run('iPhone 15 landscape'), run('iPhone 15'), modes(), soak()])
await browser.close()
process.exitCode = bad ? 1 : 0
