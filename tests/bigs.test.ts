import { describe, expect, it } from 'vitest'
import { loadData } from '../src/sim/data.ts'
import { run } from '../src/sim/run.ts'
import { duel } from '../src/sim/teams.ts'

// 固有の大技は、その型の顔。AIが使わなければ、相手の型ごとの遊びのちがいが見えない
describe('固有の大技の出番', () => {
  const d = loadData()
  const SEEDS = 3
  const LEAST = 1.5
  const forms = Object.entries(d.forms).map(([id, f]) => {
    const close = Object.entries(d.forms).filter(([k]) => k !== id).sort((a, b) => Math.abs(a[1].cost - f.cost) - Math.abs(b[1].cost - f.cost))
    return { id, name: f.name, big: f.moves[f.best].big!, foes: [id, ...close.slice(0, 3).map(([k]) => k)] }
  })
  it.each(forms)('$name は、自分と、コストの近い3つの型を相手に、30秒あたり平均1.5回以上 $big を出す', ({ id, big, foes }) => {
    let used = 0
    let ticks = 0
    for (const foe of foes) {
      for (let s = 0; s < SEEDS; s++) {
        ticks += run(d, duel(d, id, foe), ['standard', 'standard'], s, (b) => {
          used += b.events.filter((e) => e.type === 'moveStart' && e.unit === 0 && e.moveId === big).length
        }).ticks
      }
    }
    expect((used * 1800) / ticks, foes.join(' ')).toBeGreaterThanOrEqual(LEAST)
  })
})
