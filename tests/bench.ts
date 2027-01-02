import bench from './bench.json' with { type: 'json' }
import type { Battle } from '../src/sim/battle.ts'
import { complete, loadData } from '../src/sim/data.ts'
import { type GameData, type Input, NO_INPUT } from '../src/sim/types.ts'

/** 群れの試験に使う編成。体の大きさと数の組み合わせは、本物の群れと同じ */
const PACKS: Record<string, string[]> = {
  '小型2体': ['test_small', 'test_small'],
  '小型3体': ['test_small', 'test_small', 'test_small'],
  '小型5体': ['test_small', 'test_small', 'test_small', 'test_small', 'test_small'],
  '遠距離と小型2体': ['test_far', 'test_small', 'test_small'],
  '巨大と小型3体': ['test_huge', 'test_small', 'test_small', 'test_small'],
}

/**
 * しくみの試験に使うデータ。型・種・技を、癖のない4つの型に差し替え、場に残る物は無しにする。
 * 本物の型は調整で値が変わり続けるので、それで書くと、しくみが壊れたのか値が動いたのか区別できない。
 * ルールとAIは本物のまま。
 */
export function benchData(): GameData {
  const data = loadData()
  Object.assign(data, structuredClone(bench), { things: {} })
  data.rules.swarm.packs = Object.entries(PACKS).map(([name, team]) => ({ name, team }))
  return complete(data)
}

export const press = (p: Partial<Input>): Input => ({ ...NO_INPUT, ...p })

/** このティックに、その個体が出し始めた技 */
export function startMove(b: Battle, unit = 0): string | undefined {
  const e = b.events.find((x) => x.type === 'moveStart' && x.unit === unit)
  return e?.type === 'moveStart' ? e.moveId : undefined
}

/** 相手を、縁から縁で gap の位置に置く */
export function place(b: Battle, gap: number): void {
  const [a, t] = b.units
  a.x = -60
  a.z = t.z = 0
  t.x = a.x + b.form(a).radius + b.form(t).radius + gap
}
