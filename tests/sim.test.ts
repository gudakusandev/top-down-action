import { describe, expect, it } from 'vitest'
import { Ai } from '../src/sim/ai.ts'
import { Battle } from '../src/sim/battle.ts'
import { gapRange, longestReach, nextBand, trueReach } from '../src/sim/data.ts'
import { distToShape } from '../src/sim/shapes.ts'
import { duel, swarmBattle } from '../src/sim/teams.ts'
import { BANDS, type Input, NO_INPUT } from '../src/sim/types.ts'
import { benchData, place, press, startMove } from './bench.ts'

describe('距離帯', () => {
  const d = benchData()
  const f = d.forms.test_near
  it('境目を少し行き過ぎるまで、前の距離帯を保つ', () => {
    expect(nextBand(f, 'near', f.bands.near + 5, 6)).toBe('near')
    expect(nextBand(f, 'near', f.bands.near + 7, 6)).toBe('mid')
    expect(nextBand(f, 'mid', f.bands.near - 5, 6)).toBe('mid')
    expect(nextBand(f, 'mid', f.bands.near - 7, 6)).toBe('near')
  })
  it('一気に離れれば、2段まとめて変わる', () => expect(nextBand(f, 'near', 200, 6)).toBe('far'))
  it.each([['near', 20, 'sweep', 'slam'], ['mid', 70, 'lunge', 'pounce'], ['far', 130, 'pebble', null]])(
    '%s で出る技', (_band, gap, normal, big) => {
      for (const button of ['normal', 'big'] as const) {
        const b = duel(d, 'test_near', 'test_far')
        place(b, gap)
        b.step([])
        b.step([press({ [button]: true })])
        expect(startMove(b) ?? null).toBe(button === 'normal' ? normal : big)
      }
    })
})

describe('技は押した瞬間の距離で確定する', () => {
  it('先行入力の間に距離帯が変わっても、押したときの技が出る', () => {
    const d = benchData()
    const b = duel(d, 'test_near', 'test_far')
    place(b, 30)
    b.step([])
    b.units[0].action = { type: 'stun', t: 0, ticks: 4 }
    b.step([press({ normal: true })])
    place(b, 130)
    let got: string | undefined
    for (let i = 0; i < 8 && !got; i++) { b.step([]); got = startMove(b) }
    expect(b.units[0].band).toBe('far')
    expect(got).toBe('sweep')
  })
  it('先行入力は約0.1秒で消える', () => {
    const b = duel(benchData(), 'test_near', 'test_far')
    b.step([])
    b.units[0].action = { type: 'stun', t: 0, ticks: 12 }
    b.step([press({ normal: true })])
    for (let i = 0; i < 20; i++) { b.step([]); expect(startMove(b)).toBeUndefined() }
  })
})

describe('気力', () => {
  const d = benchData()
  it('どちらの技も届かない距離では両者とも止まり、片方でも届けば両者とも回復する', () => {
    const reach = Math.max(longestReach(d, d.forms.test_near), longestReach(d, d.forms.test_far))
    for (const [gap, up] of [[reach + 3, false], [reach - 3, true]] as const) {
      const b = duel(d, 'test_near', 'test_far')
      place(b, gap)
      b.units.forEach((u) => { u.energy = 50 })
      b.step([])
      b.units.forEach((u) => expect(u.energy > 50).toBe(up))
    }
  })
  it('0でも通常技は出る。大技と回避は出ない', () => {
    for (const [button, ok] of [['normal', true], ['big', false], ['dodge', false]] as const) {
      const b = duel(d, 'test_near', 'test_far')
      place(b, 20)
      b.step([])
      b.units[0].energy = 0
      b.step([press({ [button]: true })])
      expect(b.units[0].action.type !== 'idle').toBe(ok)
      expect(b.events.some((e) => e.type === 'denied')).toBe(!ok)
    }
  })
  it('足りないまま出した通常技は、払えた分だけ弱く、相手を止めも押しもしない', () => {
    const m = d.moves[d.forms.test_near.moves.near.normal]
    /** energy だけ持って、すぐ前の相手へ1回出す */
    const poke = (energy: number): { damage: number; stunned: boolean; moved: number; faint: boolean } => {
      const b = duel(d, 'test_near', 'test_near')
      place(b, 10)
      b.step([])
      b.units[0].energy = energy
      const x = b.units[1].x
      let out = { damage: 0, stunned: false, moved: 0, faint: false }
      b.step([press({ normal: true })])
      for (let t = 0; t < 40; t++) {
        b.step([])
        for (const e of b.events) if (e.type === 'hit') out = { ...out, damage: e.damage, faint: e.faint }
        out.stunned ||= b.units[1].action.type === 'stun'
      }
      return { ...out, moved: Math.abs(b.units[1].x - x) }
    }
    const [full, half, none] = [poke(m.cost), poke(m.cost / 2), poke(0)]
    expect(full).toMatchObject({ stunned: true, faint: false })
    expect(full.moved).toBeGreaterThan(1)
    for (const p of [half, none]) expect(p).toMatchObject({ stunned: false, faint: true, moved: 0 })
    expect(half.damage).toBeLessThan(full.damage * 0.55)
    expect(none.damage / full.damage).toBeCloseTo(d.rules.energy.faint, 1)
  })
  it('多いほど威力が上がる', () => {
    const b = duel(d, 'test_near', 'test_far')
    expect(b.energyMult(100)).toBeGreaterThan(b.energyMult(30))
  })
})

describe('当たり判定', () => {
  const d = benchData()
  it.each(Object.keys(d.moves))('%s は、描いた射程の端で当たり、その外では当たらない', (id) => {
    const m = d.moves[id]
    const owner = Object.keys(d.forms).find((f) => Object.values(d.forms[f].moves).some((s) => s.normal === id || s.big === id))!
    const { max } = gapRange(m, d.forms[owner].radius)
    const tries = [[max - 2, true]] as [number, boolean][]
    // 狙う位置に円を出す技は、円の広さの分だけ外にも届く
    if (!(m.shape.type === 'circle' && m.shape.at === 'target')) tries.push([max + 2, false])
    for (const [gap, want] of tries) {
      const b = duel(d, owner, 'test_near')
      const [a, t] = b.units
      a.x = -120
      a.z = t.z = 0
      t.x = a.x + b.form(a).radius + b.form(t).radius + gap
      a.energy = 100
      a.action = { type: 'move', moveId: id, t: 0, mult: 1, aimed: false, aimX: 0, aimZ: 0, dashLeft: 0, dashPerTick: 0, dashWay: 0, hit: [], serial: 1, x0: a.x, z0: 0, span: 0, part: 0, quick: false, chain: false, focus: -1 }
      let hit = false
      for (let i = 0; i < 140; i++) { b.step([]); hit ||= b.events.some((e) => e.type === 'hit' && e.moveId === id) }
      expect(hit).toBe(want)
    }
  })
  it('回避の前半は当たらない', () => {
    const b = duel(d, 'test_near', 'test_far')
    place(b, 10)
    b.step([press({ normal: true })])
    for (let i = 0; i < 4; i++) b.step([])
    b.step([NO_INPUT, press({ dodge: true, mz: 1 })])
    for (let i = 0; i < 12; i++) b.step([])
    expect(b.units[1].hp).toBe(d.forms.test_far.stats.hp)
  })
  it('大技の範囲は、固まった後は動かない', () => {
    const b = duel(d, 'test_far', 'test_near')
    place(b, 130)
    b.step([])
    b.step([press({ big: true })])
    const m = d.moves.ray
    let fixed: string | null = null
    for (let i = 0; i < m.windup + m.active - 1; i++) {
      b.units[1].z += 1
      b.step([press({ mx: 1, mz: 1 })])
      const a = b.units[0].action
      if (a.type !== 'move' || !a.aimed) continue
      const p = b.strike(b.units[0]).pose
      const key = [p.x, p.z, p.facing].map((v) => v.toFixed(3)).join()
      fixed ??= key
      expect(key).toBe(fixed)
    }
    expect(fixed).not.toBeNull()
  })
  it.each(Object.entries(d.forms).flatMap(([id, form]) => BANDS.flatMap((band) => (form.moves[band].big ? [[id, band, form.moves[band].big!] as const] : []))))(
    '%s の %s の大技 %s は、固まる直前に殴られても、横から体で押されても、印の場所に出る', (id, band, move) => {
      const b = new Battle(d, [{ team: 0, formId: id, x: 0, z: 0 }, { team: 1, formId: 'test_huge', x: 150, z: 0 }])
      const [me, foe] = b.units
      const m = d.moves[move]
      const f = d.forms[id]
      me.facing = 0
      foe.x = f.radius + 42 + (band === 'near' ? 10 : (band === 'mid' ? f.bands.near : f.bands.mid) + 15)
      b.step([])
      b.step([press({ big: true })])
      let fixed: string | null = null
      for (let i = 0; i < m.windup + m.active - 1; i++) {
        const act = me.action
        if (act.type === 'move' && act.t === m.windup - m.aimLock - 1) { me.kx = -90; me.kz = 120 } // 固まる直前の押し返し
        if (fixed) { foe.x = me.x; foe.z = me.z + f.radius + 30 } // 体に食い込ませ続ける
        b.step([NO_INPUT, NO_INPUT])
        const a = me.action
        expect(a.type).toBe('move')
        if (a.type !== 'move' || !a.aimed) continue
        const p = b.strike(me).pose
        const key = [p.x, p.z, p.facing].map((v) => v.toFixed(2)).join()
        fixed ??= key
        expect(key).toBe(fixed)
      }
      expect(fixed).not.toBeNull()
    })
  it('正面からぶつかる突進の大技どうしは、止め合わずにすれ違う', () => {
    const b = duel(d, 'test_near', 'test_near')
    place(b, 70)
    b.step([])
    b.step([press({ big: true }), press({ big: true })])
    const at: string[][] = [[], []]
    for (let i = 0; i < d.moves.pounce.windup + d.moves.pounce.active - 1; i++) {
      b.step([])
      b.units.forEach((u, k) => { if (u.action.type === 'move' && u.action.aimed) { const p = b.strike(u).pose; at[k].push([p.x, p.z].map((v) => v.toFixed(2)).join()) } })
    }
    for (const v of at) { expect(v.length).toBeGreaterThan(5); expect(new Set(v).size).toBe(1) }
  })
  it('深く重なっても、体は一度に瞬間移動しない', () => {
    const b = duel(d, 'test_near', 'test_huge')
    const [a, t] = b.units
    a.x = a.z = t.x = t.z = 0
    a.action = t.action = { type: 'idle' }
    let most = 0
    let n = 0
    for (; n < 60 && Math.hypot(a.x - t.x, a.z - t.z) < 55.5; n++) {
      const [x, z] = [a.x, a.z]
      b.step([])
      most = Math.max(most, Math.hypot(a.x - x, a.z - z))
    }
    expect(most).toBeLessThanOrEqual(d.rules.pushMax + 0.01)
    expect(n).toBeLessThan(20)
  })
  it('扇形の外側の角も正しく測る', () => {
    const shape = { type: 'arc', inner: 0, outer: 40, halfAngle: 45 } as const
    const pose = { x: 0, z: 0, facing: 0, radius: 10, aimX: 0, aimZ: 0 }
    expect(distToShape(shape, pose, 30, 0)).toBe(0)
    expect(distToShape(shape, pose, 60, 0)).toBeCloseTo(10)
    expect(distToShape(shape, pose, 0, 30)).toBeCloseTo(30 * Math.SQRT1_2)
  })
})

describe('見切り', () => {
  const COST = benchData().species.plain.dodge.cost
  /** 近距離型どうし。id の側が相手の大技を受け、命中の lead コマ前に回避を押す。戻った気力と、見切りの回数を返す */
  function read(lead: number, o: { on?: boolean; id?: 0 | 1; gap?: number; dir?: Partial<Input>; ticks?: number } = {}) {
    const d = benchData()
    d.rules.just.on = o.on ?? true
    d.rules.just.ticks = o.ticks ?? d.rules.just.ticks
    for (const f of Object.values(d.forms)) f.stats.regen = 0
    const b = duel(d, 'test_near', 'test_near')
    place(b, o.gap ?? 20)
    const me = o.id ?? 1
    const both = (attacker: Partial<Input>, mine: Partial<Input>): Input[] => (me === 1 ? [press(attacker), press(mine)] : [press(mine), press(attacker)])
    b.step([])
    b.units[me].energy = 60
    b.units[1 - me].band = 'near' // 叩き割りを、届かない所からも出させる
    b.step(both({ big: true }, {}))
    const m = d.moves.slam
    let reads = 0
    let at = 0
    for (let t = 1; t < m.windup + m.active + 10; t++) {
      b.step(both({}, t === m.windup - lead ? { dodge: true, ...(o.dir ?? { mz: 1 }) } : {}))
      const n = b.events.filter((e) => e.type === 'evade' && e.unit === me && e.just).length
      const a = b.units[me].action
      if (n && a.type === 'dodge') at = a.t
      reads += n
    }
    return { reads, at, energy: b.units[me].energy, hp: b.units[me].hp, full: d.forms.test_near.stats.hp }
  }
  it('引きつけて避けると、気力が1度だけ戻る', () => {
    const r = read(3)
    expect(r.reads).toBe(1)
    expect(r.energy).toBe(60 - COST + COST * benchData().rules.just.refund)
    expect(r.hp).toBe(r.full)
  })
  it('見切りになる長さを1コマでも過ぎた回避では、当たらなくても戻らない', () => {
    // 前へ転がり、無敵のまま攻撃の中に居続ける。長さだけを変えて、境目を見る
    const tries = (ticks: number) => Array.from({ length: 12 }, (_, lead) => read(lead, { ticks, dir: { mx: -1 } }))
    for (const ticks of [3, 5, 8]) expect(Math.max(...tries(ticks).map((r) => r.at))).toBe(ticks)
    const all = tries(8)
    const late = all[all.map((r) => r.reads > 0).lastIndexOf(true) + 1]
    expect([late.reads, late.energy, late.hp]).toEqual([0, 60 - COST, late.full])
  })
  it('動いた先ではなく、回避を始めた場所で決まる', () => {
    expect(read(7).reads).toBe(1) // 当たる場所から、横の外へ
    expect(read(5, { gap: 48, dir: { mx: -1 } }).reads).toBe(0) // 当たらない場所から、中へ
  })
  it('避けなくても当たらない場所からの回避では戻らない', () => expect(read(3, { gap: 48 }).reads).toBe(0))
  it('切ると、ただの回避になる', () => {
    const r = read(3, { on: false })
    expect([r.reads, r.energy, r.hp]).toEqual([0, 60 - COST, r.full])
  })
  it('左右どちらの側でも同じ', () => expect(read(3, { id: 0 })).toEqual(read(3, { id: 1 })))
  it('味方の大技では戻らない', () => {
    const d = benchData()
    const b = new Battle(d, [
      { team: 0, formId: 'test_near', x: 0, z: 0 }, { team: 0, formId: 'test_near', x: 30, z: 0 }, { team: 1, formId: 'test_near', x: 55, z: 0 },
    ])
    b.step([])
    b.units[0].targetId = 2
    b.units[0].band = 'near'
    b.step([press({ big: true })])
    const m = d.moves.slam
    const seen: boolean[] = []
    for (let t = 1; t < m.windup + m.active + 2; t++) {
      b.step([NO_INPUT, t === m.windup - 3 ? press({ dodge: true, mz: 1 }) : NO_INPUT])
      for (const e of b.events) if (e.type === 'evade' && e.unit === 1) seen.push(e.just)
    }
    expect(seen).toEqual([false])
  })
  it('飛ぶ技では戻らない', () => {
    const d = benchData()
    for (const f of Object.values(d.forms)) f.stats.regen = 0
    let passed = 0
    for (let at = 1; at < 40; at++) {
      const b = duel(d, 'test_far', 'test_near')
      place(b, 70)
      b.step([])
      b.units[1].energy = 60
      b.step([press({ normal: true })])
      for (let t = 1; t < 50; t++) {
        b.step([NO_INPUT, t === at ? press({ dodge: true, mx: -1 }) : NO_INPUT]) // 弾へ向かって、すり抜ける
        for (const e of b.events) if (e.type === 'evade') { passed++; expect(e.just).toBe(false) }
      }
      // 当たってひるんでいる間は、回避そのものが出ない
      expect([60, 60 - COST]).toContain(b.units[1].energy)
    }
    expect(passed).toBeGreaterThan(0)
  })
})

describe('大技が本当に届く距離', () => {
  const d = benchData()
  it.each([['test_near', 'near'], ['test_near', 'mid'], ['test_far', 'mid'], ['test_far', 'far'], ['test_small', 'near'], ['test_small', 'mid'], ['test_huge', 'near'], ['test_huge', 'mid']] as const)('%s の %s。印の内側では当たり、外側では当たらない', (form, band) => {
    const m = d.moves[d.forms[form].moves[band].big!]
    const reach = trueReach(m, d.forms[form].radius, d.forms.test_near.radius)
    for (const [gap, hit] of [[reach - 1.5, true], [reach + 1.5, false]] as const) {
      const b = duel(d, form, 'test_near')
      place(b, gap)
      b.step([])
      b.units[0].band = band
      expect(b.bigReaches(b.units[0])).toBe(hit)
      b.step([press({ big: true })])
      for (let t = 0; t < m.windup + m.active + 2; t++) b.step([])
      expect(b.units[1].hp < d.forms.test_near.stats.hp).toBe(hit)
    }
  })
})

describe('開始時の気力', () => {
  it('決めた値から始まり、最大値を超えない', () => {
    const d = benchData()
    for (const u of duel(d, 'test_near', 'test_far').units) expect(u.energy).toBe(d.rules.energy.start)
    expect(d.rules.energy.start).toBeLessThanOrEqual(d.rules.energy.max)
  })
})

describe('対称性と再現性', () => {
  const play = (a: string, b: string, seed: number): string => {
    const d = benchData()
    const g = duel(d, a, b)
    const ai = [new Ai(d.ai.standard, seed), new Ai(d.ai.standard, seed + 1)]
    while (!g.over && g.tick < 3000) g.step(g.units.map((u, i) => ai[i].think(g, u)))
    return JSON.stringify([g.tick, g.winner, g.units.map((u) => [u.hp, u.x, u.z])])
  }
  it('同じ種なら同じ結果になる', () => expect(play('test_near', 'test_far', 7)).toBe(play('test_near', 'test_far', 7)))
  it('左右で性能が変わらない。鏡写しの入力なら、同時に当て合って引き分ける', () => {
    const d = benchData()
    const b = duel(d, 'test_near', 'test_near', 20)
    while (!b.over && b.tick < 3000) b.step([press({ normal: b.tick % 50 === 0, mx: 1 }), press({ normal: b.tick % 50 === 0, mx: -1 })])
    expect(b.over).toBe(true)
    expect(b.winner).toBeNull()
  })
})

describe('狙い替え', () => {
  const d = benchData()
  /** 近い順に、1:右 2:左 3:奥 */
  const field = (): Battle => new Battle(d, [
    { team: 0, formId: 'test_near', x: 0, z: 0 },
    { team: 1, formId: 'test_far', x: 60, z: 0 },
    { team: 1, formId: 'test_far', x: -120, z: 0 },
    { team: 1, formId: 'test_far', x: 0, z: -160 },
  ])
  const push = (b: Battle): number => { b.step([press({ lock: true })]); return b.units[0].targetId }
  it('始めは一番近い敵。続けて押すと、全員を一巡する', () => {
    const b = field()
    expect(b.units[0].targetId).toBe(1)
    const seen = [push(b), push(b), push(b)]
    expect(new Set(seen)).toEqual(new Set([1, 2, 3]))
    expect(seen[2]).toBe(1)
  })
  it('間をあけて押すと、一番近い敵に戻る', () => {
    const b = field()
    push(b)
    for (let t = 0; t <= d.rules.lockCycleTicks + 1; t++) b.step([])
    b.units[0].targetId = 3
    expect(push(b)).toBe(1)
  })
  it('倒れた敵は選ばない。狙っていた敵が倒れたら、次の敵に移る', () => {
    const b = field()
    b.units[1].hp = 0
    b.step([])
    expect([2, 3]).toContain(b.units[0].targetId)
    for (let i = 0; i < 4; i++) expect(push(b)).not.toBe(1)
  })
})

describe('体の大きさ', () => {
  const d = benchData()
  it('大きい方は、ぶつかっても動きにくい', () => {
    const b = duel(d, 'test_small', 'test_huge', -10)
    const [x0, x1] = b.units.map((u) => u.x)
    b.step([])
    const [small, huge] = b.units.map((u, i) => Math.abs(u.x - [x0, x1][i]))
    expect(small).toBeGreaterThan(huge * 5)
  })
  it('小さい体の技は大きい相手をあまり押せず、大きい体の技は小さい相手をよく押す', () => {
    const b = duel(d, 'test_small', 'test_huge')
    const [s, h] = b.units.map((u) => b.form(u))
    expect(b.knockScale(s, h)).toBeLessThan(0.6)
    expect(b.knockScale(h, s)).toBeGreaterThan(1.2)
    expect(b.knockScale(s, s)).toBe(1)
  })
  it('巨大は振り向くのが遅い。裏に回った小型の方を向くまでに、1秒以上かかる', () => {
    const turnTicks = (form: string): number => {
      const b = duel(d, form, 'test_small', 10)
      b.units[0].facing = Math.PI
      let t = 0
      while (Math.abs(Math.abs(b.units[0].facing) % (Math.PI * 2)) > 0.05 && t++ < 400) { b.units[1].z = 0; b.step([]) }
      return t
    }
    expect(turnTicks('test_huge')).toBeGreaterThan(60)
    expect(turnTicks('test_near')).toBeLessThan(20)
  })
  it('範囲に居る相手には、全員に当たる', () => {
    const b = swarmBattle(d, ['test_huge'], ['test_small', 'test_small', 'test_small'])
    b.units.forEach((u, i) => { if (i) { u.x = b.units[0].x + 60; u.z = (i - 2) * 22 } })
    b.units[0].band = 'near'
    b.units[0].facing = 0
    b.step([press({ normal: true })])
    for (let t = 0; t < 20; t++) b.step([])
    expect(new Set(b.hits.filter((h) => h.from === 0).map((h) => h.to))).toEqual(new Set([1, 2, 3]))
  })
  it('敵の大技は、ほかの敵にも当たる', () => {
    const b = swarmBattle(d, ['test_near'], ['test_huge', 'test_small'])
    const [me, huge, small] = b.units
    huge.x = 0; huge.z = 0
    me.x = -75; me.z = 0
    small.x = 0; small.z = 70
    huge.band = 'near'
    b.step([NO_INPUT, press({ big: true }), NO_INPUT])
    for (let t = 0; t < d.moves.quake.windup + 6; t++) b.step([])
    expect(b.hits.some((h) => h.from === 1 && h.to === 2)).toBe(true)
  })
})
