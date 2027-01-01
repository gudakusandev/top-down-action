import type { Battle } from './battle.ts'
import type { Band, GameData, Input, Unit } from './types.ts'
import { BANDS, NO_INPUT } from './types.ts'
import { Ai } from './ai.ts'
import { gapRange } from './data.ts'
import { makeRng } from './math.ts'

/** 単純な戦い方だけをする確認用の相手。ゲームには出ない。「これだけやれば勝てる」がないかを調べる */
export interface Brain { think(b: Battle, me: Unit): Input }

/** 通常技の連打。決めた距離まで歩き、届くかぎり押し続ける。よけない。dodge は、大技だけを見てよける割合 */
class Masher implements Brain {
  private rng: () => number
  private where: Band | 'in' | 'best'
  private dodge: number
  private plan = new Map<number, number>()
  constructor(seed: number, where: Band | 'in' | 'best', dodge = 0) {
    this.rng = makeRng(seed)
    this.where = where
    this.dodge = dodge
  }
  think(b: Battle, me: Unit): Input {
    const foe = b.target(me)
    if (me.hp <= 0 || !foe) return NO_INPUT
    const form = b.form(me)
    const band = this.where === 'best' ? form.best : this.where
    const i = BANDS.indexOf(band as Band)
    const goal = band === 'in' ? 0 : ((i === 0 ? 0 : form.bands[BANDS[i - 1]]) + form.bands[band as Band]) / 2
    const gap = b.gap(me, foe)
    const dx = foe.x - me.x
    const dz = foe.z - me.z
    const d = Math.hypot(dx, dz) || 1
    const k = Math.abs(gap - goal) < 6 ? 0 : Math.sign(gap - goal)
    const out: Input = { ...NO_INPUT, mx: (dx / d) * k, mz: (dz / d) * k }
    const a = foe.action
    if (this.dodge > 0 && a.type === 'move' && b.move(a.moveId).kind === 'big') {
      // 当たる瞬間の前後6ティックの間の、どこかで押す
      let at = this.plan.get(a.serial)
      if (at === undefined) this.plan.set(a.serial, at = this.rng() < this.dodge ? b.move(a.moveId).windup - 11 + this.rng() * 12 : 1e9)
      if (a.t >= at) { this.plan.set(a.serial, 1e9); return { ...out, mx: -dz / d, mz: dx / d, dodge: true } }
    }
    out.normal = gap <= gapRange(b.move(b.currentMoves(me).normal), form.radius).max
    return out
  }
}

export const BOTS: Record<string, (data: GameData, seed: number) => Brain> = {
  /** 前へ歩きながら連打 */
  mash_in: (_, s) => new Masher(s, 'in'),
  /** 得意距離に立って連打 */
  mash_best: (_, s) => new Masher(s, 'best'),
  mash_mid: (_, s) => new Masher(s, 'mid'),
  /** 得意距離で連打し、大技だけはよける。慣れた人の連打 */
  mash_dodge: (_, s) => new Masher(s, 'best', 0.7),
  /** 「ふつう」と同じ動きとよけ方で、気力も間も気にせず通常技だけを出す */
  mash_ai: (data, s) => new Ai({ ...data.ai.standard, normalEnergy: 0, interval: [0, 1], bigChance: 0, risk: 0.3, restBelow: 0 }, s),
}
