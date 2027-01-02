import type { Battle } from './battle.ts'
import type { Band, Form, GameData, Input, Unit } from './types.ts'
import { BANDS, NO_INPUT } from './types.ts'
import { Ai } from './ai.ts'
import type { Brain } from './squad.ts'
import { gapRange } from './data.ts'
import { angleDiff, makeRng } from './math.ts'

// 単純な戦い方だけをする確認用の相手。ゲームには出ない。「これだけやれば勝てる」がないかを調べる

/** その距離帯の真ん中。'in' は密着 */
function bandGoal(form: Form, band: Band | 'in'): number {
  if (band === 'in') return 0
  const i = BANDS.indexOf(band)
  return ((i === 0 ? 0 : form.bands[BANDS[i - 1]]) + form.bands[band]) / 2
}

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
    const goal = bandGoal(form, this.where === 'best' ? form.best : this.where)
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

export interface TapStyle {
  /** 1秒に押す回数 */
  hz: number
  /** 横へ回りながら */
  circle?: boolean
  /** 得意距離で止まらず、前へ歩き続ける */
  forward?: boolean
  /** この距離に入るまで押さない。距離は0.25秒遅れて見える */
  from?: number
  /** 歩く向き。相手の方向から何度ずらすか。指定すると circle と forward は効かない */
  angle?: number
  /** 押す順番。N は通常技、B は大技、A はその両方を同時、D は回避、_ は休み。? は3つのどれか、* は技2つのどちらかを、でたらめに */
  keys?: string
}

/** 指の連打。届くかどうかも、相手が何をしているかも見ずに押し続ける */
export class Tapper implements Brain {
  private rng: () => number
  private how: TapStyle
  private next = 0
  private count = 0
  private dir: number
  private gaps: number[] = []
  constructor(seed: number, how: TapStyle) {
    this.rng = makeRng(seed)
    this.how = how
    this.dir = this.rng() < 0.5 ? 1 : -1
  }
  think(b: Battle, me: Unit): Input {
    const foe = b.target(me)
    if (me.hp <= 0 || !foe) return NO_INPUT
    const { hz, circle, forward, from = Infinity, angle, keys = 'N' } = this.how
    const gap = b.gap(me, foe)
    this.gaps.push(gap)
    if (this.gaps.length > 16) this.gaps.shift()
    const goal = bandGoal(b.form(me), b.form(me).best)
    const ahead = forward ? 1 : Math.abs(gap - goal) < 6 ? 0 : Math.sign(gap - goal)
    const rad = (angle ?? 0) * Math.PI / 180
    const out = angle === undefined ? walk(me, foe, ahead, circle ? this.dir * (forward ? 1 : 1.5) : 0) : walk(me, foe, Math.cos(rad), this.dir * Math.sin(rad))
    if (b.tick >= this.next && this.gaps[0] <= from) {
      const slot = keys[this.count++ % keys.length]
      const key = slot === '?' ? 'NBD'[Math.floor(this.rng() * 3)] : slot === '*' ? 'NB'[Math.floor(this.rng() * 2)] : slot
      out.normal = key === 'N' || key === 'A'
      out.big = key === 'B' || key === 'A'
      out.dodge = key === 'D'
      this.next = b.tick + (60 / hz) * (0.8 + this.rng() * 0.4)
      if (this.rng() < 0.03) this.dir *= -1
    }
    return out
  }
}

/** 相手へ f、横へ s の割合で歩く */
function walk(me: Unit, foe: Unit, f: number, s: number): Input {
  const dx = foe.x - me.x
  const dz = foe.z - me.z
  const k = 1 / (Math.hypot(dx, dz) * Math.max(1, Math.hypot(f, s)) || 1)
  return { ...NO_INPUT, mx: (dx * f - dz * s) * k, mz: (dz * f + dx * s) * k }
}

interface Look { moveId: string | null; serial: number; t: number }

/**
 * 考えて遊ぶ人の代わり。相手の動きは約0.25秒遅れて見え、押す時も少しずれる。
 * 通常技は1〜2発で切り上げて間を置く。大技を見たらよけ、空振りと、殴られた直後に大技を返す。
 */
class Player implements Brain {
  private rng: () => number
  private seen: Look[] = []
  private late = 15
  private serial = 0
  private left = 1
  private next = 15
  private dir: number
  private turnAt = 0
  private dodgeAt = new Map<number, number>()
  private opened = -1
  private reeled = false
  private bigAt = -1
  private flank: boolean
  /** flank: 密着して同じ向きに回り続け、背中に入るか、相手が空振りしたときだけ手を出す */
  constructor(seed: number, flank = false) {
    this.rng = makeRng(seed)
    this.flank = flank
    this.dir = this.rng() < 0.5 ? 1 : -1
  }
  private between(a: number, b: number): number { return a + this.rng() * (b - a) }
  private bigFits(b: Battle, me: Unit, gap: number): boolean {
    const id = b.currentMoves(me).big
    if (!id) return false
    const g = gapRange(b.move(id), b.form(me).radius)
    return me.energy >= b.move(id).cost && gap >= g.min && gap <= g.max - 4
  }
  think(b: Battle, me: Unit): Input {
    const foe = b.target(me)
    if (me.hp <= 0 || !foe) return NO_INPUT
    const fa = foe.action
    this.seen.push(fa.type === 'move' ? { moveId: fa.moveId, serial: fa.serial, t: fa.t } : { moveId: null, serial: 0, t: 0 })
    if (this.seen.length > 40) this.seen.shift()
    const old = this.seen[Math.max(0, this.seen.length - 1 - this.late)]
    const gap = b.gap(me, foe)
    const a = me.action
    if (a.type === 'move' && a.serial !== this.serial) {
      this.serial = a.serial
      this.late = Math.round(this.between(13, 17))
      const m = b.move(a.moveId)
      const end = b.tick + b.totalTicks(m) - a.t
      const stop = --this.left <= 0 || m.kind === 'big'
      if (stop) this.left = this.rng() < 0.5 ? 1 : 2
      this.next = end + (stop ? this.between(10, 26) : this.between(0, 4))
    }
    if (b.tick > this.turnAt) {
      this.turnAt = b.tick + this.between(30, 90)
      if (this.rng() < 0.5 && !this.flank) this.dir *= -1
    }
    const goal = this.flank ? 8 : bandGoal(b.form(me), b.form(me).best)
    const side = this.flank && gap < 70 ? 1.5 : gap > 60 ? 0.8 : b.tick < this.next - 6 ? 0.9 : 0.25
    const out = walk(me, foe, Math.abs(gap - goal) < 12 ? 0 : Math.sign(gap - goal), side * this.dir)

    const big = old.moveId && b.move(old.moveId).kind === 'big' ? b.move(old.moveId) : null
    if (big) {
      let at = this.dodgeAt.get(old.serial)
      if (at === undefined) {
        const danger = big.shape.type !== 'none' && this.rng() < 0.7 && gap < gapRange(big, b.form(foe).radius).max + 25
        at = danger ? b.tick - this.late - old.t + big.windup + (big.delay ?? 0) - 5 + this.between(-3, 3) : Infinity
        this.dodgeAt.set(old.serial, at)
      }
      if (b.tick >= at) {
        this.dodgeAt.set(old.serial, Infinity)
        return { ...walk(me, foe, 0, this.dir), dodge: true }
      }
      if (at - b.tick < 20) return out // よけるまでは技を出さない
    }
    // 殴られたら、ひるみが解ける頃に大技を押す
    if (a.type !== 'stun') this.reeled = false
    else if (!this.reeled) {
      this.reeled = true
      this.bigAt = this.rng() < 0.7 ? b.tick + Math.max(this.late, a.ticks - a.t + me.freeze - 3 + this.between(-3, 3)) : -1
    }
    // 大技の空振りには、大技を返す
    if (big && a.type !== 'stun' && old.t > big.windup && b.totalTicks(big) - old.t - this.late > 2 && this.opened !== old.serial) {
      this.opened = old.serial
      if (this.rng() < 0.7) this.bigAt = b.tick + this.between(0, 3)
    }
    if (this.bigAt >= 0 && b.tick >= this.bigAt) {
      this.bigAt = -1
      if (this.bigFits(b, me, gap)) return { ...out, big: true }
    }
    const behind = Math.abs(angleDiff(foe.facing, Math.atan2(me.z - foe.z, me.x - foe.x))) > 1.5
    const spent = old.moveId !== null && old.t > b.move(old.moveId).windup + 2
    if (this.flank && !behind && !spent) return out
    if (b.tick >= this.next && a.type !== 'stun' && gap <= gapRange(b.move(b.currentMoves(me).normal), b.form(me).radius).max - 2) {
      out.normal = true
      this.next = b.tick + this.between(5, 10)
    }
    return out
  }
}

export interface Habit {
  /** 相手の動きに気づいて指が動くまで(ティック)と、そのばらつき */
  late: number
  spread: number
  /** 大技に気づいて、よけようとする割合 */
  dodge: number
  /** よける時の、押す瞬間のずれ(ティック) */
  slip: number
  /** 距離の読み違い */
  blur: number
  /** 続けて押す回数の上限 */
  greed: number
  /** 攻めた後に間を置く長さ(ティック) */
  rest: [number, number]
  /** 大技の空振りを見て、攻めに行く割合。殴られた直後に大技を押す割合 */
  punish: number
  counter: number
}

/** 慣れていない人の代わり。気づくのが遅く、距離も読み違え、押しすぎ、殴られると慌てる */
export class Rookie implements Brain {
  private rng: () => number
  private h: Habit
  private seen: (Look & { x: number; z: number })[] = []
  private way = { f: 1, s: 0, until: 0 }
  private late: number
  private left = 0
  private next = 40
  private plan = new Map<number, number>()
  private judged = -1
  private shots = new Map<number, number>()
  private reeled = false
  private panic: { at: number; key: 'N' | 'B' | 'D' } | null = null
  private tired = false
  private big = false
  constructor(seed: number, h: Habit) {
    this.rng = makeRng(seed)
    this.h = h
    this.late = h.late
  }
  private between(a: number, b: number): number { return a + this.rng() * (b - a) }
  think(b: Battle, me: Unit): Input {
    const foe = b.target(me)
    if (me.hp <= 0 || !foe) return NO_INPUT
    const h = this.h
    const fa = foe.action
    this.seen.push({ ...(fa.type === 'move' ? { moveId: fa.moveId, serial: fa.serial, t: fa.t } : { moveId: null, serial: 0, t: 0 }), x: foe.x, z: foe.z })
    if (this.seen.length > 70) this.seen.shift()
    const past = (n: number) => this.seen[Math.max(0, this.seen.length - 1 - Math.round(n))]
    const old = past(this.late)
    // 位置は先を読んで追えるので、気づきの遅れの半分だけ遅れて見える
    const at = past(this.late / 2)
    const form = b.form(me)
    const gap = Math.max(0, Math.hypot(at.x - me.x, at.z - me.z) - form.radius - b.form(foe).radius)
    if (b.tick >= this.way.until) {
      // 親指の向きは、ときどきしか変えない
      this.late = Math.max(8, h.late + this.between(-h.spread, h.spread))
      const goal = bandGoal(form, form.best) + this.between(-h.blur, h.blur)
      const f = this.tired ? -1 : Math.abs(gap - goal) < 12 ? 0 : Math.sign(gap - goal)
      this.way = { f, s: this.between(-0.7, 0.7), until: b.tick + this.between(10, 24) }
      const e = me.energy / b.data.rules.energy.max
      if (e < 0.2) this.tired = this.rng() < 0.5
      else if (e > 0.55) this.tired = false
    }
    let out = walk(me, foe, this.way.f, this.way.s)
    // 弾は、気づいたら横へ歩いてよける
    for (const s of b.shots) {
      if (s.team === me.team || s.age < this.late) continue
      if (!this.shots.has(s.id)) this.shots.set(s.id, this.rng() < h.dodge ? (this.rng() < 0.5 ? 1 : -1) : 0)
      const k = this.shots.get(s.id)!
      if (k && (me.x - s.x) * s.dx + (me.z - s.z) * s.dz > 0) out = walk(me, foe, this.way.f * 0.4, k)
    }
    const slot = b.currentMoves(me)
    const reach = gapRange(b.move(slot.normal), form.radius).max

    const m = old.moveId ? b.move(old.moveId) : null
    if (m?.kind === 'big') {
      let when = this.plan.get(old.serial)
      if (when === undefined) {
        const danger = m.shape.type !== 'none' && gap < gapRange(m, b.form(foe).radius).max + 30 && this.rng() < h.dodge
        when = danger ? b.tick - this.late - old.t + m.windup + (m.delay ?? 0) - 6 + this.between(-h.slip, h.slip) : Infinity
        this.plan.set(old.serial, when)
      }
      if (b.tick >= when) {
        this.plan.set(old.serial, Infinity)
        const k = this.rng()
        return { ...walk(me, foe, k < 0.4 ? -1 : k < 0.8 ? 0.2 : 1, k < 0.4 ? 0 : this.rng() < 0.5 ? 1 : -1), dodge: true }
      }
      if (when < Infinity) return out
      // 空振りを見たら、攻めに行く
      if (old.t > m.windup && this.judged !== old.serial) {
        this.judged = old.serial
        if (this.rng() < h.punish) { this.next = b.tick; this.left = 2; this.way = { f: 1, s: 0, until: b.tick + 20 }; this.big = this.rng() < 0.4 }
      }
    }
    if (me.action.type !== 'stun') this.reeled = false
    else if (!this.reeled) {
      this.reeled = true
      const k = this.rng()
      const key = k < h.counter ? 'B' : k < h.counter + 0.25 ? 'D' : k < h.counter + 0.55 ? 'N' : null
      this.panic = key && { at: b.tick + this.late * this.between(0.7, 1.1), key }
    }
    if (this.panic && b.tick >= this.panic.at) {
      const { key } = this.panic
      this.panic = null
      if (key === 'D') return { ...walk(me, foe, -1, this.between(-1, 1)), dodge: true }
      if (key === 'B') return { ...out, big: true }
      this.left = Math.max(this.left, 2)
      this.next = b.tick
    }
    if (b.tick >= this.next && gap <= reach + this.between(-h.blur, h.blur) / 2) {
      if (this.left <= 0) {
        if (this.tired) return out
        this.left = 1 + Math.floor(this.rng() * h.greed)
        this.big = slot.big !== null && me.energy >= b.move(slot.big).cost && this.rng() < 0.25
      }
      out.normal = !this.big
      out.big = this.big
      this.big = false
      this.next = b.tick + (--this.left > 0 ? this.between(11, 17) : this.between(...h.rest))
    }
    return out
  }
}

export const BOTS: Record<string, (data: GameData, seed: number) => Brain> = {
  /** 指の連打。1秒に4回と7回。c は回り込みながら */
  tap4: (_, s) => new Tapper(s, { hz: 4 }),
  tap7: (_, s) => new Tapper(s, { hz: 7 }),
  tap4c: (_, s) => new Tapper(s, { hz: 4, circle: true }),
  tap7c: (_, s) => new Tapper(s, { hz: 7, circle: true }),
  /** 斜めに歩いて近づき、近くなってから連打 */
  tap_gate: (_, s) => new Tapper(s, { hz: 4, circle: true, forward: true, from: 85 }),
  /** 前へ歩きながら、1振りに1回ほどのゆっくりした連打 */
  tap_slow: (_, s) => new Tapper(s, { hz: 2.5, forward: true }),
  /** 前へ歩きながら、通常・通常・回避のくり返し */
  tap_nnd: (_, s) => new Tapper(s, { hz: 3, forward: true, keys: 'NND' }),
  /** 横へ回りながら、0.75秒に1回 */
  tap_poke: (_, s) => new Tapper(s, { hz: 1.33, circle: true }),
  /** 横へ回りながら、大技だけを押し続ける */
  tap_big: (_, s) => new Tapper(s, { hz: 2, angle: 90, keys: 'B' }),
  /** 斜めに近づきながら、回避・通常のくり返し */
  tap_dive: (_, s) => new Tapper(s, { hz: 2.5, angle: 30, keys: 'DN' }),
  /** 後ろへ下がりながら、大技を連打し、たまに通常技 */
  tap_flee: (_, s) => new Tapper(s, { hz: 7, angle: 180, keys: 'BBBBN' }),
  /** 相手を中心に横へ歩きながら、1秒に1回だけ撃つ */
  tap_stroll: (_, s) => new Tapper(s, { hz: 1, angle: 90 }),
  /** 前へ歩きながら、3つのボタンをでたらめに連打 */
  tap_any: (_, s) => new Tapper(s, { hz: 6, angle: 0, keys: '?' }),
  /** 前へ歩きながら、2つの技ボタンをでたらめに連打 */
  tap_both: (_, s) => new Tapper(s, { hz: 7, angle: 0, keys: '*' }),
  // 「2発、一拍、回避」「1発、一拍、回避」を一定の速さで。回避で大技をすり抜け続ける
  tap_beat2: (_, s) => new Tapper(s, { hz: 3.3, angle: 0, keys: 'NN_D' }),
  tap_beat1: (_, s) => new Tapper(s, { hz: 3.3, angle: 5, keys: 'N_D' }),
  /** 3回突いて、2拍待って、すり抜ける。体の後ろへ回ると反撃が空を切っていたときに、よく勝てた */
  tap_slip: (_, s) => new Tapper(s, { hz: 6.1, angle: 0, keys: 'NNN__DN' }),
  /** 近づいたら、2つ同時に押すのを一拍おきに */
  tap_bite: (_, s) => new Tapper(s, { hz: 9.2, angle: 5, from: 50, keys: 'A_' }),
  // 下がりながら、技のボタンを2つとも同時に
  tap_pair: (_, s) => new Tapper(s, { hz: 9, angle: 155, keys: 'A' }),
  player: (_, s) => new Player(s),
  /** 遊び始めの人と、少し慣れた人 */
  rookie: (_, s) => new Rookie(s, { late: 27, spread: 6, dodge: 0.5, slip: 9, blur: 14, greed: 4, rest: [20, 50], punish: 0.3, counter: 0.1 }),
  learner: (_, s) => new Rookie(s, { late: 21, spread: 5, dodge: 0.7, slip: 6, blur: 9, greed: 3, rest: [16, 40], punish: 0.55, counter: 0.35 }),
  /** 大きく遅い相手の背中へ回り込む人 */
  flanker: (_, s) => new Player(s, true),
  /** 前へ歩きながら連打 */
  mash_in: (_, s) => new Masher(s, 'in'),
  /** 得意距離に立って連打 */
  mash_best: (_, s) => new Masher(s, 'best'),
  mash_mid: (_, s) => new Masher(s, 'mid'),
  /** 得意距離で連打し、大技だけはよける。慣れた人の連打 */
  mash_dodge: (_, s) => new Masher(s, 'best', 0.7),
  /** 「ふつう」と同じ動きとよけ方で、気力も間も気にせず通常技だけを出す */
  mash_ai: (data, s) => new Ai({ ...data.ai.standard, normalEnergy: 0, hold: 0, interval: [0, 1], bigChance: 0, counter: 0, risk: 0.3, restBelow: 0 }, s),
}
