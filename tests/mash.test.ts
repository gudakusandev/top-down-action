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
  /** 上限は、いまの割合に10%ほどの余裕を足したもの。どれも半分は超えさせない */
  it.each([
    ['test_near', 'tap4', 'test_near', 20], ['test_near', 'tap7', 'test_near', 25], ['test_near', 'tap7c', 'test_near', 30], ['test_near', 'tap_slow', 'test_near', 25],
    ['test_near', 'tap_gate', 'test_far', 35], ['test_near', 'tap_slow', 'test_far', 20], ['test_near', 'tap_nnd', 'test_far', 45], ['test_near', 'tap_beat2', 'test_far', 20],
    ['test_near', 'tap_beat1', 'test_far', 30], ['test_far', 'tap4', 'test_near', 40], ['test_far', 'tap7', 'test_near', 50], ['test_far', 'tap4c', 'test_near', 40],
    ['test_far', 'tap7c', 'test_near', 50], ['test_far', 'tap4', 'test_far', 10], ['test_far', 'tap7', 'test_far', 10], ['test_far', 'tap_gate', 'test_far', 20],
    ['test_far', 'tap_slow', 'test_far', 20], ['test_far', 'tap_poke', 'test_far', 30], ['test_far', 'tap_both', 'test_far', 30], ['test_near', 'tap_both', 'test_near', 30],
    ['test_near', 'tap_both', 'test_far', 40], ['test_near', 'tap_beat2', 'test_near', 50], ['test_far', 'tap_pair', 'test_near', 45], ['test_small', 'tap4', 'test_small', 30],
    ['test_small', 'tap_beat2', 'test_small', 45], ['test_small', 'tap_pair', 'test_small', 45], ['test_small', 'tap_both', 'test_small', 45], ['test_huge', 'tap4', 'test_huge', 15],
    ['test_huge', 'tap4c', 'test_huge', 30], ['test_huge', 'tap_pair', 'test_huge', 50],
    ['test_near', 'tap_slip', 'test_near', 60], ['test_small', 'tap_bite', 'test_small', 60],
  ])('%s の %s は、%s の「ふつう」に %i%% を超えて勝てない', (me, bot, foe, most) => expect(wins(me, bot, foe)).toBeLessThanOrEqual(most))
})
