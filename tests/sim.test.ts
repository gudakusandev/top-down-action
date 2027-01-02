import { describe, expect, it } from 'vitest'
import { Battle } from '../src/sim/battle.ts'
import { canAdd, duel, fullTeams, orders, randomTeam, swarmBattle, teamBattle, teamCost } from '../src/sim/teams.ts'
import { checkData, gapRange, loadData, longestReach, nextBand, trueReach } from '../src/sim/data.ts'
import { distToShape } from '../src/sim/shapes.ts'
import { Ai } from '../src/sim/ai.ts'
import { openShare, widestHole } from '../src/sim/block.ts'
import { makeRng } from '../src/sim/math.ts'
import { runDuel, runSwarm, runTeams } from '../src/sim/run.ts'
import { Crew, Swarm } from '../src/sim/squad.ts'
import { type AiProfile, BANDS, type Input, NO_INPUT } from '../src/sim/types.ts'

const press = (p: Partial<Input>): Input => ({ ...NO_INPUT, ...p })
const startMove = (b: Battle): string | undefined => {
  const e = b.events.find((x) => x.type === 'moveStart' && x.unit === 0)
  return e?.type === 'moveStart' ? e.moveId : undefined
}
/** 相手を、縁から縁で gap の位置に置く */
function place(b: Battle, gap: number): void {
  const [a, t] = b.units
  a.x = -60
  a.z = t.z = 0
  t.x = a.x + b.form(a).radius + b.form(t).radius + gap
}

describe('データ', () => {
  it('書き間違いがない', () => expect(checkData(loadData())).toEqual([]))
  it('大技は通常技より予備動作が大きく、同じコストの相手の体力の約半分を奪う', () => {
    const d = loadData()
    for (const f of Object.values(d.forms)) {
      const same = Object.values(d.forms).filter((o) => o.cost === f.cost)
      for (const s of Object.values(f.moves)) {
        if (!s.big) continue
        const m = d.moves[s.big]
        expect(m.windup, m.name).toBeGreaterThan(d.moves[s.normal].windup * 1.8)
        for (const o of same) {
          expect(m.power / o.stats.hp, m.name).toBeGreaterThan(0.33)
          expect(m.power / o.stats.hp, m.name).toBeLessThan(0.55)
        }
      }
    }
  })
  it('大きいほどコストが高く、体も大きい。同じ大きさは同じコスト', () => {
    const d = loadData()
    const of = (size: string) => Object.values(d.forms).filter((f) => f.size === size)
    const [s, m, h] = ['small', 'medium', 'huge'].map(of)
    for (const g of [s, m, h]) expect(new Set(g.map((f) => f.cost)).size).toBe(1)
    expect(s[0].cost).toBeLessThan(m[0].cost)
    expect(m[0].cost).toBeLessThan(h[0].cost)
    expect(Math.max(...s.map((f) => f.radius))).toBeLessThan(Math.min(...m.map((f) => f.radius)))
    expect(Math.max(...m.map((f) => f.radius))).toBeLessThan(Math.min(...h.map((f) => f.radius)))
  })
})

describe('切り返し', () => {
  const d = loadData()
  it('どの大技も、ひるみが解けてすぐ押せば、次にひるむ前に範囲が固まる', () => {
    for (const m of Object.values(d.moves).filter((x) => x.kind === 'big')) expect(m.windup - m.aimLock).toBeLessThan(d.rules.stagger.guardTicks)
  })
  /** 右が連打し、左は殴られた後に1度だけ大技を押す。wait は、ひるみが解けてから押すまでの遅れ */
  const reply = (wait: number): { big: boolean; landed: boolean; stopped: boolean } => {
    const b = duel(d, 'test_near', 'test_near')
    place(b, 20)
    let free = -1
    let reeled = false
    const r = { big: false, landed: false, stopped: false }
    while (b.tick < 200 && !r.landed && !r.stopped) {
      const a = b.units[0].action
      if (r.big && a.type === 'stun') r.stopped = true
      if (a.type === 'stun') reeled = true
      else if (reeled && free < 0) free = b.tick
      b.step([press({ big: free >= 0 && b.tick === free + wait }), press({ normal: true })])
      if (startMove(b) === 'slam') r.big = true
      if (b.hits.some((h) => h.moveId === 'slam')) r.landed = true
    }
    return r
  }
  it('連打されていても、殴られた直後に押した大技は当たる', () => expect(reply(0)).toEqual({ big: true, landed: true, stopped: false }))
  it('遅れて押した大技は、次の一発で止められる', () => expect(reply(12)).toEqual({ big: true, landed: false, stopped: true }))
  it('敵のAIも同じ切り返しを使う。使わない設定なら、連打に負ける', () => {
    const wins = (counter: number): number => {
      const e = { ...d, ai: { ...d.ai, standard: { ...d.ai.standard, counter } } }
      let n = 0
      for (let i = 0; i < 20; i++) if (runDuel(e, { form: 'test_near', ai: 'mash_in' }, { form: 'test_near', ai: 'standard' }, i).winner === 0) n++
      return n
    }
    expect(wins(d.ai.standard.counter)).toBeLessThanOrEqual(7)
    expect(wins(0)).toBeGreaterThanOrEqual(10)
  })
})

describe('敵の考え方', () => {
  const d = loadData()
  // 仕組みの確認なので、強さの調整で結果が変わらないよう、値を固定する
  Object.assign(d.ai.standard, {
    reaction: 15, reflex: 15, dodgeSkill: 0.3, interval: [8, 26], normalEnergy: 0.35, hold: 0.9, bigEnergy: 0.62, bigChance: 0.1, counter: 0.7, calm: 1, follow: 1, vary: 1, wary: 0.15, habit: 0.4,
    risk: 0.7, restBelow: 0.2, strafe: 1.1, dashIn: 0.1, dashOut: 0.3,
  } satisfies Partial<AiProfile>)
  /** 1人目がAI。2人目は動きを手で決める */
  const scene = (form: string, foe: string, gap: number, ai = 'standard', seed = 3): { b: Battle; brain: Ai } => {
    const b = duel(d, form, foe)
    place(b, gap)
    return { b, brain: new Ai(d.ai[ai], seed) }
  }
  /** この1コマだけ、1人に大技を押させる */
  const slam = (b: Battle, id = 1): Input[] => b.units.map((u) => press({ big: u.id === id }))
  const set = (b: Battle, action: Battle['units'][0]['action']): Input[] => { b.units[1].action = action; return [] }
  const none = (): Input[] => []
  it.each<[string, string, number, number, (b: Battle) => Input[], (b: Battle) => Input[]]>([
    ['相手が構え始めた', 'test_far', 20, 0, none, (b) => slam(b)],
    ['相手が構えをやめた', 'test_far', 20, 100, (b) => slam(b), (b) => set(b, { type: 'idle' })],
    ['相手が構えの向きを変えた', 'test_far', 20, 100, (b) => slam(b), (b) => { b.units[1].facing += Math.PI; return [] }],
    ['相手がひるんだ', 'test_near', 20, 100, none, (b) => set(b, { type: 'stun', t: 0, ticks: 60 })],
    ['相手の気力が減った', 'test_near', 60, 100, none, (b) => { b.units[1].energy = 5; return [] }],
    ['弾が飛んできた', 'test_near', 120, 0, none, (b) => { b.shots.push({ id: 99, moveId: 'pebble', ownerId: 1, team: 1, x: b.units[1].x, z: 0, px: b.units[1].x, pz: 0, dx: -1, dz: 0, left: 200, age: 0, mult: 1 }); return [] }],
    ['自分の技が当たった', 'test_near', 60, 100, none, (b) => { b.hits.push({ tick: b.tick, from: 0, to: 1, moveId: 'sweep', damage: 1 }); return [] }],
  ])('%sとき、反応の遅れの間は動きが変わらない', (_, form, gap, energy, before, change) => {
    const at = 30
    const late: number[] = []
    for (let seed = 0; seed < 60; seed++) {
      // 位置は今のものが見えるので、その場で動かない相手で確かめる
      const run = (changes: boolean): string[] => {
        const b = duel(d, form, 'test_near')
        place(b, gap)
        const brain = new Ai({ ...d.ai.standard, bigChance: 0.6, dodgeSkill: 0.6 }, seed)
        const log: string[] = []
        for (let t = 0; t < 60; t++) {
          b.units[0].energy = energy
          log.push(JSON.stringify(brain.think(b, b.units[0])))
          b.step(t === at - 12 ? before(b) : t === at && changes ? change(b) : [])
        }
        return log
      }
      const calm = run(false)
      const first = run(true).findIndex((v, i) => v !== calm[i])
      if (first >= 0) late.push(first - at)
    }
    expect(late.length).toBeGreaterThan(5)
    expect(Math.min(...late)).toBeGreaterThan(d.ai.standard.reaction)
  })
  it('狙っていない相手の構えや気力の変化にも、反応の遅れより早くは気づかない', () => {
    /** 18コマ目に、まだ狙っていない方の相手が変わる。20コマ目に、狙いをそちらへ移す */
    const first = (at: number, mine: number, theirs: number, seed: number): string[] => {
      const b = new Battle(d, [{ team: 0, formId: 'test_far', x: 0, z: 0 }, { team: 1, formId: 'test_near', x: 150, z: 0 }, { team: 1, formId: 'test_near', x: -48, z: 0 }])
      const brain = new Ai({ ...d.ai.standard, dodgeSkill: 1 }, seed)
      const log: string[] = []
      for (let t = 0; t < 40; t++) {
        b.units[0].energy = mine
        b.units[2].energy = t < 18 ? 100 : theirs
        b.units[0].targetId = t < 20 ? 1 : 2
        log.push(JSON.stringify(brain.think(b, b.units[0])))
        b.step(t === at ? slam(b, 2) : [])
      }
      return log
    }
    const gone = (a: string[], c: string[]): number => { const i = a.findIndex((v, k) => v !== c[k]); return i < 0 ? 99 : i }
    const seen = []
    for (let seed = 0; seed < 40; seed++) {
      seen.push(gone(first(18, 0, 100, seed), first(-1, 0, 100, seed)))
      seen.push(gone(first(-1, 100, 10, seed), first(-1, 100, 100, seed)))
    }
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(18 + d.ai.standard.reaction)
  })
  it('殴られてから切り返すまでに、反応の遅れを挟む', () => {
    for (const [me, foe, gap, level] of [['test_near', 'test_far', 70, 'standard'], ['test_far', 'test_near', 10, 'standard'], ['test_far', 'test_near', 10, 'easy'], ['test_near', 'test_near', 10, 'easy']] as const) {
      const profile = { ...d.ai[level], counter: 1 }
      let fastest = Infinity
      for (let seed = 0; seed < 40; seed++) {
        const b = duel(d, me, foe, gap)
        const brain = new Ai(profile, seed)
        let hurt = -1
        let last: unknown = null
        for (let t = 0; t < 600 && b.winner === null; t++) {
          b.step([brain.think(b, b.units[0]), press({ mx: me === 'test_far' ? -1 : 0, normal: b.tick % 15 === 0 })])
          const start = startMove(b)
          if (start && hurt >= 0) { fastest = Math.min(fastest, b.tick - hurt); hurt = -1 }
          const a = b.units[0].action
          if (a.type === 'stun' && a !== last) hurt = b.tick
          last = a
        }
      }
      expect(fastest, `${me} ${level}`).toBeGreaterThanOrEqual(profile.reflex)
      expect(fastest).toBeLessThan(Infinity)
    }
  })
  it('同じ大技をくり返すほど、よけられやすくなる', () => {
    const taken = [0, 0]
    for (let seed = 0; seed < 60; seed++) {
      const { b, brain } = scene('test_near', 'test_near', 5, 'standard', seed)
      b.step([])
      for (let n = 0; n < 5; n++) {
        place(b, 5)
        b.units.forEach((u) => { u.energy = 100; u.hp = 999; u.action = { type: 'idle' }; u.staggerGuard = u.kx = u.kz = 0 })
        const from = b.hits.length
        for (let t = 0; t < 70; t++) {
          const own = brain.think(b, b.units[0])
          b.step([{ ...own, normal: false, big: false }, press({ big: t === 0 })])
        }
        if (n === 0 || n === 4) taken[n && 1] += b.hits.slice(from).filter((h) => h.to === 0).length
      }
    }
    expect(taken[1]).toBeLessThan(taken[0] * 0.6)
  })
  it('別の相手の大技には、慣れを持ち越さない', () => {
    /** 先に1番の大技を practice 回見てから、last 番の大技が当たった回数 */
    const hits = (practice: number, last = 2): number => {
      let n = 0
      for (let seed = 0; seed < 240; seed++) {
        const b = new Battle(d, [{ team: 0, formId: 'test_near', x: 0, z: 0 }, { team: 1, formId: 'test_near', x: 32, z: 0 }, { team: 1, formId: 'test_near', x: -32, z: 0 }])
        const brain = new Ai({ ...d.ai.standard, habit: 0.6, dodgeSkill: 0.1, wary: 0 }, seed)
        for (let k = 0; k <= practice; k++) {
          const id = k < practice ? 1 : last
          const from = b.hits.length
          b.units.forEach((u, i) => { u.energy = 100; u.hp = 999; u.x = [0, 32, -32][i]; u.z = 0; u.action = { type: 'idle' }; u.staggerGuard = u.kx = u.kz = 0 })
          for (let t = 0; t < 70; t++) {
            b.units[0].targetId = id
            const own = brain.think(b, b.units[0])
            b.step(b.units.map((u) => (u.id === 0 ? { ...own, normal: false, big: false } : press({ big: u.id === id && t === 20 }))))
          }
          if (k === practice && b.hits.slice(from).some((h) => h.from === last && h.to === 0)) n++
        }
      }
      return n
    }
    const other = hits(3)
    expect(other).toBeGreaterThan(hits(0) * 0.7)
    expect(other).toBeGreaterThan(hits(3, 1) * 2)
  })
  it('苦手な近さに入られたら抜け出す。壁ぎわでも抜け、遠くが苦手な型は逆へ逃げない', () => {
    const dodges = (form: string, gap: number, wall: boolean): number => {
      let n = 0
      for (let seed = 0; seed < 20; seed++) {
        const b = duel(d, form, 'test_near')
        place(b, gap)
        if (wall) { const k = -(d.rules.arenaRadius - b.form(b.units[0]).radius) - b.units[0].x; b.units.forEach((u) => { u.x += k }) }
        const brain = new Ai({ ...d.ai.standard, dashOut: 1, dashIn: 0, restBelow: 0.6 }, seed)
        for (let t = 0; t < 40; t++) {
          b.units[0].energy = d.rules.dodge.cost * 2 + 2
          const own = brain.think(b, b.units[0])
          if (own.dodge) { n++; break }
          b.step([own, NO_INPUT])
        }
      }
      return n
    }
    expect(dodges('test_far', 15, false)).toBeGreaterThan(15)
    expect(dodges('test_far', 15, true)).toBeGreaterThan(15)
    expect(dodges('test_near', 140, false)).toBe(0)
  })
  /** 相手の通常技を1発受けたのと同じ状態。walk は相手の歩き方 */
  const punched = (form: string, foe: string, gap: number, walk: Partial<Input>, seed: number, profile: Partial<AiProfile> = {}): { b: Battle; brain: Ai } => {
    const b = duel(d, form, foe)
    const brain = new Ai({ ...d.ai.standard, ...profile }, seed)
    place(b, gap)
    for (let t = 0; t < 40; t++) { brain.think(b, b.units[0]); b.step([NO_INPUT, press(walk)]) }
    const g = b.gap(b.units[0], b.units[1])
    if (Math.abs(g - gap) > 30) b.units[1].x += gap - g
    const hit = b.currentMoves(b.units[1]).normal
    b.units[0].action = { type: 'stun', t: 0, ticks: d.moves[hit].stun }
    b.units[0].freeze = d.moves[hit].hitstop
    b.hits.push({ tick: b.tick, from: 1, to: 0, moveId: hit, damage: 1 })
    return { b, brain }
  }
  /** ひるみが解けた直後に何を押すか */
  const answer = (form: string, foe: string, gap: number, walk: Partial<Input>): string => {
    const tally: Record<string, number> = {}
    for (let seed = 0; seed < 20; seed++) {
      const { b, brain } = punched(form, foe, gap, walk, seed)
      let did = 'none'
      for (let t = 0; t < 40 && did === 'none'; t++) { b.step([brain.think(b, b.units[0]), press(walk)]); did = startMove(b) ?? 'none' }
      tally[did] = (tally[did] ?? 0) + 1
    }
    return Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0]
  }
  it('殴られた直後は、届く大技で切り返す', () => {
    expect(answer('test_near', 'test_near', 10, {})).toBe('slam')
    expect(answer('test_far', 'test_far', 70, {})).toBe('pillar')
    expect(answer('test_far', 'test_far', 110, {})).toBe('ray')
  })
  it('踏み込んで円の外へ抜けられる相手には、光の柱で切り返さない', () => expect(answer('test_far', 'test_near', 70, {})).toBe('spark_shot'))
  it('横に歩いて抜けられる相手には、細い光線で切り返さない', () => expect(answer('test_far', 'test_far', 110, { mz: 1 })).not.toBe('ray'))
  it('切り返す間合いは、毎回同じではない', () => {
    const times = (vary: number): number => {
      const at = new Set<number>()
      for (let seed = 0; seed < 30; seed++) {
        const { b, brain } = punched('test_near', 'test_near', 10, {}, seed, { counter: 1, vary, bigChance: 0, dodgeSkill: 0, habit: 0 })
        for (let t = 0; t < 40; t++) { b.step([brain.think(b, b.units[0]), NO_INPUT]); if (startMove(b)) { at.add(t); break } }
      }
      return at.size
    }
    expect(times(0)).toBe(1)
    expect(times(1)).toBeGreaterThan(3)
  })
  it('攻め続けてくる相手にはよく切り返し、たまに殴ってくるだけの相手には、あまり切り返さない', () => {
    /** 相手が every ティックに1回だけ通常技を出すとき、10秒で大技を返した回数 */
    const replies = (every: number, calm: number): number => {
      let n = 0
      for (let seed = 0; seed < 30; seed++) {
        const { b } = scene('test_near', 'test_near', 10)
        const brain = new Ai({ ...d.ai.standard, counter: 1, calm, bigChance: 0, normalEnergy: 2, hold: 0, dodgeSkill: 0, wary: 0, dashOut: 0 }, seed)
        for (let t = 0; t < 600; t++) {
          b.units.forEach((u) => { u.hp = 999; u.energy = 100 })
          if (t % 70 === 0) place(b, 10)
          b.step([brain.think(b, b.units[0]), press({ normal: t % every === 0 })])
          if (startMove(b) === 'slam') n++
        }
      }
      return n / 30
    }
    expect(replies(70, 1)).toBeGreaterThan(3)
    expect(replies(70, 0)).toBeLessThan(replies(70, 1) * 0.25)
    expect(replies(18, 0)).toBeGreaterThan(3)
  })
  it('殴られた後でも、よけると決めた大技が来ていれば、切り返さずによける', () => {
    const swung = (dodgeSkill: number): number => {
      let n = 0
      for (let seed = 0; seed < 30; seed++) {
        const { b, brain } = punched('test_near', 'test_near', 10, {}, seed, { counter: 1, vary: 0, dodgeSkill })
        for (let t = 0; t < 45; t++) { b.step([brain.think(b, b.units[0]), press({ big: t === 0 })]); if (startMove(b)) { n++; break } }
      }
      return n
    }
    expect(swung(0)).toBeGreaterThan(20)
    expect(swung(1)).toBeLessThan(6)
  })
  it('自分の技が当たったら、間を置かずに続ける', () => {
    const second = (follow: number): number => {
      let sum = 0
      for (let seed = 0; seed < 40; seed++) {
        const { b } = scene('test_near', 'test_near', 5)
        const quick = new Ai({ ...d.ai.standard, follow, interval: [50, 50], bigChance: 0, counter: 0 }, seed)
        const starts: number[] = []
        for (let t = 0; t < 240 && starts.length < 2; t++) { b.step([quick.think(b, b.units[0]), NO_INPUT]); if (startMove(b)) starts.push(t) }
        sum += (starts[1] ?? 240) - starts[0]
      }
      return sum / 40
    }
    expect(second(1)).toBeLessThan(second(0) - 15)
  })
  it('大技への慣れは、しばらくたつと消える', () => {
    const taken = (rest: number): number => {
      let n = 0
      for (let seed = 0; seed < 60; seed++) {
        const { b } = scene('test_near', 'test_near', 5)
        const brain = new Ai({ ...d.ai.standard, habit: 0.6, dodgeSkill: 0.1, wary: 0 }, seed)
        for (let k = 0; k < 4; k++) {
          const idle = k === 3 ? rest : 0
          for (let t = -idle; t < 70; t++) {
            if (t === 0) { place(b, 5); b.units.forEach((u) => { u.energy = 100; u.hp = 999; u.action = { type: 'idle' }; u.staggerGuard = u.kx = u.kz = 0 }) }
            const own = brain.think(b, b.units[0])
            const from = b.hits.length
            b.step([{ ...own, normal: false, big: false }, press({ big: t === 0 })])
            if (k === 3 && b.hits.slice(from).some((h) => h.to === 0)) n++
          }
        }
      }
      return n
    }
    expect(taken(960)).toBeGreaterThan(taken(0) * 2)
  })
  it('「よわい」は、動かない相手を一気に倒さない', () => {
    for (const foe of ['test_near', 'test_far']) {
      let sec = 0
      for (let i = 0; i < 40; i++) sec += runDuel(d, { form: 'test_near', ai: 'easy' }, { form: foe, ai: 'dummy' }, i).ticks / 60 / 40
      expect(sec).toBeGreaterThan(9)
    }
  })
})

describe('距離帯', () => {
  const d = loadData()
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
    const d = loadData()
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
    const b = duel(loadData(), 'test_near', 'test_far')
    b.step([])
    b.units[0].action = { type: 'stun', t: 0, ticks: 12 }
    b.step([press({ normal: true })])
    for (let i = 0; i < 20; i++) { b.step([]); expect(startMove(b)).toBeUndefined() }
  })
})

describe('気力', () => {
  const d = loadData()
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
  it('多いほど威力が上がる', () => {
    const b = duel(d, 'test_near', 'test_far')
    expect(b.energyMult(100)).toBeGreaterThan(b.energyMult(30))
  })
})

describe('当たり判定', () => {
  const d = loadData()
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
      a.action = { type: 'move', moveId: id, t: 0, mult: 1, aimed: false, aimX: 0, aimZ: 0, dashLeft: 0, dashPerTick: 0, hit: [], serial: 1 }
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
      const p = b.strikePose(b.units[0])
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
        const p = b.strikePose(me)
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
      b.units.forEach((u, k) => { if (u.action.type === 'move' && u.action.aimed) { const p = b.strikePose(u); at[k].push([p.x, p.z].map((v) => v.toFixed(2)).join()) } })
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
  const COST = loadData().rules.dodge.cost
  /** 近距離型どうし。id の側が相手の大技を受け、命中の lead コマ前に回避を押す。戻った気力と、見切りの回数を返す */
  function read(lead: number, o: { on?: boolean; id?: 0 | 1; gap?: number; dir?: Partial<Input>; ticks?: number } = {}) {
    const d = loadData()
    d.rules.dodge.just.on = o.on ?? true
    d.rules.dodge.just.ticks = o.ticks ?? d.rules.dodge.just.ticks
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
    expect(r.energy).toBe(60 - COST + loadData().rules.dodge.just.energy)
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
    const d = loadData()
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
    const d = loadData()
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
  const d = loadData()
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
    const d = loadData()
    for (const u of duel(d, 'test_near', 'test_far').units) expect(u.energy).toBe(d.rules.energy.start)
    expect(d.rules.energy.start).toBeLessThanOrEqual(d.rules.energy.max)
  })
})

describe('対称性と再現性', () => {
  const play = (a: string, b: string, seed: number): string => {
    const d = loadData()
    const g = duel(d, a, b)
    const ai = [new Ai(d.ai.standard, seed), new Ai(d.ai.standard, seed + 1)]
    while (!g.over && g.tick < 3000) g.step(g.units.map((u, i) => ai[i].think(g, u)))
    return JSON.stringify([g.tick, g.winner, g.units.map((u) => [u.hp, u.x, u.z])])
  }
  it('同じ種なら同じ結果になる', () => expect(play('test_near', 'test_far', 7)).toBe(play('test_near', 'test_far', 7)))
  it('左右で性能が変わらない。鏡写しの入力なら、同時に当て合って引き分ける', () => {
    const d = loadData()
    const b = duel(d, 'test_near', 'test_near', 20)
    while (!b.over && b.tick < 3000) b.step([press({ normal: b.tick % 50 === 0, mx: 1 }), press({ normal: b.tick % 50 === 0, mx: -1 })])
    expect(b.over).toBe(true)
    expect(b.winner).toBeNull()
  })
})

describe('狙い替え', () => {
  const d = loadData()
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
  const d = loadData()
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

describe('交代', () => {
  const d = loadData()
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
  it('左右を入れ替えても、結果が入れ替わるだけ', () => {
    for (const [p, q] of [[['test_small', 'test_huge'], ['test_near', 'test_far']], [['test_far', 'test_near'], ['test_small', 'test_small', 'test_far']]]) {
      let gap = 0
      for (let s = 0; s < 40; s++) {
        const score = (w: number | null, me: number): number => (w === null ? 0.5 : Number(w === me))
        gap += score(runTeams(d, { team: p, ai: 'standard' }, { team: q, ai: 'standard' }, s).winner, 0) - score(runTeams(d, { team: q, ai: 'standard' }, { team: p, ai: 'standard' }, s + 500).winner, 1)
      }
      expect(Math.abs(gap / 40)).toBeLessThan(0.3)
    }
  })
})

describe('編成', () => {
  const d = loadData()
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
  const d = loadData()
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
  const d = loadData()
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
