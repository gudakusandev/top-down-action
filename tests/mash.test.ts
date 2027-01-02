import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { runDuel } from '../src/sim/run.ts'

describe('連打', () => {
  const d = loadData()
  /** 負けなかった割合(%)。時間切れも入れる */
  const wins = (me: string, bot: string, foe: string): number => {
    let n = 0
    for (let i = 0; i < 120; i++) if (runDuel(d, { form: me, ai: bot }, { form: foe, ai: 'standard' }, i).winner !== 1) n++
    return (100 * n) / 120
  }
  /** 上限は、測った割合に10%ほどの余裕を足したもの。ボタン1つの連打は、どの組でも半分まで */
  it.each([
    ['test_near', 'tap4', 'test_near', 15], ['test_near', 'tap7', 'test_near', 15], ['test_near', 'tap7c', 'test_near', 15], ['test_near', 'tap_slow', 'test_near', 25],
    ['test_near', 'tap_both', 'test_near', 42], ['test_near', 'tap_beat2', 'test_near', 25], ['test_near', 'tap_slip', 'test_near', 37], ['test_near', 'tap_bite', 'test_near', 35],
    ['test_near', 'tap4', 'test_far', 38], ['test_near', 'tap7', 'test_far', 41], ['test_near', 'tap_gate', 'test_far', 65], ['test_near', 'tap_slow', 'test_far', 50],
    ['test_near', 'tap_nnd', 'test_far', 70], ['test_near', 'tap_both', 'test_far', 70], ['test_near', 'tap_beat2', 'test_far', 66], ['test_near', 'tap_beat1', 'test_far', 56],
    ['test_far', 'tap4', 'test_near', 24], ['test_far', 'tap7', 'test_near', 32], ['test_far', 'tap4c', 'test_near', 28], ['test_far', 'tap7c', 'test_near', 36],
    ['test_far', 'tap_poke', 'test_near', 62], ['test_far', 'tap_pair', 'test_near', 44], ['test_far', 'tap4', 'test_far', 16], ['test_far', 'tap7', 'test_far', 20],
    ['test_far', 'tap_gate', 'test_far', 46], ['test_far', 'tap_slow', 'test_far', 47], ['test_far', 'tap_poke', 'test_far', 45], ['test_far', 'tap_both', 'test_far', 45],
    ['test_small', 'tap4', 'test_small', 35], ['test_small', 'tap7', 'test_small', 27], ['test_small', 'tap_beat2', 'test_small', 53], ['test_small', 'tap_pair', 'test_small', 50],
    ['test_small', 'tap_both', 'test_small', 58], ['test_small', 'tap_bite', 'test_small', 61], ['test_huge', 'tap4', 'test_huge', 12], ['test_huge', 'tap4c', 'test_huge', 14],
    ['test_huge', 'tap_pair', 'test_huge', 28],
  ])('%s の %s は、%s の「ふつう」に %i パーセントを超えて勝てない', (me, bot, foe, most) => expect(wins(me, bot, foe)).toBeLessThanOrEqual(most))
})
