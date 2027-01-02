import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Battle } from '../src/sim/battle.ts'
import { fairHold, fullPower, gapRange, loadData } from '../src/sim/data.ts'
import { angleDiff, makeRng } from '../src/sim/math.ts'
import { duel, teamBattle } from '../src/sim/teams.ts'
import { BANDS, type Input, NO_INPUT } from '../src/sim/types.ts'
import { press, startMove } from './bench.ts'

// 本物の16の型の、固有の大技と、場に残る物のしくみ
const d = loadData()
const DEG = 180 / Math.PI

/** 型ごとの固有の大技と、それがふつうに届く距離の真ん中 */
const OWN = Object.entries(d.forms).map(([id, f]) => {
  const band = f.best
  const move = f.moves[band].big!
  const m = d.moves[move]
  const g = gapRange(m, f.radius)
  const from = band === 'near' ? 0 : f.bands[band === 'mid' ? 'near' : 'mid']
  const gap = (Math.max(from, g.min) + Math.min(f.bands[band], g.max)) / 2
  return { id, name: f.name, band, move, m, gap }
})
const own = (id: string): (typeof OWN)[number] => OWN.find((o) => o.id === id)!

/** 1人目に固有の大技を出させる。相手は each で動かす */
function strike(b: Battle, id: string, ticks: number, each: (t: number) => Partial<Input> = () => ({})): void {
  b.units[0].band = own(id).band
  b.units[0].energy = 100
  for (let t = 0; t < ticks; t++) b.step([press({ big: t === 0 }), press(each(t))])
}
const fill = (b: Battle): void => b.units.forEach((u) => { u.energy = 100; u.hp = u.maxHp })
/** 場に物を置く */
function put(b: Battle, kind: string, team: number, x: number, z: number, angle = Math.PI / 2): void {
  const p = d.things[kind]
  b.things.push({ id: 900 + b.things.length, kind, ownerId: team, team, serial: 0, x, z, angle, t: 0, life: p.life, hp: p.hp ?? 1, mult: 1, wait: 0, prey: [], fading: false })
}
const went = (u: { x: number; z: number }, from: { x: number; z: number }): number => Math.hypot(u.x - from.x, u.z - from.z)

describe('名前で分けない', () => {
  it('計算のどのファイルにも、型・種・技・物の名前が出てこない', () => {
    // 動き方の名前(path)と同じつづりの技だけは、見分けられないので外す
    const paths = Object.values(d.moves).map((m) => m.path as string | undefined)
    const names = [d.forms, d.species, d.moves, d.things].flatMap((o) => Object.keys(o)).filter((n) => !paths.includes(n))
    for (const file of readdirSync('src/sim')) {
      // 引用符の中と、.名前 の形だけを見る。同じつづりの変数や、型の宣言は数えない
      const words = readFileSync(`src/sim/${file}`, 'utf8').match(/(?<=['"`.])\w+/g) ?? []
      expect(words.filter((w) => names.includes(w)), file).toEqual([])
    }
  })
})

describe('固有の大技', () => {
  it.each(OWN)('$name の $move は、動かない相手に全部当たり、その合計は決めた威力と同じ', ({ id, m, gap }) => {
    for (const foe of Object.keys(d.forms)) {
      const b = duel(d, id, foe, gap)
      b.units[1].hp = b.units[1].maxHp = 999
      strike(b, id, 260)
      const sum = b.hits.reduce((s, h) => s + h.damage, 0)
      expect(sum, foe).toBeCloseTo(fullPower(d, m) * d.forms[id].stats.power * d.rules.energy.maxMult, 6)
    }
  })
  it('どれも、特性が効かない。足元につるを残さず、続きも出ず、隙も縮まない', () => {
    for (const { id, m, gap } of OWN) {
      if (m.next) continue // 当たると、続きの技へ移る
      const b = duel(d, id, 'iwakura', gap)
      strike(b, id, b.totalTicks(m) - 1)
      const slept = b.hits.length * m.hitstop // 止まっていた分は、遅れて終わる
      expect(b.units[0].action.type, id).toBe('move')
      expect(b.things.some((w) => w.kind === 'vine'), id).toBe(false)
      for (let t = 0; t < slept + 1; t++) b.step([])
      expect(b.units[0].action.type, id).toBe('idle')
      expect(b.hits.length, id).toBeLessThanOrEqual(m.times ?? 1)
    }
  })
  it('1回の技でひるむのは1度だけ。何回も当たる技の途中でも、ひるみが解ければ回避で抜けられる', () => {
    const { m, gap } = own('hanekake')
    const run = (dodge: boolean): { stuns: number; hits: number } => {
      const b = duel(d, 'hanekake', 'hagureboshi', gap)
      let stuns = 0
      let last: unknown = null
      strike(b, 'hanekake', 70, () => {
        const a = b.units[1].action
        if (a.type === 'stun' && a !== last) { stuns++; last = a }
        return { dodge: dodge && stuns > 0 }
      })
      return { stuns, hits: b.hits.length }
    }
    expect(run(false)).toEqual({ stuns: 1, hits: m.times })
    expect(run(true).hits).toBeLessThan(m.times!)
  })
})

describe('左右の公平さ', () => {
  /** でたらめに押す列。歩く向きは半回転させて相手側に使う。回る技は、いつも同じ向きに回るので、線対称の鏡では比べられない */
  const script = (seed: number): ((t: number, flip: boolean) => Input) => {
    const rng = makeRng(seed)
    const list = Array.from({ length: 900 }, () => NO_INPUT)
    for (let t = 3; t < 900; t += 6 + Math.floor(rng() * 24)) {
      const r = rng()
      list[t] = press({ big: r < 0.35, normal: r >= 0.35 && r < 0.75, dodge: r >= 0.75 })
    }
    let way = { mx: 0, mz: 0 }
    const walk = list.map((_, t) => {
      if (t % 20 === 0) { const a = rng() * 7; way = rng() < 0.3 ? { mx: 1, mz: 0 } : { mx: Math.cos(a), mz: Math.sin(a) } }
      return way
    })
    return (t, flip) => ({ ...list[t], mx: walk[t].mx * (flip ? -1 : 1), mz: walk[t].mz * (flip ? -1 : 1) })
  }
  it.each(OWN)('$name どうしが同じことをすれば、鏡の位置と、同じ体力になる', ({ id, move, band, gap }) => {
    let used = 0
    for (let seed = 0; seed < 12; seed++) {
      const b = duel(d, id, id, seed % 2 ? gap : undefined)
      const play = script(seed)
      for (let t = 0; t < 900 && !b.over; t++) {
        // どの距離からでも固有の大技を出させて、数多く試す
        for (const u of b.units) { u.energy = 100; u.band = band }
        b.step([play(t, false), play(t, true)])
        if (startMove(b) === move) used++
        const [p, q] = b.units
        expect(Math.hypot(p.x + q.x, p.z + q.z), `種${seed} ${t}`).toBeLessThan(0.5)
        expect(p.hp, `種${seed} ${t}`).toBeCloseTo(q.hp, 6)
      }
      if (b.over) expect(b.winner).toBeNull()
    }
    expect(used).toBeGreaterThan(10)
  })
  it.each(OWN)('$name は、味方の側でも敵の側でも、同じ値になる', ({ id, move, band }) => {
    let used = 0
    for (const foe of Object.keys(d.forms)) {
      const a = duel(d, id, foe)
      const c = duel(d, foe, id)
      const [p, q] = [script(foe.length), script(foe.length + 50)]
      for (let t = 0; t < 600 && !a.over; t++) {
        a.units[0].band = c.units[1].band = band
        a.step([p(t, false), q(t, true)])
        c.step([q(t, false), p(t, true)])
        if (startMove(a) === move) used++
        for (const i of [0, 1]) {
          expect(Math.hypot(a.units[i].x + c.units[1 - i].x, a.units[i].z + c.units[1 - i].z), `${foe} ${t}`).toBeLessThan(0.5)
          expect(a.units[i].hp, `${foe} ${t}`).toBeCloseTo(c.units[1 - i].hp, 6)
          expect(a.units[i].energy, `${foe} ${t}`).toBeCloseTo(c.units[1 - i].energy, 6)
        }
      }
      expect(c.over).toBe(a.over)
      if (a.winner !== null) expect(c.winner).toBe(1 - a.winner)
    }
    expect(used).toBeGreaterThan(3)
  })
})

describe('落ちてくる技', () => {
  it.each([0, 45, 90, 135, 180, 225, 270, 315])('%i度の方から落ちると、止まった相手を、来た向きへ押す', (from) => {
    const { move, gap } = own('ochizuki')
    for (const foe of ['hanekake', 'mochizuki', 'iwakura']) {
      const a = from / DEG
      const far = gap + d.forms.ochizuki.radius + d.forms[foe].radius
      // 相手を原点に置く。戦場の端に着地しないように
      const b = new Battle(d, [{ team: 0, formId: 'ochizuki', x: Math.cos(a) * far, z: Math.sin(a) * far }, { team: 1, formId: foe, x: 0, z: 0 }])
      strike(b, 'ochizuki', d.moves[move].windup + 30)
      const t = b.units[1]
      expect(b.hits.map((h) => h.moveId)).toEqual([move])
      expect(went(t, { x: 0, z: 0 }), foe).toBeGreaterThan(20)
      expect(Math.abs(angleDiff(a + Math.PI, Math.atan2(t.z, t.x))) * DEG, foe).toBeLessThan(5)
    }
  })
})

describe('決着の後', () => {
  it.each(OWN)('$name が大技のどこで勝っても、もう何も始まらず、当たらない', ({ id, m, gap }) => {
    const end = m.windup + (m.delay ?? 0) + m.active + m.recovery + 170 // 置いた物が撃ち終わるまで
    for (const loser of [0, 1]) {
      for (let at = 1; at < end; at += 5) {
        const b = duel(d, id, 'togegaki', gap)
        b.units[1].hp = b.units[1].maxHp = 999
        strike(b, id, at)
        b.units[loser].hp = 0
        b.step([])
        expect([b.over, b.winner]).toEqual([true, 1 - loser])
        const late: string[] = []
        for (let t = 0; t < 60; t++) {
          b.step(b.units.map(() => press({ normal: t % 9 === 0, big: t % 9 === 3, dodge: t % 9 === 6, mx: 1 })))
          late.push(...b.events.map((e) => e.type).filter((e) => ['place', 'moveStart', 'shoot', 'hit'].includes(e)))
        }
        expect(late, `${at}ティック目`).toEqual([])
      }
    }
  })
})

describe('縛り', () => {
  const HOLDERS = OWN.filter((o) => o.m.hold)
  it('縛る技は、どれも上限を守る', () => {
    expect(HOLDERS).toHaveLength(3)
    for (const f of Object.values(d.forms)) {
      for (const b of BANDS) {
        const m = f.moves[b].big ? d.moves[f.moves[b].big] : null
        if (m?.hold) expect(m.hold, m.name).toBeLessThanOrEqual(fairHold(d, f, m))
      }
    }
  })
  it.each(HOLDERS)('$name に縛られている間は、歩けず、回避も体ごと動く大技も出ない。通常技は出せる', ({ id, m, gap }) => {
    const b = duel(d, id, 'hanekake', gap)
    const u = b.units[1]
    u.hp = u.maxHp = 999
    strike(b, id, 1)
    while (!(u.held > 0 && u.action.type === 'idle') && b.tick < 200) b.step([])
    const at = { x: u.x, z: u.z }
    const denied = (p: Partial<Input>): string[] => {
      u.band = 'near'
      b.step([NO_INPUT, press({ mx: 1, ...p })])
      return b.events.flatMap((e) => (e.type === 'denied' ? [`${e.button} ${e.reason}`] : []))
    }
    expect(denied({ dodge: true })).toEqual(['dodge held'])
    expect(denied({ big: true })).toEqual(['big held']) // 羽駆けは、相手のまわりを駆ける
    expect(denied({ normal: true })).toEqual([])
    expect(startMove(b, 1)).toBe('scratch')
    expect(went(u, at)).toBeLessThan(0.1)
    // 縛りの長さは、技に書いたとおり。解けたら、また動ける
    while (b.tick < 260) b.step([])
    expect([u.held, u.holdGuard > d.rules.holdGuard - m.hold! - 150]).toEqual([0, true])
    expect(denied({ dodge: true })).toEqual([])
  })
  it.each(HOLDERS)('$name が当て続けても、解けた後しばらくは縛られない', ({ id, m, gap }) => {
    const b = duel(d, id, 'mochizuki', gap)
    const [me, foe] = b.units
    const spans: { from: number; to: number }[] = []
    for (let t = 0; t < 900; t++) {
      fill(b)
      if (me.action.type === 'idle') { // 当て終わるたびに、元の間合いからやり直す
        me.band = own(id).band
        foe.x = me.x + d.forms[id].radius + d.forms.mochizuki.radius + gap
        foe.z = me.z
      }
      b.step([press({ big: true })])
      if (b.events.some((e) => e.type === 'hold')) spans.push({ from: t, to: t })
      if (foe.held > 0) spans[spans.length - 1].to = t
    }
    expect(b.hits.length).toBeGreaterThan(5)
    expect(spans.length).toBeGreaterThan(1)
    for (const s of spans) expect(s.to - s.from).toBeLessThanOrEqual(m.hold! + b.hits.length * m.hitstop)
    for (let i = 1; i < spans.length; i++) expect(spans[i].from - spans[i - 1].to).toBeGreaterThan(d.rules.holdGuard)
  })
  it.each(HOLDERS)('$name に縛られた後、すぐ次の大技が来ても、解けてから避けられる', ({ id, band, gap }) => {
    for (const foe of Object.keys(d.forms)) {
      const b = duel(d, id, foe, gap)
      const [me, t] = b.units
      let free = -1
      let hit = Infinity
      strike(b, id, 1)
      for (let i = 0; i < 300 && hit === Infinity; i++) {
        t.hp = t.maxHp
        me.energy = 100
        b.step([press({ big: b.hits.length > 0 })])
        if (b.hits.length > 0 && t.held === 0 && free < 0) free = b.tick
        if (free >= 0 && b.hits.length > 1) hit = b.tick
      }
      expect(b.hits[0].moveId).toBe(d.forms[id].moves[band].big)
      expect(hit - free, foe).toBeGreaterThanOrEqual(18)
    }
  })
  it('縮む輪からは、撃った側に空いた切れ目へ歩けば、見てからでも出られる。ほかの向きへ歩いても出られない', () => {
    const { move, gap } = own('tsukinowa')
    const caught = (foe: string, walk: Partial<Input>): boolean => {
      const b = duel(d, 'tsukinowa', foe, gap)
      strike(b, 'tsukinowa', b.totalTicks(d.moves[move]) + d.moves[move].active, (t) => (t >= d.ai.standard.reaction ? walk : {}))
      return b.hits.length > 0
    }
    // 石は体が大きく、輪の外まで歩けない。代わりに、動かずに踏ん張れる
    for (const [foe, f] of Object.entries(d.forms)) {
      expect(caught(foe, {}), foe).toBe(true)
      for (const walk of [{ mx: 1 }, { mz: 1 }, { mz: -1 }]) expect(caught(foe, walk), foe).toBe(true)
      if (f.size !== 'huge') expect(caught(foe, { mx: -1 }), foe).toBe(false)
    }
  })
})

describe('場に残る物', () => {
  /** 月の粒を、間に物を置いて撃つ。owner はその物を置いた側 */
  const shot = (kind: string, owner: number): { blocked: boolean; hit: boolean } => {
    const b = duel(d, 'mochizuki', 'mochizuki', 90)
    put(b, kind, owner, 0, 0)
    b.units[0].band = 'mid'
    b.step([press({ normal: true })])
    let blocked = false
    for (let t = 0; t < 60; t++) { b.step([]); blocked ||= b.events.some((e) => e.type === 'block') }
    return { blocked, hit: b.hits.length > 0 }
  }
  it.each([['rock', true, true], ['thorns', false, true], ['bush', false, true], ['vine', false, false], ['flower', false, false], ['decoy', false, false]])('%s が弾を止めるか。置いた側 %s、相手 %s', (kind, mine, theirs) => {
    for (const [owner, stop] of [[0, mine], [1, theirs]] as const) expect(shot(kind, owner)).toEqual({ blocked: stop, hit: !stop })
  })
  it('岩は誰も通さず、いばらは相手だけを通さない。回避ではすり抜ける', () => {
    /** 右へ歩き続けて、物の向こうへ着けるか */
    const through = (kind: string, owner: number, dodge = false): boolean => {
      const b = new Battle(d, [{ team: 0, formId: 'mochizuki', x: -60, z: 0 }, { team: 1, formId: 'mochizuki', x: 150, z: 0 }])
      put(b, kind, owner, 0, 0)
      for (let t = 0; t < 70; t++) b.step([press({ mx: 1, dodge: dodge && t === 5 })])
      return b.units[0].x > 20
    }
    expect([through('rock', 0), through('rock', 1), through('rock', 1, true)]).toEqual([false, false, true])
    expect([through('thorns', 0), through('thorns', 1), through('thorns', 1, true)]).toEqual([true, false, true])
    expect(through('bush', 1)).toBe(true)
  })
  it('つると茂みの上では、相手だけが遅い', () => {
    const walk = (kind: string | null, owner: number): number => {
      const b = new Battle(d, [{ team: 0, formId: 'mochizuki', x: 0, z: 0 }, { team: 1, formId: 'mochizuki', x: 180, z: 0 }])
      if (kind) put(b, kind, owner, 0, 0)
      for (let t = 0; t < 12; t++) b.step([press({ mz: 1 })])
      return b.units[0].z
    }
    for (const kind of ['vine', 'bush']) {
      expect(walk(kind, 0)).toBe(walk(null, 0))
      expect(walk(kind, 1)).toBeLessThan(walk(null, 0) * 0.75)
    }
  })
  /** 右のイワクラが、自分のすぐ前にある物へ技を times 回出した後に、物が残っているか */
  const survives = (kind: string, owner: number, button: 'normal' | 'big', times = 1): boolean => {
    const b = new Battle(d, [{ team: 0, formId: 'hanekake', x: -200, z: 0 }, { team: 1, formId: 'iwakura', x: 60, z: 0 }])
    d.things[kind].life = 2000
    put(b, kind, owner, -14, 0)
    b.things[0].t = 1000 // 花は撃ち終えている。撃つと、右の技が止まってしまう
    for (let n = 0; n < times; n++) {
      fill(b)
      b.units[1].band = 'near'
      b.step([NO_INPUT, press({ [button]: true })])
      for (let t = 0; t < 110; t++) { b.units[0].x = -200; b.step([]) }
    }
    return b.things.length > 0
  }
  it.each(['rock', 'thorns', 'bush', 'flower'])('%s は、相手の大技が触れると1回で壊れる。置いた側の大技では壊れない', (kind) => {
    const life = d.things[kind].life
    expect(survives(kind, 0, 'big')).toBe(false)
    expect(survives(kind, 1, 'big')).toBe(true)
    d.things[kind].life = life
  })
  it('岩は通常技では削れない。いばらと花は2回、茂みは1回で壊れる', () => {
    const life = Object.fromEntries(Object.entries(d.things).map(([k, v]) => [k, v.life]))
    expect(survives('rock', 0, 'normal', 6)).toBe(true)
    for (const kind of ['thorns', 'flower']) expect([1, 2].map((n) => survives(kind, 0, 'normal', n)), kind).toEqual([true, false])
    expect(survives('bush', 0, 'normal')).toBe(false)
    for (const [k, v] of Object.entries(life)) d.things[k].life = v
  })
  it('同じ側の同じ物は、決めた数まで。超えたら古い物から消える', () => {
    for (const [id, kind] of [['ishifuri', 'rock'], ['togegaki', 'thorns'], ['yoibana', 'flower']]) {
      const b = duel(d, id, 'hanekake', own(id).gap)
      b.units[1].maxHp = 999
      const ids: number[] = []
      for (let n = 0; n < 4; n++) {
        fill(b)
        b.units[1].x = -b.units[1].x // 毎回ちがう所に出させる
        while (b.units[0].action.type !== 'idle') b.step([])
        strike(b, id, 75)
        ids.push(...b.things.filter((w) => w.kind === kind && !ids.includes(w.id)).map((w) => w.id))
        expect(b.things.filter((w) => w.kind === kind).length, id).toBeLessThanOrEqual(d.things[kind].max)
      }
      const left = b.things.filter((w) => w.kind === kind).map((w) => w.id)
      expect(ids.length, id).toBeGreaterThan(2)
      expect(left, id).toEqual(ids.slice(-left.length))
    }
  })
})

describe('置き土産', () => {
  const next = (first: string, second: string, foe: string): Battle => {
    const b = teamBattle(d, [first, second], [foe], own(first).gap)
    strike(b, first, own(first).m.windup + own(first).m.active + 2)
    expect(b.things).toHaveLength(1)
    b.units[1].hp = b.units[1].maxHp
    b.units[0].hp = 0
    return b
  }
  it('置いた側が倒れても、いばらは残り、次の味方だけが通れて、相手の弾を止める', () => {
    const b = next('togegaki', 'hanekake', 'mochizuki')
    while (b.units.length < 3 || b.units[2].action.type === 'enter') b.step([])
    const [, foe, ally] = b.units
    const w = b.things[0]
    expect([w.kind, w.ownerId, w.team]).toEqual(['thorns', 0, 0])
    // 壁をはさんで向かい合わせ、両側から壁へ歩かせる
    Object.assign(ally, { x: w.x - 30, z: w.z })
    Object.assign(foe, { x: w.x + 60, z: w.z, targetId: 2, band: 'mid', action: { type: 'idle' } })
    b.step([NO_INPUT, press({ normal: true })])
    let blocked = false
    for (let t = 0; t < 40; t++) { b.step([]); blocked ||= b.events.some((e) => e.type === 'block') }
    expect([blocked, ally.hp]).toEqual([true, ally.maxHp])
    for (let t = 0; t < 30; t++) b.step([NO_INPUT, press({ mx: -1 }), press({ mx: 1 })])
    expect(foe.x - w.x).toBeGreaterThanOrEqual(d.forms.mochizuki.radius + d.things.thorns.radius - 0.5)
    expect(ally.x).toBeGreaterThan(w.x)
  })
  it('置いた側が倒れても、花は撃ち続ける', () => {
    const b = next('yoibana', 'hanekake', 'mochizuki')
    let shots = 0
    for (let t = 0; t < 200; t++) { b.step([]); shots += b.events.filter((e) => e.type === 'shoot').length }
    expect(shots).toBe(d.things.flower.shoots!.times)
    expect(b.hits.filter((h) => h.to === 1)).toHaveLength(shots)
  })
})

describe('見切りとおとり', () => {
  it('続けて跳んでも、見切りで返る気力は、合わせて1回だけ', () => {
    for (const f of Object.values(d.forms)) f.stats.regen = 0
    const { m, gap } = own('hanekake')
    const cost = d.species.bug.dodge.cost
    let twice = 0
    for (let at = m.windup - 10; at < m.windup + m.active; at++) {
      const b = duel(d, 'hanekake', 'hanekake', gap)
      const foe = b.units[1]
      b.step([])
      foe.energy = 80
      let just = 0
      let jumps = 0
      // 端を背にさせ、2回とも、斬られる円の中から始めさせる
      strike(b, 'hanekake', 70, (t) => {
        just += b.events.filter((e) => e.type === 'evade' && e.just).length
        jumps += b.events.filter((e) => e.type === 'dodge').length
        return { dodge: t === at || t === at + 8, mx: t === at ? 1 : -1 }
      })
      if (jumps === 2 && just > 0) twice++
      expect(just).toBeLessThanOrEqual(1)
      expect(foe.energy).toBeCloseTo(80 - cost * jumps + cost * d.rules.just.refund * just, 6)
    }
    expect(twice).toBeGreaterThan(2)
    Object.assign(d, loadData())
  })
  it.each([['iwakura', 18], ['togegaki', 18], ['hanekake', 10.5], ['mochizuki', 21]])('%s が見切ると、回避に使った気力の4分の3(%d)が返る', (foe, back) => {
    for (const f of Object.values(d.forms)) f.stats.regen = 0
    const { m, gap } = own('kokemusu')
    const b = duel(d, 'kokemusu', foe, gap)
    b.units[1].energy = 60
    strike(b, 'kokemusu', m.windup + 30, (t) => ({ dodge: t === m.windup - 2 }))
    expect(b.hits).toEqual([])
    expect(b.units[1].energy).toBeCloseTo(60 - d.species[d.forms[foe].main].dodge.cost + back, 6)
    Object.assign(d, loadData())
  })
  it('おとりに引きつけられるのは、狙っていた相手だけ。その後しばらくは、次のおとりに引きつけられない', () => {
    const { m, gap } = own('otoribi')
    const b = duel(d, 'otoribi', 'mochizuki', gap)
    const [me, foe] = b.units
    /** おとりを置かせ、相手がおとりの方を見るか */
    const lured = (): boolean => {
      fill(b)
      while (me.action.type !== 'idle') b.step([])
      me.x = foe.x - gap - 21
      me.z = foe.z
      strike(b, 'otoribi', m.slip!.at + m.slip!.ticks + 2) // 本体は、もう背後に居る
      const w = b.things.find((v) => v.kind === 'decoy')!
      const aim = b.aimAt(foe)!
      return Math.hypot(aim.x - w.x, aim.z - w.z) < 0.01
    }
    expect(lured()).toBe(true)
    const from = b.tick
    expect(lured()).toBe(false)
    while (b.tick - from <= d.rules.lureGuard) b.step([])
    expect(lured()).toBe(true)
  })
})

describe('回避のちがい', () => {
  /** 2人目に回避させる。1人目は左に居る */
  const jump = (id: string, way: Partial<Input>, ticks = 30, again = -1): Battle => {
    const b = new Battle(d, [{ team: 0, formId: 'mochizuki', x: -60, z: 0 }, { team: 1, formId: id, x: 0, z: 0 }])
    for (let t = 0; t < ticks; t++) b.step([NO_INPUT, press({ ...way, mx: t === 0 || t === again ? way.mx ?? 0 : 0, mz: t === 0 || t === again ? way.mz ?? 0 : 0, dodge: t === 0 || t === again })])
    return b
  }
  it('草は、どちらへ倒しても相手に近づかず、元の場所に茂みが残る', () => {
    const { distance } = d.species.grass.dodge
    for (let a = 0; a < 360; a += 15) {
      const b = jump('togegaki', { mx: Math.cos(a / DEG), mz: Math.sin(a / DEG) })
      const u = b.units[1]
      expect(u.x, `${a}度`).toBeGreaterThan(-0.5)
      expect(went(u, { x: 0, z: 0 }), `${a}度`).toBeCloseTo(distance, 0)
      // 前へ倒した分は横へ逃げる。左右は倒した側のまま
      if (Math.abs(Math.sin(a / DEG)) > 0.5) expect(Math.sign(u.z), `${a}度`).toBe(Math.sign(Math.sin(a / DEG)))
      expect(b.things.map((w) => [w.kind, w.x, w.z])).toEqual([['bush', 0, 0]])
    }
    const back = jump('togegaki', { mx: -1 }).units[1]
    expect([back.x, back.z].map(Math.round)).toEqual([distance, 0]) // 真っすぐ前は、真後ろへ
  })
  it('虫は、跳んでいる間に押せば、すきまなく2回目が出る。3回目は、着いて長めに休むまで出ない', () => {
    const g = d.species.bug.dodge
    for (let again = 2; again < g.ticks + 3; again++) {
      const b = new Battle(d, [{ team: 0, formId: 'mochizuki', x: -60, z: 0 }, { team: 1, formId: 'hanekake', x: 0, z: 0 }])
      for (let t = 0; t < Math.max(again, g.ticks) + g.ticks + 2; t++) b.step([NO_INPUT, press({ mz: 1, dodge: t === 0 || t === again })])
      expect(b.units[1].z, `${again}`).toBeCloseTo(g.distance * 2, 0)
    }
    const b = new Battle(d, [{ team: 0, formId: 'mochizuki', x: -60, z: 0 }, { team: 1, formId: 'hanekake', x: 0, z: -100 }])
    const at: number[] = []
    for (let t = 0; t < 60; t++) { b.step([NO_INPUT, press({ dodge: true, mz: 1 })]); if (b.events.some((e) => e.type === 'dodge')) at.push(t) }
    expect(at[1] - at[0]).toBe(g.ticks)
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(g.ticks + g.tired!)
    // 続けて跳べない型は、着いた後の隙が終わるまで出ない
    const o = jump('mochizuki', { mz: 1 }, 20, 8)
    expect(o.units[1].action).toMatchObject({ type: 'dodge', n: 1 })
  })
  it('石は動かずに踏ん張る。傷が減り、ひるまず、押されず、引き寄せられず、縛られない', () => {
    for (const { id, m, gap } of OWN.filter((o) => ['iwakura', 'kokemusu', 'ochizuki', 'itomaki'].includes(o.id))) {
      const run = (brace: boolean): Battle => {
        const b = duel(d, id, 'iwakura', gap)
        strike(b, id, m.windup + 21, (t) => ({ dodge: brace && t === m.windup - 14 })) // 当たって止まる間を入れて、踏ん張りが終わる前まで
        return b
      }
      const [open, braced] = [run(false), run(true)]
      const [p, q] = [open.units[1], braced.units[1]]
      expect(q.maxHp - q.hp, id).toBeCloseTo((p.maxHp - p.hp) * d.species.stone.dodge.guard!, 6)
      const start = duel(d, id, 'iwakura', gap).units[1]
      expect([q.held, q.action.type === 'stun', went(q, start) < 0.01], id).toEqual([0, false, true])
      expect([p.held > 0, went(p, start) > 5].includes(true), id).toBe(true)
    }
  })
  it('月は、消えている間ずっと当たらず、体もすり抜け、現れた所で少し止まる', () => {
    const g = d.species.moon.dodge
    const b = jump('mochizuki', { mx: -1 }, 1)
    const u = b.units[1]
    for (let t = 1; t < g.ticks; t++) { expect(b.invulnerable(u)).toBe(true); b.step([]) }
    for (let t = 0; t < g.recovery - 1; t++) { b.step([NO_INPUT, press({ mx: 1, normal: true })]); expect([b.invulnerable(u), u.action.type]).toEqual([false, 'dodge']) }
    expect(u.x).toBeCloseTo(-g.distance, 0) // 相手の体の向こうへ出る
  })
})

describe('サブの特性', () => {
  /** 通常技を1回出させる */
  const poke = (id: string, band: 'near' | 'far', gap: number): Battle => {
    const b = duel(d, id, 'mochizuki', gap)
    b.units[0].band = band
    b.step([press({ normal: true })])
    return b
  }
  it('石は、押す距離が伸びる。飛ぶ技では少しだけ', () => {
    const push = (id: string, band: 'near' | 'far'): number => {
      const b = poke(id, band, band === 'near' ? 5 : 90)
      const from = { ...b.units[1] }
      for (let t = 0; t < 70; t++) b.step([])
      expect(b.hits).toHaveLength(1)
      return went(b.units[1], from)
    }
    const { body, shot } = d.species.stone.trait.push!
    expect(push('kachiage', 'near') - push('hanekake', 'near')).toBeCloseTo(body, 0)
    expect(push('kachiage', 'far') - push('hanekake', 'far')).toBeCloseTo(shot, 0)
  })
  it('草は、当てた相手の足元につるを残す', () => {
    const b = poke('itomaki', 'near', 2)
    for (let t = 0; t < 20; t++) b.step([])
    expect(b.things.map((w) => [w.kind, w.team])).toEqual([['vine', 0]])
  })
  it('虫は、当てると隙が縮み、少しの間すばやく歩ける。外すと変わらない', () => {
    const busy = (gap: number): { ticks: number; rush: number } => {
      const b = poke('tsurubane', 'near', gap)
      let ticks = 1
      while (b.units[0].action.type !== 'idle') { b.step([]); ticks++ }
      return { ticks: ticks - (b.hits.length ? b.move(d.forms.tsurubane.moves.near.normal).hitstop : 0), rush: b.units[0].rush }
    }
    const m = d.moves[d.forms.tsurubane.moves.near.normal]
    expect(busy(5).rush).toBeGreaterThan(0)
    expect(busy(150)).toEqual({ ticks: busy(5).ticks + m.recovery - Math.ceil(m.recovery * d.species.bug.trait.quick!.recovery), rush: 0 })
  })
  it('月は、少し遅れて、1段遠くに続きが出る。同じ技なので、2回はひるまない', () => {
    const m = d.moves[d.forms.otoribi.moves.near.normal]
    const e = d.species.moon.trait.echo!
    const reach = gapRange(m, d.forms.otoribi.radius).max
    const b = poke('otoribi', 'near', reach + e.step / 2)
    for (let t = 0; t < 60; t++) b.step([])
    expect(b.hits.map((h) => h.tick)).toEqual([m.windup + e.delay + 1])
    expect(b.hits[0].damage).toBeCloseTo(m.power * d.forms.otoribi.stats.power * d.rules.energy.maxMult * e.power, 6)
  })
})
