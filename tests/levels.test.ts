import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { PAIRS, mean, rate } from './pairs.ts'

// AIどうしの勝率だけで強さを決めると、人がまったく勝てない相手になる。人に近い動きの代役で、勝てる割合を確かめる
describe('人の代役が勝てる割合', () => {
  const d = loadData()
  it.each(PAIRS)('初めての人でも、%s → %s で「よわい」に半分より多く勝つ', (me, foe) => {
    expect(rate(d, [me, foe], 'rookie', 'easy')).toBeGreaterThan(50)
  })
  // 1対1の苦手は編成で補うものなので、組ごとの差は問わない。範囲は、測った割合の前後に8%ずつ
  it.each([
    ['rookie', 'standard', 22], ['learner', 'standard', 27], ['player', 'standard', 43], ['rookie', 'strong', 22],
  ])('%s は「%s」に、組をならして %i パーセントの前後だけ勝つ', (bot, ai, seen) => {
    const w = mean((p) => rate(d, p, bot, ai, { times: 12 }))
    expect(Math.abs(w - seen), `${w}`).toBeLessThanOrEqual(8)
  })
})
