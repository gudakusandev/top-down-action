import type { Pose, Shape, Unit } from './types.ts'
import type { Battle } from './battle.ts'

/** ある時刻の、1体の姿。shape と pose は技の範囲。busy はひるみ中か縛られている間、roll は回避中 */
export interface Seen { x: number; z: number; moveId: string | null; t: number; serial: number; shape: Shape; pose: Pose; busy: boolean; roll: boolean; energy: number }

const HISTORY = 64
const shared = new WeakMap<Battle, Sight>()

/**
 * 戦場の少し前の姿。AIは、反応の遅れの分だけ前の姿しか見られない。
 * 画面に映るものは誰でも見えるので、狙っていない相手の分も残す。
 */
export class Sight {
  /** 古い順。中身は個体の番号で引く */
  private frames: (Seen | undefined)[][] = []
  private tick = -1

  static of(b: Battle): Sight {
    let s = shared.get(b)
    if (!s) shared.set(b, (s = new Sight()))
    return s
  }

  look(b: Battle): void {
    if (b.tick === this.tick) return
    this.tick = b.tick
    this.frames.push(b.units.map((u) => (u.hp > 0 ? snap(b, u) : undefined)))
    if (this.frames.length > HISTORY) this.frames.shift()
  }

  /** ago ティック前の姿。まだ居なかったなら undefined */
  at(id: number, ago: number): Seen | undefined {
    return this.frames[this.frames.length - 1 - ago]?.[id]
  }

  /** 反応の遅れの分だけ前の姿。現れたばかりなら、まだ何をしているか分からない */
  past(b: Battle, id: number, reaction: number): Seen {
    const s = this.at(id, reaction)
    if (s) return s
    const first = this.frames.find((f) => f[id])?.[id] ?? snap(b, b.units[id])
    return { ...first, moveId: null, t: 0, serial: 0, busy: false, roll: false, energy: b.data.rules.energy.max }
  }
}

function snap(b: Battle, u: Unit): Seen {
  const a = u.action
  const move = a.type === 'move'
  return {
    x: u.x, z: u.z,
    moveId: move ? a.moveId : null, t: move ? a.t : 0, serial: move ? a.serial : 0,
    ...b.strike(u), busy: a.type === 'stun' || u.held > 0, roll: a.type === 'dodge', energy: u.energy,
  }
}
