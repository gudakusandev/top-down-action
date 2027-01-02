import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { runDuel } from '../src/sim/run.ts'

describe('離れて溜めるだけ', () => {
  const d = loadData()
  // 設計書11章「離れて溜めるだけの戦い方が強くならないか」。測った値(%)に、ばらつきの分を足した上限
  const rows: [string, string, string, number][] = [
    ['test_near', 'test_near', 'standard', 48], ['test_near', 'test_near', 'strong', 36],
    ['test_far', 'test_near', 'standard', 58], ['test_far', 'test_near', 'strong', 62],
    ['test_near', 'test_far', 'standard', 12], ['test_far', 'test_far', 'standard', 45],
    ['test_near', 'test_huge', 'standard', 38], ['test_near', 'test_huge', 'strong', 42],
    ['test_far', 'test_huge', 'standard', 22], ['test_far', 'test_huge', 'strong', 20],
    ['test_huge', 'test_huge', 'standard', 64], ['test_huge', 'test_huge', 'strong', 50],
    ['test_small', 'test_small', 'standard', 42], ['test_small', 'test_small', 'strong', 36],
  ]
  it.each(rows)('%s → %s(%s)に %i%% を超えて勝てない', (a, b, ai, max) => {
    const n = 120
    let w = 0
    for (let s = 0; s < n; s++) if (runDuel(d, { form: a, ai: 'camper' }, { form: b, ai }, s).winner === 0) w++
    expect((w / n) * 100).toBeLessThanOrEqual(max)
  })
})
