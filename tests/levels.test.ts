import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { ROOM, near } from './pairs.ts'

// AIどうしの勝率だけで強さを決めると、人がまったく勝てない相手になる。人に近い動きの代役で、勝てる割合を確かめる
describe('人の代役が勝てる割合(コストの近い相手すべて)', () => {
  const d = loadData()
  it('初めての人でも、「よわい」にはならして6割近く勝ち、どの型を使っても3割5分を下回らない', () => {
    const { mean, rows } = near(d, 'rookie', 'easy', { times: 6 })
    expect(mean).toBeGreaterThan(58)
    expect(rows.filter(([, w]) => w < 35)).toEqual([])
  })
  // 数は、測った値。下がりすぎれば人が勝てず、上がりすぎれば歯ごたえがない
  it.each([
    ['rookie', 'standard', 33], ['learner', 'standard', 36], ['player', 'standard', 48], ['rookie', 'strong', 13],
  ])('%s が「%s」に勝つのは、%i パーセントの前後', (bot, ai, seen) => {
    const w = near(d, bot, ai).mean
    expect(Math.abs(w - seen), `${w}`).toBeLessThanOrEqual(ROOM)
  })
})
