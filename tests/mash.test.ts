import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { ROOM, near } from './pairs.ts'

// 押し方は src/sim/bots.ts。数は、コストの近い相手すべてで、「ふつう」に負けなかった割合(%)を測った値
describe('ボタン1つの連打', () => {
  const d = loadData()
  const done = new Map<string, number>()
  const wins = (bot: string): number => {
    if (!done.has(bot)) done.set(bot, near(d, bot, 'standard', { draws: true }).mean)
    return done.get(bot)!
  }
  it.each([
    ['tap4', 16], ['tap7', 13], ['tap4c', 11], ['tap7c', 10], ['tap_slow', 26], ['tap_gate', 27], ['tap_poke', 28],
  ])('%s では、半分も勝てない(測った値は %i)', (bot, seen) => {
    expect(wins(bot)).toBeLessThan(50)
    expect(wins(bot)).toBeLessThanOrEqual(seen + ROOM)
  })
  it('初めての人でも、狙って動く方が、連打より勝てる', () => {
    expect(wins('rookie')).toBeGreaterThan(Math.max(wins('tap4'), wins('tap7')) + ROOM)
  })
})
