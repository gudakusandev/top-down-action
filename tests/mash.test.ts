import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { ROOM, mean, rate, rows } from './pairs.ts'

// 押し方は src/sim/bots.ts。数は、「ふつう」に負けなかった割合(%)を測った値
describe('ボタン1つの連打', () => {
  const d = loadData()
  const SEEN = {
    tap4: [5, 0, 68, 0, 8, 0, 73, 18, 3, 0, 45, 18],
    tap7: [5, 0, 80, 0, 3, 3, 85, 20, 0, 0, 25, 15],
  }
  /** 測り終えた割合。最後の試験で、もう一度使う */
  const done = new Map<string, number>()
  const wins = (bot: string, pair: string[], times?: number): number => {
    const key = `${bot} ${pair}`
    if (!done.has(key)) done.set(key, rate(d, pair, bot, 'standard', { times, draws: true }))
    return done.get(key)!
  }
  it.each([
    ...Object.entries(SEEN).flatMap(([bot, seen]) => rows(seen).map((r) => [bot, ...r] as const)),
    // 回り込む、前へ出る、間を空ける。上の2つより勝てる見込みのある組だけ
    ['tap4c', 'ochizuki', 'iwakura', 50], ['tap4c', 'mochizuki', 'shigeri', 68], ['tap4c', 'tsurubane', 'kachiage', 30],
    ['tap7c', 'ochizuki', 'iwakura', 75], ['tap7c', 'mochizuki', 'shigeri', 68], ['tap7c', 'tsurubane', 'kachiage', 25],
    ['tap_slow', 'tsurubane', 'kachiage', 23], ['tap_slow', 'tsurubane', 'tsurubane', 40], ['tap_gate', 'tsurubane', 'kachiage', 30], ['tap_gate', 'mochizuki', 'mochizuki', 25],
    ['tap_poke', 'tsurubane', 'kachiage', 70], ['tap_poke', 'shigeri', 'mochizuki', 35], ['tap_poke', 'mochizuki', 'mochizuki', 30], ['tap_poke', 'tsurubane', 'tsurubane', 33],
  ] as const)('%s は、%s → %s で、半分を超えて勝てない(測った値は %i)', (bot, me, foe, seen) => {
    const w = wins(bot, [me, foe])
    expect(w).toBeLessThanOrEqual(50)
    expect(w).toBeLessThanOrEqual(seen + ROOM)
  })
  it('初めての人でも、狙って動く方が、連打より勝てる', () => {
    const by = (bot: string): number => mean((p) => wins(bot, p, 20))
    expect(by('rookie')).toBeGreaterThan(Math.max(...Object.keys(SEEN).map(by)) + 8)
  })
})
