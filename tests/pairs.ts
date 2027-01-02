import type { GameData } from '../src/sim/types.ts'
import { runDuel } from '../src/sim/run.ts'

/** 測った割合(%)に足す余裕。1つの平均は300戦ほどで、3%ほどぶれる。その2回分より少し広く取る */
export const ROOM = 8
/** コストの差がここまでなら、同じくらいとみなす */
const NEAR = 10

/**
 * bot が、コストの近い相手すべてに勝つ割合(%)。型ごと。
 * 1組ずつの勝率は見ない。1対1の苦手は編成で補うもので、残しておく。見張るのは、どの相手にも通る戦い方が無いこと
 */
export function near(data: GameData, bot: string, ai: string, { times = 3, draws = false } = {}): { mean: number; rows: [string, number][] } {
  const ids = Object.keys(data.forms)
  let win = 0, all = 0
  const rows = ids.map((me): [string, number] => {
    let w = 0, n = 0
    for (const foe of ids) {
      if (Math.abs(data.forms[me].cost - data.forms[foe].cost) > NEAR) continue
      for (let s = 0; s < times; s++) {
        const { winner } = runDuel(data, { form: me, ai: bot }, { form: foe, ai }, s)
        if (winner === 0 || (draws && winner === null)) w++
        n++
      }
    }
    win += w; all += n
    return [me, (100 * w) / n]
  })
  return { mean: (100 * win) / all, rows }
}
