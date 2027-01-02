import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { runDuel } from '../src/sim/run.ts'

// AIどうしの勝率だけで強さを決めると、人がまったく勝てない相手になる。人に近い動きの代役で、勝てる割合を確かめる
describe('人の代役が勝てる割合', () => {
  const d = loadData()
  const PAIRS = [['test_near', 'test_near'], ['test_near', 'test_far'], ['test_far', 'test_near'], ['test_far', 'test_far']]
  const wins = (bot: string, ai: string, [me, foe]: string[], n = 100): number => {
    let w = 0
    for (let i = 0; i < n; i++) if (runDuel(d, { form: me, ai: bot }, { form: foe, ai }, i).winner === 0) w++
    return (100 * w) / n
  }
  it.each([
    ['rookie', 'easy', 70, 100], ['rookie', 'standard', 22, 65], ['learner', 'standard', 30, 65], ['player', 'standard', 62, 92], ['rookie', 'strong', 0, 35],
  ])('%s は「%s」に、どの組でも %i〜%i パーセント勝つ', (bot, ai, low, high) => {
    for (const p of PAIRS) {
      const w = wins(bot, ai, p)
      expect(w, p.join(' → ')).toBeGreaterThanOrEqual(low)
      expect(w, p.join(' → ')).toBeLessThanOrEqual(high)
    }
  })
  it('遠距離型に近距離型で挑むとき、狙って動く方が、ボタン1つの連打より勝てる', () => {
    const mash = Math.max(wins('tap4', 'standard', PAIRS[1]), wins('tap7', 'standard', PAIRS[1]))
    expect(wins('rookie', 'standard', PAIRS[1])).toBeGreaterThan(mash + 8)
  })
})
