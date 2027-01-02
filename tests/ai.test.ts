import { describe, expect, it } from 'vitest'
import { Ai } from '../src/sim/ai.ts'
import { Battle } from '../src/sim/battle.ts'
import { runDuel } from '../src/sim/run.ts'
import { duel } from '../src/sim/teams.ts'
import { type AiProfile, type Input, NO_INPUT } from '../src/sim/types.ts'
import { benchData, place, press, startMove } from './bench.ts'

describe('切り返し', () => {
  const d = benchData()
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
      // 得意な距離で自分から大技を出す分(show)は除く。それだけでも連打を止めてしまい、切り返しの効き目が見えない
      const e = { ...d, ai: { ...d.ai, standard: { ...d.ai.standard, counter, show: 1 } } }
      let n = 0
      for (let i = 0; i < 20; i++) if (runDuel(e, { form: 'test_near', ai: 'mash_in' }, { form: 'test_near', ai: 'standard' }, i).winner === 0) n++
      return n
    }
    expect(wins(d.ai.standard.counter)).toBeLessThanOrEqual(7)
    expect(wins(0)).toBeGreaterThanOrEqual(10)
  })
})

describe('敵の考え方', () => {
  const d = benchData()
  // 仕組みの確認なので、強さの調整で結果が変わらないよう、値を固定する
  Object.assign(d.ai.standard, {
    reaction: 15, reflex: 15, dodgeSkill: 0.3, interval: [8, 26], normalEnergy: 0.35, hold: 0.9, bigEnergy: 0.62, bigChance: 0.1, counter: 0.7, calm: 1, follow: 1, vary: 1, wary: 0.15, habit: 0.4,
    risk: 0.7, restBelow: 0.2, strafe: 1.1, dashIn: 0.1, dashOut: 0.3, home: 0, show: 1, mind: 0.6,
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
    ['弾が飛んできた', 'test_near', 120, 0, none, (b) => { b.shots.push({ id: 99, moveId: 'pebble', ownerId: 1, team: 1, x: b.units[1].x, z: 0, px: b.units[1].x, pz: 0, ox: b.units[1].x, oz: 0, dx: -1, dz: 0, left: 200, age: 0, mult: 1, serial: 999 }); return [] }],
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
          b.units[0].energy = d.species.plain.dodge.cost * 2 + 2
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
    expect(replies(90, 1)).toBeGreaterThan(1.5)
    expect(replies(90, 0)).toBeLessThan(replies(90, 1) * 0.25)
    expect(replies(18, 0)).toBeGreaterThan(1.5)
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
