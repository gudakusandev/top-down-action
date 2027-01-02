// 体を大きく見る。型ごとに1枚。いちばん上の段は8方向、その下は技の動き(1段が1つの技)。先に npm run build しておく。
// 使い方: node scripts/bodies.mjs [出力先] [型の名前...] [--energy=0〜1] [--speed=0〜1] [--at=x,z] [--face=向き(度)]
// --at: 立つ場所。灯籠は -250,-76。--face: 技の段の向き。0は右、90は手前
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const args = process.argv.slice(2)
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d
const [dir, ...picked] = args.filter((a) => !a.startsWith('--'))
const out = resolve(dir ?? 'shots/bodies')
const names = picked.length ? picked : ['togegaki', 'hagureboshi', 'otoribi', 'kokemusu']
// 体の大きさごとの、切り取る幅と高さの半分、拡大の倍率
const BOX = { huge: [84, 92, 2], medium: [32, 46, 4], small: [22, 30, 5] }
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
const sheet = async (name) => {
  const p = await ctx.newPage()
  p.on('pageerror', (e) => { console.error(`${name}: ${e}`); process.exitCode = 1 })
  await p.goto(`file://${resolve(process.env.DIST ?? 'dist', 'index.html')}?dev&scene=act_${name}`)
  await p.waitForTimeout(200)
  const url = await p.evaluate(([BOX, energy, speed, at, face]) => {
    const v = game.view
    const b = game.battle
    const u = b.units[1]
    const form = b.form(u)
    const [hw, hh, S] = BOX[form.size]
    const moves = ['near', 'mid', 'far'].flatMap((k) => [form.moves[k].normal, form.moves[k].big]).filter((m, i, all) => m && all.indexOf(m) === i)
    game.draw = () => {}
    for (const o of b.units) { Object.assign(o, { freeze: 0, action: { type: 'idle' }, vx: 0, vz: 0 }); if (o !== u) Object.assign(o, { x: u.x + 400, px: u.x + 400 }) }
    if (at) [u.x, u.z] = [u.px, u.pz] = at
    u.energy = energy * 100
    // カメラは、見る体だけを追う
    v.focus = () => ({ x: u.x, z: u.z })
    // 描くのは撮るときだけにして、途中のこまは動きの計算だけ進める
    const real = v.renderer.render.bind(v.renderer)
    v.renderer.render = () => {}
    const N = 8
    const c = Object.assign(document.createElement('canvas'), { width: N * hw * 2 * S, height: (1 + moves.length) * hh * 2 * S }).getContext('2d')
    c.imageSmoothingEnabled = false
    const snap = (col, row) => {
      real(v.scene, v.camera)
      const cam = v.camera.position
      const x = v.width / 2 + u.x - cam.x
      const y = v.height / 2 + u.z * v.sin - (cam.z - 700 * v.cos) * v.sin
      c.drawImage(v.canvas, Math.round(x - hw), Math.round(y - hh * 1.3), hw * 2, hh * 2, col * hw * 2 * S, row * hh * 2 * S, hw * 2 * S, hh * 2 * S)
    }
    const turn = (a) => { u.facing = u.pfacing = a }
    for (let k = 0; k < N; k++) {
      turn((k * Math.PI) / 4)
      u.vx = Math.cos(u.facing) * speed * form.stats.speed
      u.vz = Math.sin(u.facing) * speed * form.stats.speed
      for (let t = 0; t < 40; t++) v.render(b, 1, 1 / 60)
      snap(k, 0)
    }
    u.vx = u.vz = 0
    turn(face)
    moves.forEach((id, row) => {
      const m = b.move(id)
      const live = b.liveTicks(m)
      const end = m.windup + live + m.recovery
      // 溜めの4つ、当たる間の1つ、戻りの3つ
      const marks = [0.25, 0.5, 0.8, 1].map((q) => Math.floor(m.windup * q)).concat([m.windup + Math.ceil(live / 2)], [0.25, 0.55, 0.9].map((q) => Math.floor(m.windup + live + m.recovery * q)))
      u.action = { type: 'move', moveId: id, t: 0, mult: 1, aimed: false, aimX: u.x + Math.cos(face) * 80, aimZ: u.z + Math.sin(face) * 80, dashLeft: 0, dashPerTick: 0, hit: [], serial: 0, x0: u.x, z0: u.z, span: 0, part: 0, quick: false, chain: false, focus: -1 }
      for (let t = 0; t <= end; t++) {
        u.action.t = t
        u.action.aimed = t >= m.windup - m.aimLock
        v.render(b, 1, 1 / 60)
        marks.forEach((at, col) => { if (at === t) snap(col, row + 1) })
      }
      u.action = { type: 'idle' }
      for (let t = 0; t < 40; t++) v.render(b, 1, 1 / 60)
    })
    return c.canvas.toDataURL()
  }, [BOX, +opt('energy', 0.9), +opt('speed', 0), opt('at', '') ? opt('at', '').split(',').map(Number) : null, (+opt('face', 20) * Math.PI) / 180])
  writeFileSync(`${out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'))
  await p.close()
}
await Promise.all(names.map(sheet))
await browser.close()
console.log(`${names.length}枚 → ${out}`)
