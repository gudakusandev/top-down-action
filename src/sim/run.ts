import type { GameData } from './types.ts'
import { Ai } from './ai.ts'
import { duel } from './battle.ts'

export interface Side { form: string; ai: string }
export interface DuelResult {
  /** 0: 左の勝ち / 1: 右の勝ち / null: 引き分け */
  winner: 0 | 1 | null
  ticks: number
  timeout: boolean
  /** 気力の回復が止まっていた割合 */
  idleShare: number
  damageByMove: Record<string, number>
  hp: [number, number]
}

/** 表示なしでAI同士を戦わせる。時間切れは引き分け */
export function runDuel(data: GameData, a: Side, b: Side, seed: number): DuelResult {
  const battle = duel(data, a.form, b.form)
  const ais = [new Ai(data.ai[a.ai], seed * 2 + 1), new Ai(data.ai[b.ai], seed * 2 + 2)]
  let idle = 0
  while (!battle.over && battle.tick < data.rules.maxTicks) {
    battle.step(battle.units.map((u, i) => ais[i].think(battle, u)))
    if (!battle.units[0].engaged) idle++
  }
  const damageByMove: Record<string, number> = {}
  for (const h of battle.hits) damageByMove[h.moveId] = (damageByMove[h.moveId] ?? 0) + h.damage
  const ratio = (i: number): number => battle.units[i].hp / battle.form(battle.units[i]).stats.hp
  return {
    winner: battle.winner as 0 | 1 | null,
    ticks: battle.tick,
    timeout: !battle.over,
    idleShare: idle / Math.max(1, battle.tick),
    damageByMove,
    hp: [ratio(0), ratio(1)],
  }
}
