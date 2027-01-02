import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { lineUp } from '../src/sim/field.ts'
import { Ground, type Reach } from '../src/sim/ground.ts'
import { loadRegion } from '../src/sim/region.ts'
import { derive, loadGrowth, wrongSwaps } from '../src/sim/roster.ts'
import { BANDS } from '../src/sim/types.ts'

const d = loadData()
const g = loadGrowth()
const r = loadRegion()
const { arenaRadius } = d.rules
/** 体の大きさ。小型、中型、巨大 */
const SIZES = [...new Set(Object.values(d.forms).map((f) => f.radius))].sort((a, b) => a - b)
const [SMALL, MEDIUM, HUGE] = SIZES
const shut = new Ground(r, [])
const cleared = new Ground(r, r.gates.map((o) => o.id))
const from = (ground: Ground, size: number): Reach => ground.reach(r.start.x, r.start.z, size)
const WALK: Record<number, Reach> = Object.fromEntries(SIZES.map((s) => [s, from(shut, s)]))
/** その場所に、体が触れる所まで行けるか */
const touches = (w: Reach, size: number, at: { x: number; z: number }, near: number): boolean => {
  const p = w.nearest(at.x, at.z)!
  return Math.hypot(p.x - at.x, p.z - at.z) <= size + near
}

describe('地域のデータ', () => {
  it('番号は重ならず、型・種・動きの巧みさ・地形の種類は、みな決めてある物', () => {
    const ids = [...r.lanterns, ...r.lamps, ...r.gates, ...r.crossings, ...r.darks, ...r.pickups, ...r.spots].map((o) => o.id)
    for (const list of [r.pickups, r.spots, r.gates, [...r.lanterns, ...r.lamps]]) expect(new Set(list.map((o) => o.id)).size).toBe(list.length)
    expect(ids.every((id) => /^\w+$/.test(id))).toBe(true)
    for (const p of [...r.land, ...r.gates]) expect(r.kinds[p.kind], p.kind).toBeDefined()
    expect(r.kinds.post).toBeDefined()
    for (const k of Object.values(r.kinds)) expect(d.things[k.like]).toBeDefined()
    for (const p of r.pickups) expect(d.species[p.species]).toBeDefined()
    for (const k of r.darks) expect(r.lamps.some((l) => l.id === k.lamp)).toBe(true)
    for (const o of [...r.gates, ...r.crossings]) expect(d.species[o.need]).toBeDefined()
    for (const s of r.spots) { expect(d.ai[s.level]).toBeDefined(); for (const m of s.team) expect(d.forms[m.form]).toBeDefined() }
  })
  it('変わり者の野生も、プレイヤーと同じ付け替えの決まりの中に居る', () => {
    for (const s of r.spots) for (const m of s.team) if (m.swaps) expect(wrongSwaps(d, g, d.forms[m.form], m.swaps)).toBeNull()
  })
  it('戦場は地域の中に収まり、隣の野生とは離れている', () => {
    for (const s of [...r.spots, ...r.lanterns.map((l) => ({ ...l.yard, id: l.id }))]) {
      expect(s.x, s.id).toBeGreaterThanOrEqual(arenaRadius); expect(s.x, s.id).toBeLessThanOrEqual(r.width - arenaRadius)
      expect(s.z, s.id).toBeGreaterThanOrEqual(arenaRadius); expect(s.z, s.id).toBeLessThanOrEqual(r.height - arenaRadius)
    }
    for (const a of r.spots) for (const b of r.spots) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} ${b.id}`).toBeGreaterThan(260)
  })
  it('野生も灯火も、地形に埋まっていない', () => {
    for (const s of r.spots) lineUp(d, s).forEach((p, i) => expect(shut.room(p.x, p.z), s.id).toBeGreaterThanOrEqual(d.forms[s.team[i].form].radius))
    for (const p of r.pickups) expect(shut.room(p.x, p.z), p.id).toBeGreaterThanOrEqual(SMALL)
  })
})

describe('行き来', () => {
  it('どの体の大きさでも、始めからすべての石灯籠へ歩いて行ける', () => {
    for (const s of SIZES) for (const l of r.lanterns) expect(touches(WALK[s], s, l, r.post + 12), `${s} ${l.id}`).toBe(true)
  })
  it('目立たない場所に居る変わり者のほかは、どの体の大きさでも、始めから会いに行ける', () => {
    for (const s of SIZES) for (const w of r.spots) if (!w.rare) expect(touches(WALK[s], s, w, 40), `${s} ${w.id}`).toBe(true)
  })
  it('寄り道の先へは、必ず2通り以上の行き方がある', () => {
    const wide = from(cleared, MEDIUM)
    const over = r.crossings.map((c) => ({ c, reach: shut.reach(c.b.x, c.b.z, MEDIUM) }))
    let detours = 0
    for (const at of [...r.pickups, ...r.spots]) {
      const near = 'species' in at ? 8 : 40
      const ways = {
        walk: touches(WALK[MEDIUM], MEDIUM, at, near),
        gap: touches(WALK[SMALL], SMALL, at, near),
        smash: touches(wide, MEDIUM, at, near),
        cross: over.some(({ c, reach }) => touches(WALK[MEDIUM], MEDIUM, c.a, 8) && touches(reach, MEDIUM, at, near)),
      }
      // 歩いて行けるなら、小型でも行けるので、それだけで2通りと数えない
      if (touches(WALK[HUGE], HUGE, at, near)) continue
      detours++
      expect(Object.values(ways).filter(Boolean).length, `${at.id} ${JSON.stringify(ways)}`).toBeGreaterThanOrEqual(2)
    }
    expect(detours).toBeGreaterThan(3)
  })
  it('隙間は小型だけが通れ、岩を砕けば誰でも通れる', () => {
    const inside = r.pickups.filter((p) => !touches(WALK[MEDIUM], MEDIUM, p, 8))
    expect(inside.length).toBeGreaterThan(0)
    for (const p of inside) expect(touches(WALK[SMALL], SMALL, p, 8), p.id).toBe(true)
  })
})

describe('集められる物', () => {
  const foes = r.spots.flatMap((s) => s.team.map((m) => derive(d, d.forms[m.form], m.swaps ?? [])))
  it('どの種の灯火も、地形から採れて、野生からも得られる', () => {
    for (const k of Object.keys(d.species)) {
      expect(r.pickups.filter((p) => p.species === k && touches(WALK[MEDIUM], MEDIUM, p, 8)).length, k).toBeGreaterThan(1)
      expect(foes.filter((f) => f.main === k).length, k).toBeGreaterThan(0)
    }
  })
  it('通常技は、どの距離のどの種の物も、この地域の誰かから覚えられる', () => {
    const all = new Set(Object.values(d.forms).flatMap((f) => BANDS.map((b) => `${b}:${f.moves[b].normal}`)).filter((k) => !d.moves[k.split(':')[1]].unique))
    const here = new Set(foes.flatMap((f) => BANDS.map((b) => `${b}:${f.moves[b].normal}`)))
    expect([...all].filter((k) => !here.has(k))).toEqual([])
  })
  it('どの型も持っていない技は、変わり者だけが持つ', () => {
    for (const [id, m] of Object.entries(d.moves)) {
      if (!m.rare) continue
      expect(Object.values(d.forms).some((f) => BANDS.some((b) => f.moves[b].normal === id || f.moves[b].big === id)), id).toBe(false)
      expect(r.spots.filter((s) => s.team.some((t) => t.swaps?.some((w) => w.move === id))).every((s) => s.rare), id).toBe(true)
      expect(r.spots.some((s) => s.team.some((t) => t.swaps?.some((w) => w.move === id))), id).toBe(true)
    }
  })
})
