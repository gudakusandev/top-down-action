import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { ROOM, near } from './pairs.ts'

describe('離れて溜めるだけ', () => {
  const d = loadData()
  // 設計書11章「離れて溜めるだけの戦い方が強くならないか」。数は、勝った割合(%)を測った値。
  // 戦い方だけを比べるため、「ふつう」が相手のときは、反応とよけ方のうまさを相手にそろえる
  const { reaction, dodgeSkill } = d.ai.standard
  const even = { ...d, ai: { ...d.ai, camper: { ...d.ai.camper, reaction, dodgeSkill } } }
  it.each([['standard', 44], ['strong', 39]])('「%s」が相手だと、ならして半分も勝てない(測った値は %i)', (ai, seen) => {
    const w = near(ai === 'standard' ? even : d, 'camper', ai).mean
    expect(w).toBeLessThan(50)
    expect(w).toBeLessThanOrEqual(seen + ROOM)
  })
})
