import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { runDuel } from '../src/sim/run.ts'

describe('離れて溜めるだけ', () => {
  const d = loadData()
  // 設計書11章「離れて溜めるだけの戦い方が強くならないか」。測った値(%)に、ばらつきの分を足した上限。
  // 戦い方だけを比べるため、「ふつう」が相手のときは、反応とよけ方のうまさを相手にそろえる
  const { reaction, dodgeSkill } = d.ai.standard
  const even = { ...d, ai: { ...d.ai, camper: { ...d.ai.camper, reaction, dodgeSkill } } }
  const rows: [string, string, string, number][] = [
    ['test_near', 'test_near', 'standard', 68], ['test_near', 'test_near', 'strong', 36],
    ['test_far', 'test_near', 'standard', 66], ['test_far', 'test_near', 'strong', 62],
    ['test_near', 'test_far', 'standard', 12], ['test_far', 'test_far', 'standard', 42],
    ['test_near', 'test_huge', 'standard', 38], ['test_near', 'test_huge', 'strong', 42],
    ['test_far', 'test_huge', 'standard', 50], ['test_far', 'test_huge', 'strong', 20],
    ['test_huge', 'test_huge', 'standard', 64], ['test_huge', 'test_huge', 'strong', 50],
    ['test_small', 'test_small', 'standard', 62], ['test_small', 'test_small', 'strong', 36],
  ]
  it.each(rows)('%s → %s(%s)に %i パーセントを超えて勝てない', (a, b, ai, max) => {
    const n = 120
    let w = 0
    for (let s = 0; s < n; s++) if (runDuel(ai === 'standard' ? even : d, { form: a, ai: 'camper' }, { form: b, ai }, s).winner === 0) w++
    expect((w / n) * 100).toBeLessThanOrEqual(max)
  })
})
