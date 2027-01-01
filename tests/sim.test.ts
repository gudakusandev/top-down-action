import { describe, expect, it } from 'vitest'
import { Battle, duel } from '../src/sim/battle.ts'
import { checkData, gapRange, loadData, longestReach, nextBand, trueReach } from '../src/sim/data.ts'
import { distToShape } from '../src/sim/shapes.ts'
import { Ai } from '../src/sim/ai.ts'
import { runDuel } from '../src/sim/run.ts'
import { type AiProfile, type Input, NO_INPUT } from '../src/sim/types.ts'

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
  it('大技は通常技より予備動作が大きく、体力の約半分を奪う', () => {
    const d = loadData()
    const hp = Object.values(d.forms).map((f) => f.stats.hp)
    for (const m of Object.values(d.moves).filter((x) => x.kind === 'big')) {
      expect(m.windup).toBeGreaterThan(30)
      for (const h of hp) {
        expect(m.power / h).toBeGreaterThan(0.33)
        expect(m.power / h).toBeLessThan(0.55)
      }
    }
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

describe('連打', () => {
  const d = loadData()
  /** 勝った回数。時間切れも、負けなかったとして数える */
  const wins = (me: string, bot: string, foe: string): number => {
    let n = 0
    for (let i = 0; i < 40; i++) {
      const w = runDuel(d, { form: me, ai: bot }, { form: foe, ai: 'standard' }, i).winner
      if (w === 0 || w === null) n++
    }
    return n
  }
  /** 40回のうち、負けなくてよい回数。1〜3つ目の組は、直す前はどれも20回以上勝てた打ち方 */
  it.each([
    ['test_near', 'tap4', 'test_near', 9], ['test_near', 'tap7', 'test_near', 12], ['test_near', 'tap7c', 'test_near', 17], ['test_near', 'tap_slow', 'test_near', 12],
    ['test_near', 'tap_gate', 'test_far', 12], ['test_near', 'tap_slow', 'test_far', 10], ['test_near', 'tap_nnd', 'test_far', 19], ['test_near', 'tap_beat2', 'test_far', 11], ['test_near', 'tap_beat1', 'test_far', 18],
    ['test_far', 'tap4', 'test_near', 18], ['test_far', 'tap7', 'test_near', 18], ['test_far', 'tap4c', 'test_near', 17], ['test_far', 'tap7c', 'test_near', 18],
    ['test_far', 'tap4', 'test_far', 6], ['test_far', 'tap7', 'test_far', 6], ['test_far', 'tap_gate', 'test_far', 15], ['test_far', 'tap_slow', 'test_far', 10], ['test_far', 'tap_poke', 'test_far', 15], ['test_far', 'tap_both', 'test_far', 17],
    ['test_near', 'tap_both', 'test_near', 15], ['test_near', 'tap_both', 'test_far', 16], ['test_near', 'tap_beat2', 'test_near', 18], ['test_far', 'tap_pair', 'test_near', 17],
  ])('%s の %s は、%s の「ふつう」に %i 回を超えて勝てない', (me, bot, foe, most) => expect(wins(me, bot, foe)).toBeLessThanOrEqual(most))
})

describe('敵の考え方', () => {
  const d = loadData()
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
  it('狙う相手が替わっても、反応の遅れの間は構えや気力に気づかない', () => {
    const first = (at: number, mine: number, theirs: number, seed: number): string[] => {
      const b = new Battle(d, [{ team: 0, formId: 'test_far', x: 0, z: 0 }, { team: 1, formId: 'test_near', x: 150, z: 0 }, { team: 1, formId: 'test_near', x: -48, z: 0 }])
      const brain = new Ai({ ...d.ai.standard, dodgeSkill: 1 }, seed)
      const log: string[] = []
      for (let t = 0; t < 40; t++) {
        b.units[0].energy = mine
        b.units[2].energy = theirs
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
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(20 + d.ai.standard.reaction)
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
      expect(fastest, `${me} ${level}`).toBeGreaterThanOrEqual(profile.reaction)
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
    const hits = (practice: number): number => {
      let n = 0
      for (let seed = 0; seed < 80; seed++) {
        const b = new Battle(d, [{ team: 0, formId: 'test_near', x: 0, z: 0 }, { team: 1, formId: 'test_near', x: 32, z: 0 }, { team: 1, formId: 'test_near', x: -32, z: 0 }])
        const brain = new Ai({ ...d.ai.standard, habit: 0.6, dodgeSkill: 0.1, wary: 0 }, seed)
        for (let k = 0; k <= practice; k++) {
          const id = k < practice ? 1 : 2
          const from = b.hits.length
          b.units.forEach((u, i) => { u.energy = 100; u.hp = 999; u.x = [0, 32, -32][i]; u.z = 0; u.action = { type: 'idle' }; u.staggerGuard = u.kx = u.kz = 0 })
          for (let t = 0; t < 70; t++) {
            b.units[0].targetId = id
            const own = brain.think(b, b.units[0])
            b.step(b.units.map((u) => (u.id === 0 ? { ...own, normal: false, big: false } : press({ big: u.id === id && t === 20 }))))
          }
          if (id === 2 && b.hits.slice(from).some((h) => h.from === 2 && h.to === 0)) n++
        }
      }
      return n
    }
    expect(hits(3)).toBeGreaterThan(hits(0) * 0.8)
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
      t.x = a.x + 28 + gap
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
  it.each([['test_near', 'near'], ['test_near', 'mid'], ['test_far', 'mid'], ['test_far', 'far']] as const)('%s の %s。印の内側では当たり、外側では当たらない', (form, band) => {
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
  it('ロック切り替えで、生きている敵を順に選ぶ', () => {
    const d = loadData()
    const b = new Battle(d, [
      { team: 0, formId: 'test_near', x: 0, z: 0 },
      { team: 1, formId: 'test_far', x: 60, z: 0 },
      { team: 1, formId: 'test_far', x: -120, z: 0 },
    ])
    expect(b.units[0].targetId).toBe(1)
    b.step([press({ lock: true })])
    expect(b.units[0].targetId).toBe(2)
    b.step([press({ lock: true })])
    expect(b.units[0].targetId).toBe(1)
  })
})
