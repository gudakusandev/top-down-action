import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { CHEAP, ROOM, rate } from './pairs.ts'

describe('相手を見ない、決まった順の連打', () => {
  const d = loadData()
  // 押し方は src/sim/bots.ts。数は、「ふつう」に負けなかった割合(%)を測った値。3割に近い組と、それより勝つ組だけを見張る
  it.each([
    ['tap_both', 'iwakura', 'iwakura', 28], ['tap_both', 'ochizuki', 'ochizuki', 35], ['tap_both', 'mochizuki', 'shigeri', 45],
    ['tap_both', 'mochizuki', 'mochizuki', 38], ['tap_both', 'tsurubane', 'kachiage', 43],
    ['tap_pair', 'iwakura', 'iwakura', 48], ['tap_pair', 'ochizuki', 'iwakura', 38], ['tap_pair', 'mochizuki', 'shigeri', 83], ['tap_pair', 'tsurubane', 'kachiage', 55],
    ['tap_beat1', 'mochizuki', 'shigeri', 90], ['tap_beat2', 'mochizuki', 'shigeri', 70], ['tap_beat2', 'kachiage', 'kachiage', 38], ['tap_beat2', 'tsurubane', 'kachiage', 28],
    ['tap_bite', 'ochizuki', 'iwakura', 33], ['tap_bite', 'ochizuki', 'ochizuki', 35], ['tap_bite', 'shigeri', 'shigeri', 55],
    ['tap_bite', 'mochizuki', 'shigeri', 58], ['tap_bite', 'kachiage', 'kachiage', 55],
    ['tap_nnd', 'mochizuki', 'shigeri', 53], ['tap_nnd', 'kachiage', 'kachiage', 30], ['tap_nnd', 'tsurubane', 'kachiage', 45],
    ['tap_slip', 'mochizuki', 'shigeri', 43], ['tap_slip', 'kachiage', 'kachiage', 35],
  ])('%s は、%s → %s で、「ふつう」に6割も勝てない(測った値は %i)', (bot, me, foe, seen) => {
    const w = rate(d, [me, foe], bot, 'standard', { draws: true })
    expect(w).toBeLessThan(CHEAP)
    expect(w).toBeLessThanOrEqual(seen + ROOM)
  })
})
