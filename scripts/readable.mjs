// 画面の記号が、まわりの地面から見分けられるかを画素で測る。先に npm run build しておく。
// 使い方: node scripts/readable.mjs [場面名...]
// 差は OKLab の色の距離×100(大きいほど見分けやすい)。「下」は、見分けにくい方から1割の所の値
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
const { chromium, devices } = createRequire(import.meta.url)('playwright')
const picked = process.argv.slice(2)
const names = picked.length ? picked : ['sample', 'sample_big', 'near', 'far', 'swarm_big', 'big_ray', 'lantern', 'dark']
const browser = await chromium.launch()
const ctx = await browser.newContext({ ...devices['iPhone 15 landscape'] })
const measure = async (name) => {
  const page = await ctx.newPage()
  await page.goto(`file://${resolve(process.env.DIST ?? 'dist', 'index.html')}?dev&scene=${name}`)
  const rows = await page.evaluate(() => {
    const v = game.view
    const gl = v.renderer.getContext()
    const W = v.width
    const H = v.height
    const shot = () => { v.renderer.render(v.scene, v.camera); const p = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, p); return p }
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
    const lab = (p, i) => {
      const [r, g, b] = [lin(p[i]), lin(p[i + 1]), lin(p[i + 2])]
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
      return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
    }
    const mid = (a, q) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))]
    const marks = (u) => [u.ringBack.mesh, u.ringFull.mesh, u.ring.mesh, u.ringThrough.mesh, u.zone.mesh, u.edgeBack.mesh, u.swing.mesh, u.bigMark.mesh, u.just.mesh, ...u.edges]
    // 範囲の表示は、体ではなく戦場の側が持つ
    const danger = v.danger.marks.flatMap((m) => m.all)
    const parts = [...v.units.flatMap((u) => [u.body.group, ...marks(u)]), ...danger]
    const was = new Map(parts.map((o) => [o, o.visible]))
    const only = (...list) => { for (const o of parts) o.visible = list.includes(o) && was.get(o) }
    // 影は地面の側に数えるので隠す。輪郭線は、体の面だけを測れるように分ける
    const shade = []
    const lines = []
    for (const u of v.units) u.body.group.traverse((o) => {
      if (o === u.body.contact || o.material === u.body.shadow) shade.push(o)
      if (o.material === u.body.outline) lines.push(o)
    })
    if (!shade.length || !lines.length) throw new Error('影か輪郭線が見つからない')
    const outline = (on) => { for (const o of lines) o.visible = on }
    for (const o of shade) { o.userData.was = o.visible; o.visible = false }
    only()
    const bare = shot()
    const info = { calls: v.renderer.info.render.calls, tris: v.renderer.info.render.triangles }
    const rows = []
    const add = (what, list, base = bare) => {
      if (!list.some((o) => was.get(o))) return null
      only(...list)
      const p = shot()
      const d = []
      const L = []
      const B = []
      for (let i = 0; i < p.length; i += 4) {
        if (p[i] === base[i] && p[i + 1] === base[i + 1] && p[i + 2] === base[i + 2]) continue
        const a = lab(p, i)
        const b = lab(base, i)
        d.push(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100)
        L.push(a[0] * 100)
        B.push(b[0] * 100)
      }
      if (!d.length) return null
      rows.push({ what, px: d.length, mid: +mid(d, 0.5).toFixed(1), low: +mid(d, 0.1).toFixed(1), light: +mid(L, 0.5).toFixed(1), back: +mid(B, 0.5).toFixed(1) })
      return p
    }
    const b = game.battle
    v.units.forEach((u, i) => {
      const who = `${b.units[i].team ? '敵' : '味方'}${b.form(b.units[i]).name}`
      outline(false)
      const face = add(`${who} 体`, [u.body.group])
      outline(true)
      if (face) add(`${who} 輪郭`, [u.body.group], face)
      add(`${who} 輪`, [u.ring.mesh])
      const now = ['near', 'mid', 'far'].indexOf(b.units[i].band)
      add(`${who} 線(今)`, [u.edges[now]])
      add(`${who} 線(他)`, u.edges.filter((_, k) => k !== now))
      add(`${who} 大技の印`, [u.bigMark.mesh])
    })
    add('大技 危険', danger)
    const all = []
    for (let i = 0; i < bare.length; i += 4) all.push(lab(bare, i)[0] * 100)
    for (const o of shade) o.visible = o.userData.was
    for (const o of parts) o.visible = was.get(o)
    shot()
    const full = { calls: v.renderer.info.render.calls, tris: v.renderer.info.render.triangles }
    return { rows, ground: { mid: +mid(all, 0.5).toFixed(1), top1: +mid(all, 0.99).toFixed(1), top5: +mid(all, 0.95).toFixed(1) }, garden: info, full }
  })
  await page.close()
  return [name, rows]
}
const out = await Promise.all(names.map(measure))
await browser.close()
const LIMIT = { 体: 22, 輪郭: 22, 輪: 22, '線(今)': 14, '線(他)': 5, 大技の印: 12, 危険: 18 }
for (const [name, r] of out) {
  console.log(`\n■ ${name}  背景の明るさ 中央${r.ground.mid} 上位5%${r.ground.top5} 上位1%${r.ground.top1}  描画 庭${r.garden.calls}回/${r.garden.tris}三角 全体${r.full.calls}回/${r.full.tris}三角`)
  for (const q of r.rows) {
    const kind = q.what.split(' ')[1]
    const weak = q.mid < LIMIT[kind] ? ' ← 弱い' : ''
    console.log(`  ${q.what.padEnd(14, '　')} 差 中央${q.mid} 下${q.low} / 明るさ ${q.light}(背景${q.back}) ${q.px}画素${weak}`)
  }
}
