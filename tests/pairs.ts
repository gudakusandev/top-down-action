import type { GameData } from '../src/sim/types.ts'
import { runDuel } from '../src/sim/run.ts'

/**
 * 勝率の試験に使う6つの型。コストが同じくらいの2つずつで、大きさも得意な距離も偏らない。
 * 巨大の近と遠(60と55)、中型の中と遠(35)、小型の近と中型の中(25)
 */
const MATES = [['iwakura', 'ochizuki'], ['shigeri', 'mochizuki'], ['kachiage', 'tsurubane']]
/** 試す側と相手。測った値の表も、この順に並べる */
export const PAIRS = MATES.flatMap(([a, b]) => [[a, a], [a, b], [b, a], [b, b]])

/** 測った割合に足す余裕(%)。40回では8%ほどぶれるので、その2回分 */
export const ROOM = 15
/** 考えない戦い方が、ここまで勝ってはいけない(docs/TUNING_LOG.md の「調整をやめる基準」) */
export const CHEAP = 60

/** 勝った割合(%)。draws: 時間切れも、負けなかった方に入れる */
export function rate(data: GameData, [me, foe]: string[], ai: string, foeAi: string, { times = 40, draws = false } = {}): number {
  let n = 0
  for (let s = 0; s < times; s++) {
    const { winner } = runDuel(data, { form: me, ai }, { form: foe, ai: foeAi }, s)
    if (winner === 0 || (draws && winner === null)) n++
  }
  return (100 * n) / times
}

/** どの組もならした割合 */
export const mean = (of: (pair: string[]) => number): number => PAIRS.reduce((s, p) => s + of(p), 0) / PAIRS.length
/** 測った値の並びを、組ごとの行にほどく */
export const rows = (seen: number[]): [string, string, number][] => PAIRS.map(([me, foe], i) => [me, foe, seen[i]])
