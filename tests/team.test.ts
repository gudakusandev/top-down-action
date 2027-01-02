import { describe, expect, it } from 'vitest'
import { Ai } from '../src/sim/ai.ts'
import { Battle } from '../src/sim/battle.ts'
import { openShare, widestHole } from '../src/sim/block.ts'
import { makeRng } from '../src/sim/math.ts'
import { runSwarm, runTeams } from '../src/sim/run.ts'
import { Crew, Swarm } from '../src/sim/squad.ts'
import { canAdd, fullTeams, orders, randomTeam, swarmBattle, teamBattle, teamCost } from '../src/sim/teams.ts'
import { type Input, NO_INPUT } from '../src/sim/types.ts'
import { benchData, press } from './bench.ts'

describe('交代', () => {
  const d = benchData()
  const { wait, enter } = d.rules.relief
  const kill = (b: Battle, team: number): void => { b.lead(team).hp = 0; b.lead(team).action = { type: 'down', t: 0 } }
  const team = (a: string[], c: string[]): Battle => teamBattle(d, a, c)
  const until = (b: Battle, done: () => boolean, max = 400): number => { let t = 0; while (!done() && t < max) { b.step([]); t++ } return t }

  it('倒れたら、決めた順に次が出る。勝ち残った側の体力と気力はそのまま', () => {
    const b = team(['test_near'], ['test_small', 'test_far', 'test_huge'])
    b.units[0].hp = 41
    b.units[0].energy = 37
    for (const u of b.units) u.engaged = false
    for (const [i, id] of ['test_far', 'test_huge'].entries()) {
      kill(b, 1)
      expect(b.over).toBe(false)
      const t = until(b, () => b.units.length === 3 + i)
      expect(t).toBe(wait + 1)
      expect(b.lead(1).formId).toBe(id)
      expect(b.units[0].hp).toBe(41)
    }
    expect(b.units[0].energy).toBeGreaterThanOrEqual(37)
    kill(b, 1)
    b.step([])
    expect([b.over, b.winner]).toEqual([true, 0])
  })
  it('出てくる間は当たらず、動けない。満タンで出て、終わると戦える', () => {
    const b = team(['test_near'], ['test_small', 'test_far'])
    kill(b, 1)
    until(b, () => b.units.length === 3)
    const n = b.units[2]
    expect([n.hp, n.energy]).toEqual([d.forms.test_far.stats.hp, d.rules.energy.start])
    const at = { x: n.x, z: n.z }
    b.units[0].x = n.x - 32
    b.units[0].z = n.z
    b.units[0].targetId = 2
    b.units[0].facing = 0
    b.units[0].band = 'near'
    for (let t = 0; t < enter - 1; t++) {
      b.step([press({ normal: t === 1 }), NO_INPUT, press({ mx: 1, normal: true })])
      expect(n.action.type).toBe('enter')
    }
    expect(n.hp).toBe(d.forms.test_far.stats.hp)
    expect({ x: n.x, z: n.z }).toEqual(at)
    until(b, () => n.action.type !== 'enter', 3)
    expect(b.units[0].targetId).toBe(2)
  })
  it('待ち時間を0にしても、次が出る', () => {
    const e = structuredClone(d)
    e.rules.relief.wait = 0
    const b = teamBattle(e, ['test_near'], ['test_small', 'test_far'])
    kill(b, 1)
    expect(until(b, () => b.units.length === 3)).toBe(1)
    expect(b.over).toBe(false)
  })
  it('途中で体力の値を変えても、割合の分母は出た時のまま', () => {
    const e = structuredClone(d)
    const b = teamBattle(e, ['test_near'], ['test_small', 'test_far'])
    const hp = e.forms.test_far.stats.hp
    e.forms.test_near.stats.hp = e.forms.test_far.stats.hp = 999
    kill(b, 1)
    until(b, () => b.units.length === 3)
    expect(b.units[0].maxHp).toBe(d.forms.test_near.stats.hp)
    expect([b.units[2].hp, b.units[2].maxHp]).toEqual([hp, hp])
  })
  it('次を待つ間も、飛んでいる弾を見て動き、中央へ戻る', () => {
    const b = team(['test_near'], ['test_small', 'test_far'])
    kill(b, 1)
    Object.assign(b.units[0], { x: 180, z: 0 })
    const ai = new Ai(d.ai.standard, 4)
    for (let t = 0; t < wait - 2; t++) b.step([ai.think(b, b.units[0])])
    expect(b.units.length).toBe(2)
    expect(Math.hypot(b.units[0].x, b.units[0].z)).toBeLessThan(150)
  })
  it('場の端に追い込まれていても、新しい個体は場の中の、始めの距離だけ離れた所に出る', () => {
    const rng = makeRng(5)
    for (let i = 0; i < 60; i++) {
      const next = Object.keys(d.forms)[i % 4]
      const b = team([Object.keys(d.forms)[(i >> 2) % 4]], ['test_small', next])
      const r = (d.rules.arenaRadius - b.form(b.units[0]).radius) * (i % 3 ? 1 : rng())
      const a = rng() * 7
      b.units[0].x = Math.cos(a) * r
      b.units[0].z = Math.sin(a) * r
      kill(b, 1)
      until(b, () => b.units.length === 3)
      const n = b.units[2]
      expect(Math.hypot(n.x, n.z) + b.form(n).radius).toBeLessThanOrEqual(d.rules.arenaRadius + 0.01)
      expect(Math.abs(b.gap(b.units[0], n) - d.rules.startGap)).toBeLessThan(25)
    }
  })
  it('同時に倒れたら両側から出る。控えがなければ引き分け', () => {
    const b = team(['test_near', 'test_far'], ['test_near', 'test_far'])
    kill(b, 0)
    kill(b, 1)
    until(b, () => b.units.length === 4)
    expect(b.units.length).toBe(4)
    expect(Math.abs(b.gap(b.units[2], b.units[3]) - d.rules.startGap)).toBeLessThan(25)
    kill(b, 0)
    kill(b, 1)
    b.step([])
    expect([b.over, b.winner]).toEqual([true, null])
  })
  it.each([
    [['test_small', 'test_huge'], ['test_near', 'test_far']], [['test_far', 'test_near'], ['test_small', 'test_small', 'test_far']],
  ])('左右を入れ替えても、結果が入れ替わるだけ: %j と %j', (p, q) => {
    let gap = 0
    for (let s = 0; s < 24; s++) {
      const score = (w: number | null, me: number): number => (w === null ? 0.5 : Number(w === me))
      gap += score(runTeams(d, { team: p, ai: 'standard' }, { team: q, ai: 'standard' }, s).winner, 0) - score(runTeams(d, { team: q, ai: 'standard' }, { team: p, ai: 'standard' }, s + 500).winner, 1)
    }
    expect(Math.abs(gap / 24)).toBeLessThan(0.3)
  })
})

describe('編成', () => {
  const d = benchData()
  const { limits, max } = d.rules.team
  it('上限と体数を守り、それ以上は足せない所まで詰める', () => {
    for (const limit of limits) {
      const all = fullTeams(d, limit)
      expect(new Set(all.map((t) => [...t].sort().join())).size).toBe(all.length)
      for (const t of all) {
        expect(teamCost(d, t)).toBeLessThanOrEqual(limit)
        expect(t.length).toBeLessThanOrEqual(max)
        for (const id of Object.keys(d.forms)) expect(canAdd(d, t, id, limit)).toBe(false)
      }
    }
  })
  it('出す順は、重なりなくすべて挙がる', () => {
    expect(orders(['a', 'b', 'c']).length).toBe(6)
    expect(orders(['a', 'a', 'b']).length).toBe(3)
    expect(orders(['a', 'a', 'a', 'a']).length).toBe(1)
  })
  it('相手の編成は上限の中から選ばれ、出す順も変わる', () => {
    const rng = makeRng(3)
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) { const t = randomTeam(d, limits[0], rng); expect(teamCost(d, t)).toBeLessThanOrEqual(limits[0]); seen.add(t.join()) }
    expect(seen.size).toBe(fullTeams(d, limits[0]).flatMap(orders).length)
  })
})

describe('群れ', () => {
  const d = benchData()
  const { packs, attackers, bigs, open } = d.rules.swarm
  it('始めから全員が場の中に居て、重ならない', () => {
    for (const me of Object.keys(d.forms)) {
      for (const p of packs) {
        const b = swarmBattle(d, [me], p.team)
        for (const u of b.units) {
          expect(Math.hypot(u.x, u.z) + b.form(u).radius).toBeLessThanOrEqual(d.rules.arenaRadius + 0.01)
          for (const o of b.units) if (o.id > u.id) expect(Math.hypot(u.x - o.x, u.z - o.z), `${me} ${p.name}`).toBeGreaterThan(b.form(u).radius + b.form(o).radius)
        }
      }
    }
  })
  it.each(packs.map((p) => p.name))('%s: 同時に攻めるのは決めた数まで。大技も同じ', (name) => {
    const p = packs.find((x) => x.name === name)!
    for (const ai of ['standard', 'strong']) {
      for (let s = 0; s < 6; s++) {
        const r = runSwarm(d, { team: ['test_near', 'test_far'], ai: 'standard' }, { team: p.team, ai }, s)
        expect(r.attackers).toBeLessThanOrEqual(attackers)
        expect(r.bigs).toBeLessThanOrEqual(bigs)
      }
    }
  })
  it('立つ場所は、決めた角度を空けて並ぶ', () => {
    for (const p of packs) {
      const b = swarmBattle(d, ['test_near'], p.team)
      const me = b.units[0]
      me.x = me.z = 0
      // 全周に散らばった所から始めても、空きを作る並びになる
      b.units.slice(1).forEach((u, i, all) => { const a = (i / all.length) * Math.PI * 2; u.x = Math.cos(a) * 110; u.z = Math.sin(a) * 110 })
      const o = new Swarm(1).orders(b)
      const at = [...o.values()].map((v) => v.bearing).sort((x, y) => x - y)
      const wide = Math.max(...at.map((a, i) => (i + 1 < at.length ? at[i + 1] - a : at[0] + Math.PI * 2 - a)))
      expect((wide * 180) / Math.PI).toBeGreaterThanOrEqual(open - 1)
    }
  })
  it('1体だけになったら、ふつうの1対1と同じに動く', () => {
    const b = swarmBattle(d, ['test_near'], ['test_small', 'test_small'])
    b.units[2].hp = 0
    expect(new Swarm(1).orders(b).size).toBe(0)
  })
  it('倒れた個体には何も押させない。途中から出た個体にも頭が付く', () => {
    const b = teamBattle(d, ['test_near'], ['test_small', 'test_far'])
    const made: number[] = []
    const crew = new Crew(1, (u) => { made.push(u.id); return new Ai(d.ai.standard, u.id) })
    b.units[1].hp = 0
    const inputs: Input[] = []
    for (let t = 0; t < 200; t++) { crew.think(b, inputs); if (b.units[1].hp <= 0) expect(inputs[1]).toBe(NO_INPUT); b.step(inputs) }
    expect(made).toEqual([2])
  })
})

describe('囲みの測り方', () => {
  const d = benchData()
  const ring = (n: number, r: number, gapDeg = 0): Battle => {
    const b = new Battle(d, [{ team: 0, formId: 'test_near', x: 0, z: 0 }, ...Array.from({ length: n }, (_, i) => {
      const a = (((i + 0.5) * (360 - gapDeg)) / n / 180) * Math.PI
      return { team: 1, formId: 'test_near', x: Math.cos(a) * r, z: Math.sin(a) * r }
    })])
    return b
  }
  it('ぐるりと囲まれたら0、1体だけなら大きく開いている', () => {
    expect(openShare(ring(6, 28), ring(6, 28).units[0], false)).toBe(0)
    const one = ring(1, 40)
    expect(openShare(one, one.units[0], false)).toBeGreaterThan(0.6)
  })
  it('体が通れる隙間があれば、開いていると数える', () => {
    const b = ring(4, 30, 130)
    expect(openShare(b, b.units[0], false)).toBeGreaterThan(0)
    expect(widestHole(b, b.units[0])).toBeGreaterThan(130)
  })
  it('自分より小さい体は押しのけられるので、ふさいでいるとは数えない', () => {
    const at = (me: string): Battle => new Battle(d, [{ team: 0, formId: me, x: 0, z: 0 }, ...Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2
      const r = d.forms[me].radius + d.forms.test_small.radius + 1
      return { team: 1, formId: 'test_small', x: Math.cos(a) * r, z: Math.sin(a) * r }
    })])
    const huge = at('test_huge')
    expect(openShare(huge, huge.units[0], false)).toBe(1)
    const small = at('test_small')
    expect(openShare(small, small.units[0], false)).toBe(0)
  })
  it('壁を数えるときは、端に寄せられた分だけ狭くなる', () => {
    const b = ring(1, 40)
    b.units[0].x = -(d.rules.arenaRadius - 14)
    b.units[1].x = b.units[0].x + 40
    expect(openShare(b, b.units[0], true)).toBeLessThan(openShare(b, b.units[0], false))
  })
})
