import { describe, expect, it } from 'vitest'
import { Battle } from '../src/sim/battle.ts'
import { checkData, fullPower, loadData } from '../src/sim/data.ts'
import { duel, swarmBattle } from '../src/sim/teams.ts'
import { BANDS, type Form } from '../src/sim/types.ts'
import { benchData, press } from './bench.ts'

// 本物の16の型の値が、設計書と、しくみの前提を守っているか
const d = loadData()
const FORMS = Object.entries(d.forms)
const mean = (list: number[]): number => list.reduce((s, v) => s + v, 0) / list.length

describe('データ', () => {
  it('書き間違いがない', () => {
    expect(checkData(d)).toEqual([])
    expect(checkData(benchData())).toEqual([])
  })
  it('メインとサブの組み合わせが、1つずつある。固有の大技は、得意な距離で出る', () => {
    const kinds = Object.keys(d.species)
    expect(new Set(FORMS.map(([, f]) => `${f.main} ${f.sub}`)).size).toBe(kinds.length ** 2)
    const own = FORMS.map(([, f]) => BANDS.filter((b) => f.moves[b].big && d.moves[f.moves[b].big!].unique))
    own.forEach((bands, i) => expect(bands, FORMS[i][1].name).toEqual([FORMS[i][1].best]))
    expect(new Set(FORMS.map(([, f]) => f.moves[f.best].big)).size).toBe(FORMS.length)
  })
  // 設計書3章の「種」の表
  it.each([['stone', 'huge', 45, 60], ['grass', 'medium', 25, 45], ['bug', 'small', 10, 25], ['moon', 'medium', 25, 45]])('メインが %s の型は、大きさが %s で、コストが %i〜%i', (main, size, low, high) => {
    const list = FORMS.map(([, f]) => f).filter((f) => f.main === main)
    expect(list).toHaveLength(4)
    for (const f of list) {
      expect(f.size, f.name).toBe(size)
      expect(f.cost, f.name).toBeGreaterThanOrEqual(low)
      expect(f.cost, f.name).toBeLessThanOrEqual(high)
    }
  })
  it('大きい種ほど、体が大きい', () => {
    const of = (size: string): number[] => FORMS.filter(([, f]) => f.size === size).map(([, f]) => f.radius)
    expect(Math.max(...of('small'))).toBeLessThan(Math.min(...of('medium')))
    expect(Math.max(...of('medium'))).toBeLessThan(Math.min(...of('huge')))
  })
  it('どの群れも、始めから全員が場の中に居て、重ならない', () => {
    for (const [me] of FORMS) {
      for (const p of d.rules.swarm.packs) {
        const b = swarmBattle(d, [me], p.team)
        for (const u of b.units) {
          expect(Math.hypot(u.x, u.z) + b.form(u).radius).toBeLessThanOrEqual(d.rules.arenaRadius + 0.01)
          for (const o of b.units) if (o.id > u.id) expect(Math.hypot(u.x - o.x, u.z - o.z), `${me} ${p.name}`).toBeGreaterThan(b.form(u).radius + b.form(o).radius)
        }
      }
    }
  })
})

describe('技の値', () => {
  const BIGS = FORMS.flatMap(([, f]) => BANDS.filter((b) => f.moves[b].big).map((b) => ({ name: `${f.name}の${d.moves[f.moves[b].big!].name}`, f, band: b, m: d.moves[f.moves[b].big!] })))
  /** 同じくらいのコストの型の、体力の平均 */
  const peers = (f: Form): number => mean(FORMS.filter(([, o]) => Math.abs(o.cost - f.cost) <= 5).map(([, o]) => o.stats.hp))
  it.each(BIGS)('$name は、全部当たれば、同じコスト帯の体力の約半分を奪う', ({ f, m }) => {
    const share = (fullPower(d, m) * f.stats.power) / peers(f)
    expect(share).toBeGreaterThan(0.33)
    expect(share).toBeLessThan(0.55)
  })
  it.each(BIGS)('$name は、同じ距離の通常技より、ずっと早くから見えている', ({ f, band, m }) => {
    // 後から当たる技は、放してから当たるまでの間も、危険色が見えている
    expect(m.windup + (m.delay ?? 0)).toBeGreaterThan(d.moves[f.moves[band].normal].windup * 1.8)
  })
  it('どの大技も、ひるみが解けてすぐ押せば、次にひるむ前に範囲が固まる', () => {
    for (const data of [d, benchData()]) for (const m of Object.values(data.moves)) if (m.kind === 'big') expect(m.windup - m.aimLock, m.name).toBeLessThan(data.rules.stagger.guardTicks)
  })
  it.each(FORMS.flatMap(([id, f]) => BANDS.map((band) => ({ id, band, name: f.name, move: f.moves[band].normal }))))('$name の $band の通常技は、その距離帯を保てるいちばん遠い所まで届く', ({ id, band, move }) => {
    for (const foe of ['hanekake', 'iwakura']) {
      // 前の距離帯を保ったまま離れられる、ぎりぎりの所
      const b: Battle = duel(d, id, foe, d.forms[id].bands[band] + d.rules.bandMargin - 0.5)
      b.units[0].band = band
      b.step([press({ normal: true })])
      for (let t = 0; t < 120; t++) b.step([])
      expect(b.hits.some((h) => h.from === 0 && h.moveId === move), foe).toBe(true)
    }
  })
})
