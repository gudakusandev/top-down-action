import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { CHEAP, ROOM, rate, rows } from './pairs.ts'

describe('離れて溜めるだけ', () => {
  const d = loadData()
  // 設計書11章「離れて溜めるだけの戦い方が強くならないか」。数は、勝った割合(%)を測った値。
  // 戦い方だけを比べるため、「ふつう」が相手のときは、反応とよけ方のうまさを相手にそろえる
  const { reaction, dodgeSkill } = d.ai.standard
  const even = { ...d, ai: { ...d.ai, camper: { ...d.ai.camper, reaction, dodgeSkill } } }
  it.each([
    ...rows([40, 15, 38, 15, 15, 0, 40, 15, 58, 0, 98, 23]).map((r) => ['standard', ...r] as const),
    // 「手強い」には、「ふつう」に3割より勝つ組だけを試す
    ['strong', 'iwakura', 'iwakura', 33], ['strong', 'ochizuki', 'iwakura', 43], ['strong', 'mochizuki', 'shigeri', 40], ['strong', 'kachiage', 'kachiage', 33], ['strong', 'tsurubane', 'kachiage', 100],
    ['strong', 'shigeri', 'shigeri', 53],
  ] as const)('「%s」を相手に、%s → %s で、6割も勝てない(測った値は %i)', (ai, me, foe, seen) => {
    const w = rate(ai === 'standard' ? even : d, [me, foe], 'camper', ai)
    expect(w).toBeLessThan(CHEAP)
    expect(w).toBeLessThanOrEqual(seen + ROOM)
  })
})
