// 指の操作を実際に流して確かめる。先に npm run build しておく。別の所に作った物を見るときは、DIST にその場所を入れる。
// 重い機械では、名前を渡して分けて流せる(play, modes, trial, garden, soak)
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const browser = await chromium.launch()
const url = `file://${resolve(process.env.DIST ?? 'dist', 'index.html')}?dev`
let bad = 0
const check = (name, ok, got) => { console.log(`${ok ? '○' : '×'} ${name}${ok ? '' : ` → ${JSON.stringify(got)}`}`); if (!ok) bad++ }

async function run(device) {
  const ctx = await browser.newContext({ ...devices[device] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check(`${device} エラーなし`, false, String(e)))
  await page.goto(url)
  await page.tap('[data-do=duel]')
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
  await page.tap('[data-do=duel]')
  await page.tap('[data-value=team]')
  while ((await team()).length) await page.tap('[data-drop="0"]')
  check('編成が空なら始められない', await page.locator('[data-cmd=start]').isDisabled())
  for (const id of ['itomaki', 'mochizuki']) await page.tap(`[data-add=${id}]`)
  check('足した順に並ぶ', (await team()).join() === 'イトマキ,モチヅキ', await team())
  check('上限いっぱいなら足せない', await page.locator('[data-add=hanekake]').isDisabled())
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
  check('倒れたら、次に決めたヨモリが出る', r.from === 'itomaki' && r.to === 'mochizuki', r)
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

/** 見分けの試験。戦っている間は何の型か分からず、終わると明かされる */
async function trial() {
  const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check('試験でエラーなし', false, String(e)))
  await page.goto(url)
  await page.tap('[data-do=duel]')
  await page.tap('[data-do=trial]')
  await page.tap('[data-value=bug]')
  await page.tap('[data-value=dummy]')
  await page.tap('[data-cmd=start]')
  const look = () => page.evaluate(() => ({
    bare: game.view.bare, forms: game.battle.units.map((u) => u.formId), mains: game.battle.units.map((u) => game.data.forms[u.formId].main),
    seen: document.getElementById('hud').innerText, names: game.battle.units.flatMap((u) => { const f = game.data.forms[u.formId]; return [f.name, ...Object.values(f.moves).flatMap((m) => [m.normal, m.big]).filter(Boolean).map((id) => game.data.moves[id].name)] }),
  }))
  const a = await look()
  check('試験では、選んだ種の、違う型が2体出る', a.bare && a.mains.every((m) => m === 'bug') && a.forms[0] !== a.forms[1], a)
  check('試験の間は、型と技の名前が出ない', !a.names.some((n) => a.seen.includes(n)), a.seen)
  await page.tap('#pause')
  await page.tap('[data-cmd=restart]')
  check('試験の「はじめから」は、同じ2体', (await look()).forms.join() === a.forms.join())
  await page.evaluate(() => { const u = game.battle.units[1]; u.hp = 0; u.action = { type: 'down', t: 0 } })
  await page.waitForSelector('.was', { timeout: 15000 })
  const told = await page.evaluate((ids) => { const s = document.querySelector('.was').innerText; return ids.every((id) => s.includes(game.data.forms[id].name)) }, a.forms)
  check('終わると、何だったかを明かす', told)
  await page.tap('[data-cmd=menu]')
  await page.tap('[data-do=trial]')
  await page.tap('[data-cmd=start]')
  check('試験をやめると、名前と飾りが戻る', !(await look()).bare)
  await ctx.close()
}

/** 庭を歩き、灯籠を灯し、野生に挑み、手に入れ、続きから始めるまで。歩くのも押すのも、指だけで行う */
async function garden() {
  const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check('庭でエラーなし', false, String(e)))
  await page.goto(url)
  check('初めてなら「つづきから」はない', await page.locator('[data-do=resume]').count() === 0)
  await page.tap('[data-do=fresh]')
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts })
  const state = () => page.evaluate(() => { const f = game.field; const k = f.keeper; return { x: f.me.x, z: f.me.z, phase: f.phase, act: f.act?.type ?? null, lit: f.progress.lit, embers: k.roster.embers, party: k.roster.party, lead: k.roster.lead, names: k.roster.yomori.map((y) => y.name || y.form), known: k.roster.known.length, shown: !document.getElementById('sheet').hidden } })
  const press = async (n) => { const p = await page.evaluate((c) => { const r = document.querySelector(`.btn-${c}`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, n); await page.touchscreen.tap(p.x, p.y) }
  const [sx, sy] = [110, 230]
  /** 左手で、そこまで歩く。近くまで来たら離す */
  const walk = async (x, z, near) => {
    await touch('touchStart', [{ x: sx, y: sy, id: 1 }])
    for (let i = 0; i < 400; i++) {
      const s = await state()
      const d = Math.hypot(x - s.x, z - s.z)
      if (d < near || s.phase !== 'walk') break
      await touch('touchMove', [{ x: sx + ((x - s.x) / d) * 44, y: sy + ((z - s.z) / d) * 44, id: 1 }])
      await page.waitForTimeout(30)
    }
    await touch('touchEnd', [])
  }
  await walk(300, 590, 24)
  check('石灯籠のそばで、灯すことができる', (await state()).act === 'lantern', await state())
  await press('normal')
  await page.waitForFunction(() => game.field.progress.lit.length === 1, null, { timeout: 5000 }).then(() => check('ボタンで灯る', true), () => check('ボタンで灯る', false))
  await press('normal')
  const opened = await page.waitForSelector('#sheet.post', { timeout: 5000 }).then(() => true, () => false)
  check('もう一度押すと、石灯籠の画面が開く', opened)
  await page.tap('[data-value=tune]')
  await page.fill('#sheet input', 'ためし')
  await page.tap('[data-slot="far:normal"]')
  check('付けた名前が残る', (await state()).names[0] === 'ためし', (await state()).names)
  await page.tap('[data-value=practice]')
  await page.tap('[data-value=dummy]')
  await page.tap('[data-do=practice]')
  await page.waitForFunction(() => game.field.phase === 'fight', null, { timeout: 8000 })
  check('練習が始まる', await page.evaluate(() => !document.getElementById('hud').hidden))
  await page.tap('#pause')
  await page.tap('[data-do=quit]')
  check('練習をやめると、歩く所へ戻る', (await state()).phase === 'walk' && await page.evaluate(() => !document.getElementById('walk').hidden))
  const wild = await page.evaluate(() => { const u = game.battle.units.find((o) => o.team === 1 && game.field.spotOf(o.id)?.id === 'wing'); return { x: u.x, z: u.z } })
  await walk(wild.x - 40, wild.z + 10, 30)
  await press('normal')
  check('野生のそばで押すと、戦う前の画面が開く', await page.waitForSelector('#sheet.meet', { timeout: 5000 }).then(() => true, () => false), await state())
  const before = (await state()).embers.bug ?? 0
  await page.tap('[data-do=go]')
  await page.waitForFunction(() => game.field.phase === 'fight', null, { timeout: 8000 })
  await page.evaluate(() => { const u = game.battle.units.find((o) => o.team === 1); u.hp = 0; u.action = { type: 'down', t: 0 } })
  await page.waitForSelector('#sheet.won', { timeout: 15000 })
  const after = await state()
  check('勝つと、灯火が手に入る', after.embers.bug === before + 3, [before, after.embers])
  await page.tap('[data-do=close]')
  const z0 = await state()
  await page.reload()
  await page.tap('[data-do=resume]')
  const back = await state()
  check('開き直しても、続きから始まる', Math.hypot(back.x - z0.x, back.z - z0.z) < 30 && back.embers.bug === after.embers.bug && back.names[0] === 'ためし' && back.lit.length === 1, back)
  await page.evaluate(() => { const k = game.field.keeper; k.roster.embers.bug = 3; k.make('hanekake'); game.field.rebuild() })
  const from = (await state()).lead
  await press('lock')
  await page.waitForFunction((l) => game.field.keeper.roster.lead !== l, from, { timeout: 5000 }).then(() => check('乗り換えボタンで、仲間に乗り換わる', true), () => check('乗り換えボタンで、仲間に乗り換わる', false))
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
  // 庭でも、灯籠を移り、挑んでは離れるのを繰り返す
  const g = await page.evaluate(() => {
    const seen = []
    const f = game.visit({ x: 330, z: 640, lit: game.region.lanterns.map((l) => l.id), gone: [] })
    const idle = { mx: 0, mz: 0, normal: false, big: false, dodge: false, lock: false }
    const run = (n) => { for (let t = 0; t < n; t++) { game.tickField(idle); if (t % 6 === 0) game.draw(1, 0.1) } }
    for (let i = 0; i < 4; i++) {
      for (const l of game.region.lanterns) { f.travel(l.id); run(60) }
      for (const s of game.region.spots) { f.challenge(s.id); run(120); f.quit(); run(12) }
      seen.push(game.view.geometries)
    }
    return seen
  })
  check('庭を巡っても、描画の部品が増え続けない', Math.max(...g.slice(2)) <= Math.max(...g.slice(0, 2)) * 1.02, g)
  check('庭でもエラーなし', errors.length === 0, errors)
}
const parts = { play: () => Promise.all([run('iPhone 15 landscape'), run('iPhone 15')]), modes, trial, garden, soak }
const only = process.argv.slice(2)
await Promise.all(Object.keys(parts).filter((n) => !only.length || only.includes(n)).map((n) => parts[n]()))
await browser.close()
process.exitCode = bad ? 1 : 0
