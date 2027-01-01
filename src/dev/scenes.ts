import type { Game } from '../game.ts'
import { duel } from '../sim/battle.ts'
import { makeRng } from '../sim/math.ts'
import type { Input } from '../sim/types.ts'
import { NO_INPUT } from '../sim/types.ts'

interface Scene { self: string; foe: string; gap: number; energy: [number, number]; hp?: [number, number]; ticks: number; act: (t: number) => [Partial<Input>, Partial<Input>] }

/** 毎回同じ条件で撮る場面。直す前と後を比べるために、条件を変えない */
export const SCENES: Record<string, Scene> = {
  near: { self: 'test_near', foe: 'test_far', gap: 24, energy: [70, 45], ticks: 37, act: (t) => [{ normal: t === 30 }, {}] },
  far: { self: 'test_near', foe: 'test_far', gap: 150, energy: [90, 60], ticks: 52, act: (t) => [{ mz: 0.5, mx: 0.4, normal: t === 26 }, { normal: t === 30, mz: 0.3 }] },
  big_slam: { self: 'test_far', foe: 'test_near', gap: 30, energy: [55, 90], ticks: 46, act: (t) => [{}, { big: t === 20 }] },
  big_pillar: { self: 'test_near', foe: 'test_far', gap: 80, energy: [60, 90], ticks: 52, act: (t) => [{}, { big: t === 20 }] },
  big_ray: { self: 'test_near', foe: 'test_far', gap: 140, energy: [60, 90], ticks: 60, act: (t) => [{}, { big: t === 20 }] },
  ray_fire: { self: 'test_near', foe: 'test_far', gap: 140, energy: [60, 90], ticks: 69, act: (t) => [{ mz: t > 30 ? 1 : 0 }, { big: t === 20 }] },
  own_big: { self: 'test_near', foe: 'test_far', gap: 26, energy: [90, 60], ticks: 46, act: (t) => [{ big: t === 20 }, {}] },
  both_big: { self: 'test_far', foe: 'test_near', gap: 70, energy: [90, 90], ticks: 54, act: (t) => [{ big: t === 20 }, { big: t === 21 }] },
  swings: { self: 'test_near', foe: 'test_near', gap: 34, energy: [70, 70], ticks: 37, act: (t) => [{ normal: t === 30 }, { normal: t === 30 }] },
  big_short: { self: 'test_near', foe: 'test_far', gap: 94, energy: [90, 60], ticks: 40, act: () => [{}, {}] },
  just: { self: 'test_far', foe: 'test_near', gap: 30, energy: [60, 90], ticks: 59, act: (t) => [{ dodge: t === 50, mz: t >= 50 ? 1 : 0, mx: t >= 50 ? 0.4 : 0 }, { big: t === 20 }] },
  low: { self: 'test_near', foe: 'test_far', gap: 70, energy: [40, 60], hp: [0.24, 0.62], ticks: 40, act: () => [{}, {}] },
  apart: { self: 'test_far', foe: 'test_far', gap: 222, energy: [35, 60], ticks: 40, act: () => [{}, {}] },
}

export function runScene(game: Game, name: string): void {
  const s = SCENES[name]
  Math.random = makeRng(7)
  const b = duel(game.data, s.self, s.foe, s.gap)
  b.units.forEach((u, i) => { u.energy = s.energy[i]; u.hp *= s.hp?.[i] ?? 1; u.z = i ? -10 : 10 })
  game.start()
  game.load(b)
  for (let t = 0; t < s.ticks; t++) {
    const [a, c] = s.act(t)
    game.tick([{ ...NO_INPUT, ...a }, { ...NO_INPUT, ...c }])
    game.draw(1, 1 / 60)
  }
}
