import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { ROOM, near } from './pairs.ts'

// 押し方は src/sim/bots.ts。数は、コストの近い相手すべてで、「ふつう」に負けなかった割合(%)を測った値
describe('相手を見ない、決まった順の連打', () => {
  const d = loadData()
  it.each([
    ['tap_both', 35], ['tap_pair', 31], ['tap_beat1', 16], ['tap_beat2', 17], ['tap_bite', 38], ['tap_nnd', 18], ['tap_slip', 14],
  ])('%s では、「ふつう」にならして半分も勝てない(測った値は %i)', (bot, seen) => {
    const w = near(d, bot, 'standard', { draws: true }).mean
    expect(w).toBeLessThan(50)
    expect(w).toBeLessThanOrEqual(seen + ROOM)
  })
})
