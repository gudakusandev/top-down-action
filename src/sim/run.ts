import type { GameData, Input, Unit } from './types.ts'
import { Ai } from './ai.ts'
import { openShare, widestHole } from './block.ts'
import { BOTS } from './bots.ts'
import type { Battle } from './battle.ts'
import { type Brain, Crew } from './squad.ts'
import { duel, swarmBattle, teamBattle } from './teams.ts'

/** ai: data/ai.json の名前か、bots.ts の名前 */
export interface Side { form: string; ai: string }
export interface Team { team: string[]; ai: string }
const brain = (data: GameData, name: string, seed: number): Brain => BOTS[name]?.(data, seed) ?? new Ai(data.ai[name], seed)

export interface Result {
  /** 0: 左の勝ち / 1: 右の勝ち / null: 引き分け */
  winner: 0 | 1 | null
  ticks: number
  timeout: boolean
  /** 気力の回復が止まっていた割合(左の個体) */
  idleShare: number
  damageByMove: Record<string, number>
  /** 両側の最後の個体の、残り体力の割合 */
  hp: [number, number]
  battle: Battle
}

/** 表示なしでAI同士を戦わせる。時間切れは引き分け */
export function run(data: GameData, battle: Battle, ais: [string, string], seed: number, watch?: (b: Battle) => void): Result {
  const make = (team: number) => (u: Unit): Brain => brain(data, ais[team], seed * 2 + 1 + team + u.slot * 1_000_003)
  const crews = [new Crew(0, make(0)), new Crew(1, make(1))]
  const inputs: Input[] = []
  const bodies = battle.units.length + battle.reserves[0].length + battle.reserves[1].length
  const limit = (data.rules.maxTicks * bodies) / 2
  let idle = 0
  while (!battle.over && battle.tick < limit) {
    for (const c of crews) c.think(battle, inputs)
    battle.step(inputs)
    if (!battle.lead(0).engaged) idle++
    watch?.(battle)
  }
  const damageByMove: Record<string, number> = {}
  for (const h of battle.hits) damageByMove[h.moveId] = (damageByMove[h.moveId] ?? 0) + h.damage
  const ratio = (team: number): number => battle.lead(team).hp / battle.lead(team).maxHp
  return {
    winner: battle.winner as 0 | 1 | null,
    ticks: battle.tick,
    timeout: !battle.over,
    idleShare: idle / Math.max(1, battle.tick),
    damageByMove,
    hp: [ratio(0), ratio(1)],
    battle,
  }
}

export const runDuel = (data: GameData, a: Side, b: Side, seed: number): Result => run(data, duel(data, a.form, b.form), [a.ai, b.ai], seed)
export const runTeams = (data: GameData, a: Team, b: Team, seed: number): Result => run(data, teamBattle(data, a.team, b.team), [a.ai, b.ai], seed)

/** 歩いて出られる方向が1つもない時間が続いた場面 */
export interface Jam { start: number; ticks: number; wall: boolean }
export interface SwarmResult extends Result {
  /** 囲まれた場面。1ティックでも全方向をふさがれたら数える */
  jams: Jam[]
  /** いちばん広い空きが、決めた角度より狭かった割合 */
  tight: number
  /** 同時に攻撃していた敵、大技を構えていた敵の最大数 */
  attackers: number
  bigs: number
  /** 敵の大技が、ほかの敵に当たった回数と、左の1つの技が2体以上に当たった回数 */
  friendly: number
  multi: number
}

/** 編成と群れ。囲まれた時間も測る */
export function runSwarm(data: GameData, a: Team, foes: Team, seed: number): SwarmResult {
  const jams: Jam[] = []
  const open: (Jam | null)[] = [null, null]
  let tight = 0
  let seen = 0
  let attackers = 0
  let bigs = 0
  const r = run(data, swarmBattle(data, a.team, foes.team), [a.ai, foes.ai], seed, (b) => {
    const me = b.lead(0)
    const pack = b.units.filter((u) => u.team === 1 && u.hp > 0)
    const acts = pack.map((u) => (u.action.type === 'move' ? { m: b.move(u.action.moveId), t: u.action.t } : null)).filter((v) => v !== null)
    // 攻撃している数には、撃った弾がまだ飛んでいる敵も入れる
    const busy = new Set([...pack.filter((u) => u.action.type === 'move').map((u) => u.id), ...b.shots.filter((s) => s.team === 1).map((s) => s.ownerId)])
    attackers = Math.max(attackers, busy.size)
    const loose = b.blows.filter((w) => w.team === 1 && !w.echo && b.move(w.moveId).kind === 'big').length
    bigs = Math.max(bigs, loose + acts.filter((v) => v.m.kind === 'big' && v.t <= v.m.windup + b.liveTicks(v.m)).length)
    const alive = me.hp > 0 && pack.length > 0
    if (alive && pack.length > 1) {
      seen++
      if (widestHole(b, me) < data.rules.swarm.open) tight++
    }
    for (const wall of [false, true]) {
      const i = Number(wall)
      if (!alive || openShare(b, me, wall) > 0) { open[i] = null; continue }
      if (!open[i]) jams.push((open[i] = { start: b.tick, ticks: 0, wall }))
      open[i]!.ticks++
    }
  })
  const own = new Map<string, number>()
  let friendly = 0
  for (const h of r.battle.hits) {
    const from = r.battle.units[h.from].team
    if (from === 1 && r.battle.units[h.to].team === 1) friendly++
    if (from === 0) own.set(`${h.tick}/${h.moveId}`, (own.get(`${h.tick}/${h.moveId}`) ?? 0) + 1)
  }
  return { ...r, jams, tight: tight / Math.max(1, seen), attackers, bigs, friendly, multi: [...own.values()].filter((n) => n > 1).length }
}
