import { describe, expect, it } from 'vitest'
import { Ai } from '../src/sim/ai.ts'
import { Battle, type Entry, LAND, type Site } from '../src/sim/battle.ts'
import { Ground } from '../src/sim/ground.ts'
import { type Region, loadRegion } from '../src/sim/region.ts'
import type { Input } from '../src/sim/types.ts'
import { benchData, place, press } from './bench.ts'

/** 何もない地域に、試験に使う地形だけを置く */
function land(...list: Region['land']): Region {
  const r = loadRegion()
  return Object.assign(r, { width: 1200, height: 900, land: list, gates: [], lanterns: [], lamps: [] })
}
const walkAt = (region: Region, formId: string, x: number, z: number, more: Entry[] = []): Battle =>
  new Battle(benchData(), [{ team: 0, formId, x, z }, ...more], [], { x, z, land: new Ground(region, []).things, walk: { x0: 0, z0: 0, x1: region.width, z1: region.height } })
const run = (b: Battle, n: number, input: Partial<Input>): void => { for (let i = 0; i < n; i++) b.step([press(input)]) }

describe('戦う場所', () => {
  it('戦場の中心がどこにあっても、同じ戦いになる', () => {
    const d = benchData()
    const fight = (at: { x: number; z: number }): number[] => {
      const b = new Battle(d, [{ team: 0, formId: 'test_near', x: at.x - 100, z: at.z }, { team: 1, formId: 'test_far', x: at.x + 100, z: at.z }], [], at)
      const ai = [new Ai(d.ai.standard, 5), new Ai(d.ai.standard, 6)]
      for (let t = 0; t < 900 && !b.over; t++) b.step(b.units.map((u, i) => ai[i].think(b, u)))
      return b.units.flatMap((u) => [u.hp, Math.round((u.x - at.x) * 10) / 10, Math.round((u.z - at.z) * 10) / 10])
    }
    // 2のべき乗だけずらす。小数の丸めで枝分かれしないように
    expect(fight({ x: 1024, z: 512 })).toEqual(fight({ x: 0, z: 0 }))
  })
  it('戦場の外へは、中心がずれていても出られない', () => {
    const d = benchData()
    const b = new Battle(d, [{ team: 0, formId: 'test_near', x: 900, z: 500 }, { team: 1, formId: 'test_far', x: 1100, z: 500 }], [], { x: 1000, z: 500 })
    run(b, 300, { mx: -1 })
    expect(b.units[0].x).toBeCloseTo(1000 - d.rules.arenaRadius + b.form(b.units[0]).radius, 3)
  })

  const site = (kind: string, x: number): Site => ({ x: 0, z: 0, land: new Ground(land({ kind, x, z: 0, r: 20 }), []).things })
  const shoot = (s: Site): { hp: number; land: number } => {
    const b = new Battle(benchData(), [{ team: 0, formId: 'test_far', x: -90, z: 0 }, { team: 1, formId: 'test_near', x: 90, z: 0 }], [], s)
    place(b, 130)
    b.units[0].facing = 0
    b.step([press({})])
    for (let t = 0; t < 120; t++) b.step([press({ normal: t === 0 })])
    return { hp: b.units[1].hp, land: b.things.filter((w) => w.team === LAND).length }
  }
  it('岩は弾を止め、水は止めない。もとからある地形は壊れない', () => {
    const full = benchData().forms.test_near.stats.hp
    const [rock, water, none] = [shoot(site('rock', 20)), shoot(site('water', 20)), shoot({ x: 0, z: 0 })]
    expect(none.hp).toBeLessThan(full)
    expect(rock).toEqual({ hp: full, land: 1 })
    expect(water).toEqual({ hp: none.hp, land: 1 })
  })
  it('岩も水も通れず、茂みの中は、どちらの側も同じだけ遅い', () => {
    const go = (kind: string | null, team: number): number => {
      const b = new Battle(benchData(), [{ team: 0, formId: 'test_near', x: -100, z: -60 }, { team: 1, formId: 'test_near', x: 100, z: -60 }], [],
        { x: 0, z: 0, land: kind ? new Ground(land({ kind, x: 0, z: 90, r: 60 }), []).things : [] })
      const u = b.units[team]
      u.x = 0; u.z = 0
      b.units[1 - team].x = 200
      for (let t = 0; t < 60; t++) b.step(b.units.map((o) => press(o === u ? { mz: 1 } : {})))
      return u.z
    }
    for (const team of [0, 1]) {
      expect(go('rock', team)).toBeLessThanOrEqual(30)
      expect(go('water', team)).toBeLessThanOrEqual(30)
    }
    expect(go('bush', 0)).toBeCloseTo(go('bush', 1), 6)
    expect(go('bush', 0)).toBeLessThan(go(null, 0) * 0.9)
  })
})

describe('歩きまわる間', () => {
  const other: Entry = { team: 1, formId: 'test_near', x: 700, z: 400 }
  it('誰も狙わず、技も出ない。気力は戻る', () => {
    const b = walkAt(land(), 'test_near', 600, 400, [other])
    b.units[0].energy = 10
    for (let t = 0; t < 120; t++) b.step([press({ normal: t % 7 === 0, big: t % 11 === 0, lock: t % 13 === 0 })])
    expect(b.units[0].action.type).toBe('idle')
    expect(b.units[0].energy).toBeGreaterThan(10)
    expect(b.units[1].hp).toBe(b.units[1].maxHp)
    expect(b.over).toBe(false)
  })
  it('回避で跳べるが、岩も水もすり抜けない', () => {
    for (const kind of ['rock', 'water']) for (const id of ['test_near', 'test_small', 'test_far']) {
      const b = walkAt(land({ kind, x: 660, z: 400, r: 10, half: 300, turn: 90 }), id, 600, 400)
      const r = b.form(b.units[0]).radius
      for (let t = 0; t < 300; t++) {
        b.step([press({ mx: 1, dodge: t % 20 === 0 })])
        expect(b.units[0].x).toBeLessThan(651 - r + 1)
      }
    }
    const free = walkAt(land(), 'test_near', 600, 400)
    const plain = walkAt(land(), 'test_near', 600, 400)
    run(free, 1, { mx: 1, dodge: true })
    run(free, 20, { mx: 1 })
    run(plain, 21, { mx: 1 })
    expect(free.units[0].x).toBeGreaterThan(plain.units[0].x)
  })
  it('地域の外へは出られない', () => {
    const b = walkAt(land(), 'test_small', 60, 60)
    run(b, 200, { mx: -1, mz: -1 })
    const r = b.form(b.units[0]).radius
    expect([b.units[0].x, b.units[0].z]).toEqual([r, r])
  })
})
