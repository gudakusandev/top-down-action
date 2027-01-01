import type { Action, Band, Form, GameData, HitRecord, Input, Move, Shot, SimEvent, Unit } from './types.ts'
import { NO_INPUT } from './types.ts'
import { gapRange, longestReach, nextBand, plainBand, trueReach } from './data.ts'
import { angleDiff, clamp, lerp } from './math.ts'
import { type Pose, shapeHits } from './shapes.ts'

const DT = 1 / 60

export interface Entry { team: number; formId: string; x: number; z: number }

export class Battle {
  data: GameData
  units: Unit[] = []
  shots: Shot[] = []
  /** 直前の step で起きたこと */
  events: SimEvent[] = []
  hits: HitRecord[] = []
  tick = 0
  over = false
  winner: number | null = null
  private nextShot = 1
  private nextSerial = 1

  constructor(data: GameData, entries: Entry[]) {
    this.data = data
    entries.forEach((e, i) => {
      const form = data.forms[e.formId]
      this.units.push({
        id: i, team: e.team, formId: e.formId,
        x: e.x, z: e.z, px: e.x, pz: e.z, vx: 0, vz: 0, kx: 0, kz: 0,
        facing: 0, pfacing: 0,
        hp: form.stats.hp, energy: data.rules.energy.start,
        targetId: -1, band: 'far', outOfRange: false,
        action: { type: 'idle' }, freeze: 0, staggerGuard: 0, buffer: null, engaged: false,
      })
    })
    for (const u of this.units) {
      const t = this.nearestEnemy(u)
      if (!t) continue
      u.targetId = t.id
      u.facing = u.pfacing = Math.atan2(t.z - u.z, t.x - u.x)
    }
    this.updateRanges(true)
  }

  form(u: Unit): Form { return this.data.forms[u.formId] }
  move(id: string): Move { return this.data.moves[id] }
  target(u: Unit): Unit | null {
    const t = this.units[u.targetId]
    return t && t.hp > 0 ? t : null
  }
  enemies(u: Unit): Unit[] { return this.units.filter((o) => o.team !== u.team && o.hp > 0) }
  /** 体の縁から縁までの距離。重なっていれば0 */
  gap(a: Unit, b: Unit): number {
    return Math.max(0, Math.hypot(a.x - b.x, a.z - b.z) - this.form(a).radius - this.form(b).radius)
  }
  nearestEnemy(u: Unit): Unit | null {
    let best: Unit | null = null
    for (const o of this.enemies(u)) if (!best || this.gap(u, o) < this.gap(u, best)) best = o
    return best
  }
  /** いまボタンを押すと出る技 */
  currentMoves(u: Unit): { normal: string; big: string | null } { return this.form(u).moves[u.band] }
  energyMult(energy: number): number {
    const e = this.data.rules.energy
    return lerp(e.minMult, e.maxMult, clamp(energy / e.max, 0, 1))
  }
  totalTicks(m: Move): number { return m.windup + m.active + m.recovery }

  /** 技が当たる瞬間の、撃つ側の位置と向き。踏み込みの残りも見込む */
  strikePose(u: Unit): Pose {
    const a = u.action
    const radius = this.form(u).radius
    if (a.type !== 'move') return { x: u.x, z: u.z, facing: u.facing, radius, aimX: u.x, aimZ: u.z }
    const m = this.move(a.moveId)
    let left = a.dashLeft
    let aimX = a.aimX
    let aimZ = a.aimZ
    if (!a.aimed) {
      const aim = this.computeAim(u, m)
      left = aim.dash
      aimX = aim.x
      aimZ = aim.z
    }
    let x = u.x + Math.cos(u.facing) * left
    let z = u.z + Math.sin(u.facing) * left
    const lim = this.data.rules.arenaRadius - radius
    const d = Math.hypot(x, z)
    if (d > lim) { x *= lim / d; z *= lim / d }
    return { x, z, facing: u.facing, radius, aimX, aimZ }
  }

  private computeAim(u: Unit, m: Move): { x: number; z: number; dash: number } {
    const t = this.target(u)
    const r = this.form(u).radius
    const gap = t ? this.gap(u, t) : 0
    const dash = m.dash ? clamp(gap - m.dash.stopGap, 0, m.dash.max) : 0
    if (m.shape.type !== 'circle' || m.shape.at !== 'target') return { x: u.x, z: u.z, dash }
    // 円の縁が相手の体に触れる所まで届けばよいので、中心は射程の端まで
    const tr = t ? this.form(t).radius : 0
    const g = clamp(gap, m.shape.minRange ?? 0, m.shape.range ?? 0)
    const a = t ? Math.atan2(t.z - u.z, t.x - u.x) : u.facing
    const d = r + g + tr
    return { x: u.x + Math.cos(a) * d, z: u.z + Math.sin(a) * d, dash }
  }

  /** inputs は個体の番号順。足りない分は無入力 */
  step(inputs: Input[]): void {
    this.events = []
    if (this.over) { this.settle(); return }
    this.tick++
    for (const u of this.units) { u.px = u.x; u.pz = u.z; u.pfacing = u.facing }
    for (const u of this.units) if (u.hp > 0) this.readButtons(u, inputs[u.id] ?? NO_INPUT)
    for (const u of this.units) this.advance(u, inputs[u.id] ?? NO_INPUT)
    this.resolveHits()
    this.separate()
    for (const u of this.units) this.keepInArena(u)
    this.updateRanges(false)
    this.regen()
    this.checkEnd()
  }

  /** 決着の後。倒れる動きと、出しかけの技の終わりだけを進める。もう何も当たらない */
  private settle(): void {
    for (const u of this.units) {
      u.px = u.x
      u.pz = u.z
      u.pfacing = u.facing
      this.advance(u, NO_INPUT)
      this.keepInArena(u)
    }
    this.shots = []
  }

  private readButtons(u: Unit, input: Input): void {
    if (input.lock) this.cycleLock(u)
    // 技は、押した瞬間の距離帯(=画面に出ている技)で確定する
    if (input.normal) u.buffer = { button: 'move', moveId: this.currentMoves(u).normal, age: 0 }
    if (input.big) {
      const id = this.currentMoves(u).big
      if (!id) this.events.push({ type: 'denied', unit: u.id, reason: 'worstBand', button: 'big' })
      else if (u.energy < this.move(id).cost) this.events.push({ type: 'denied', unit: u.id, reason: 'energy', button: 'big' })
      else u.buffer = { button: 'move', moveId: id, age: 0 }
    }
    if (input.dodge) {
      if (u.energy < this.data.rules.dodge.cost) this.events.push({ type: 'denied', unit: u.id, reason: 'energy', button: 'dodge' })
      else u.buffer = { button: 'dodge', age: 0 }
    }
  }

  private cycleLock(u: Unit): void {
    const list = this.enemies(u)
    if (list.length === 0) return
    const i = list.findIndex((o) => o.id === u.targetId)
    u.targetId = list[(i + 1) % list.length].id
    u.band = plainBand(this.form(u), this.gap(u, this.units[u.targetId]))
    this.events.push({ type: 'lock', unit: u.id, target: u.targetId })
  }

  private advance(u: Unit, input: Input): void {
    if (u.freeze > 0) { u.freeze--; return }
    if (u.staggerGuard > 0) u.staggerGuard--
    if (u.hp <= 0) {
      if (u.action.type === 'down') u.action.t++
      this.applyKnock(u)
      return
    }
    if (!this.target(u)) {
      const t = this.nearestEnemy(u)
      if (t) u.targetId = t.id
    }
    if (u.action.type === 'idle' && u.buffer) this.startBuffered(u, input)
    if (u.buffer && ++u.buffer.age > this.data.rules.bufferTicks) u.buffer = null

    let moveScale = 1
    let turning = true
    const a = u.action
    switch (a.type) {
      case 'idle':
        break
      case 'move': {
        const m = this.move(a.moveId)
        moveScale = m.moveScale
        if (!a.aimed && a.t >= m.windup - m.aimLock) {
          // 固める直前に相手の方を向ききる
          const t = this.target(u)
          if (t) u.facing = Math.atan2(t.z - u.z, t.x - u.x)
          const aim = this.computeAim(u, m)
          a.aimed = true
          a.aimX = aim.x
          a.aimZ = aim.z
          a.dashLeft = aim.dash
          a.dashPerTick = aim.dash / Math.max(1, m.windup - a.t)
        }
        // 固めた後は動かない。描いた範囲と当たる範囲をずらさないため
        if (a.aimed) { turning = false; if (a.t < m.windup + m.active) moveScale = 0 }
        if (a.aimed && a.dashLeft > 0.001) {
          const d = Math.min(a.dashLeft, a.dashPerTick)
          u.x += Math.cos(u.facing) * d
          u.z += Math.sin(u.facing) * d
          a.dashLeft -= d
        }
        a.t++
        if (a.t === m.windup + 1) {
          a.dashLeft = 0
          this.events.push({ type: 'active', unit: u.id, moveId: a.moveId })
          if (m.shape.type === 'shot') this.fire(u, a.moveId, a.mult)
        }
        if (a.t >= this.totalTicks(m)) u.action = { type: 'idle' }
        break
      }
      case 'dodge': {
        const d = this.data.rules.dodge
        moveScale = 0
        a.t++
        if (a.t <= d.ticks) {
          // 出だしを速く、終わりを遅く
          const p = (n: number): number => 1 - (1 - n / d.ticks) ** 2
          const s = (p(a.t) - p(a.t - 1)) * d.distance
          u.x += a.dx * s
          u.z += a.dz * s
        }
        if (a.t >= d.ticks + d.recovery) u.action = { type: 'idle' }
        break
      }
      case 'stun':
        moveScale = 0
        turning = false
        if (++a.t >= a.ticks) { u.action = { type: 'idle' }; u.staggerGuard = this.data.rules.stagger.guardTicks }
        break
      case 'down':
        return
    }

    const len = Math.hypot(input.mx, input.mz)
    const k = len > 1 ? 1 / len : 1
    const speed = this.form(u).stats.speed * moveScale * this.retreatScale(u, input)
    const wx = input.mx * k * speed
    const wz = input.mz * k * speed
    const dx = wx - u.vx
    const dz = wz - u.vz
    const dl = Math.hypot(dx, dz)
    const step = this.data.rules.accel * DT
    const r = dl > step ? step / dl : 1
    u.vx += dx * r
    u.vz += dz * r
    if (moveScale === 0) { u.vx = 0; u.vz = 0 }
    u.x += u.vx * DT
    u.z += u.vz * DT
    this.applyKnock(u)

    if (turning) {
      const t = this.target(u)
      const want = t ? Math.atan2(t.z - u.z, t.x - u.x) : len > 0.1 ? Math.atan2(input.mz, input.mx) : u.facing
      const max = this.data.rules.turnRate * DT
      u.facing += clamp(angleDiff(u.facing, want), -max, max)
    }
  }

  /** 相手から離れる向きほど遅い。逃げながら撃つだけの戦い方に、追いつけるように */
  private retreatScale(u: Unit, input: Input): number {
    const t = this.target(u)
    const len = Math.hypot(input.mx, input.mz)
    if (!t || len < 0.01) return 1
    const dx = t.x - u.x
    const dz = t.z - u.z
    const away = -(input.mx * dx + input.mz * dz) / (len * (Math.hypot(dx, dz) || 1))
    return lerp(1, this.data.rules.backpedal, clamp(away, 0, 1))
  }

  private applyKnock(u: Unit): void {
    u.x += u.kx
    u.z += u.kz
    u.kx *= this.data.rules.stagger.knockDecay
    u.kz *= this.data.rules.stagger.knockDecay
  }

  private startBuffered(u: Unit, input: Input): void {
    const b = u.buffer!
    u.buffer = null
    if (b.button === 'dodge') {
      const d = this.data.rules.dodge
      if (u.energy < d.cost) return
      u.energy -= d.cost
      let dx = input.mx
      let dz = input.mz
      let len = Math.hypot(dx, dz)
      if (len < 0.15) { dx = -Math.cos(u.facing); dz = -Math.sin(u.facing); len = 1 }
      u.action = { type: 'dodge', t: 0, dx: dx / len, dz: dz / len, x0: u.x, z0: u.z, just: false }
      this.events.push({ type: 'dodge', unit: u.id })
      return
    }
    const m = this.move(b.moveId)
    if (m.kind === 'big' && u.energy < m.cost) return
    const mult = this.energyMult(u.energy)
    u.energy = Math.max(0, u.energy - m.cost)
    u.action = {
      type: 'move', moveId: b.moveId, t: 0, mult, aimed: false, aimX: u.x, aimZ: u.z,
      dashLeft: 0, dashPerTick: 0, hit: [], serial: this.nextSerial++,
    }
    this.events.push({ type: 'moveStart', unit: u.id, moveId: b.moveId })
  }

  private fire(u: Unit, moveId: string, mult: number): void {
    const s = this.move(moveId).shape
    if (s.type !== 'shot') return
    const dx = Math.cos(u.facing)
    const dz = Math.sin(u.facing)
    const r = this.form(u).radius
    const x = u.x + dx * r
    const z = u.z + dz * r
    this.shots.push({ id: this.nextShot++, ownerId: u.id, team: u.team, moveId, mult, x, z, px: x, pz: z, dx, dz, left: s.range - s.radius, age: 0 })
  }

  invulnerable(u: Unit): boolean {
    return u.action.type === 'dodge' && u.action.t <= this.data.rules.dodge.invuln
  }

  /**
   * 見切り。避けなければ当たっていた攻撃を、回避の出だしですり抜けたら、気力が戻る。
   * 動いた先ではなく、回避を始めた場所で見る。早めに外へ逃げた回避と、引きつけた回避を分けるため。
   * 1回の回避につき1度だけ。飛ぶ技は対象にしない(待つだけで得をしてしまう)
   */
  private readsAttack(u: Unit, m: Move, pose: Pose): boolean {
    const j = this.data.rules.dodge.just
    const a = u.action
    if (!j.on || a.type !== 'dodge' || a.just || a.t > j.ticks || !this.invulnerable(u)) return false
    if (!shapeHits(m, pose, a.x0, a.z0, this.form(u).radius)) return false
    a.just = true
    u.energy = Math.min(this.data.rules.energy.max, u.energy + j.energy)
    return true
  }

  /** いまの距離で出る大技が、ロック中の相手に届くか。届かないときは、画面のボタンを暗くする */
  bigReaches(u: Unit): boolean {
    const t = this.target(u)
    const id = this.currentMoves(u).big
    return t !== null && id !== null && this.gap(u, t) <= trueReach(this.move(id), this.form(u).radius, this.form(t).radius)
  }

  /** 大技が、もう止められない段階に入っているか */
  committed(u: Unit): boolean {
    const a = u.action
    if (a.type !== 'move' || !a.aimed) return false
    const m = this.move(a.moveId)
    return m.kind === 'big' && a.t <= m.windup + m.active
  }

  private resolveHits(): void {
    // 全員分を集めてから当てる。番号の若い方が有利にならないように
    const found: { from: Unit; to: Unit; moveId: string; mult: number; dx: number; dz: number; direct: boolean }[] = []
    for (const u of this.units) {
      const a = u.action
      if (a.type !== 'move' || u.hp <= 0 || u.freeze > 0) continue
      const m = this.move(a.moveId)
      if (m.shape.type === 'shot' || a.t <= m.windup || a.t > m.windup + m.active) continue
      const pose = this.strikePose(u)
      for (const o of this.units) {
        // 通常技は敵だけ、大技は味方同士でも当たる(設計書2章 群れとの戦い)
        if (o === u || o.hp <= 0 || a.hit.includes(o.id)) continue
        if (o.team === u.team && m.kind !== 'big') continue
        if (o.team !== u.team && this.readsAttack(o, m, pose)) {
          a.hit.push(o.id)
          this.events.push({ type: 'evade', unit: o.id, just: true })
          continue
        }
        if (!shapeHits(m, pose, o.x, o.z, this.form(o).radius)) continue
        a.hit.push(o.id)
        if (this.invulnerable(o)) { this.events.push({ type: 'evade', unit: o.id, just: false }); continue }
        const cx = m.shape.type === 'circle' ? (m.shape.at === 'target' ? a.aimX : u.x) : u.x
        const cz = m.shape.type === 'circle' ? (m.shape.at === 'target' ? a.aimZ : u.z) : u.z
        let dx = o.x - cx
        let dz = o.z - cz
        const l = Math.hypot(dx, dz)
        if (l < 2) { dx = o.x - u.x; dz = o.z - u.z }
        const n = Math.hypot(dx, dz) || 1
        found.push({ from: u, to: o, moveId: a.moveId, mult: a.mult, dx: dx / n, dz: dz / n, direct: true })
      }
    }
    for (const s of this.shots) {
      const m = this.move(s.moveId)
      if (m.shape.type !== 'shot') continue
      s.px = s.x
      s.pz = s.z
      const d = Math.min(s.left, m.shape.speed * DT)
      s.x += s.dx * d
      s.z += s.dz * d
      s.left -= d
      s.age++
      for (const o of this.units) {
        if (o.hp <= 0 || o.team === s.team) continue
        // 1ティックで進んだ線分と体の距離
        const rx = o.x - s.px
        const rz = o.z - s.pz
        const f = clamp(rx * s.dx + rz * s.dz, 0, d)
        if (Math.hypot(rx - s.dx * f, rz - s.dz * f) > m.shape.radius + this.form(o).radius) continue
        if (this.invulnerable(o)) { if (s.age % 4 === 1) this.events.push({ type: 'evade', unit: o.id, just: false }); continue }
        found.push({ from: this.units[s.ownerId], to: o, moveId: s.moveId, mult: s.mult, dx: s.dx, dz: s.dz, direct: false })
        s.left = 0
        break
      }
    }
    this.shots = this.shots.filter((s) => s.left > 0.001)
    for (const h of found) this.applyHit(h.from, h.to, h.moveId, h.mult, h.dx, h.dz, h.direct)
  }

  private applyHit(from: Unit, to: Unit, moveId: string, mult: number, dx: number, dz: number, direct: boolean): void {
    if (to.hp <= 0) return
    const m = this.move(moveId)
    const damage = m.power * mult * this.form(from).stats.power
    to.hp = Math.max(0, to.hp - damage)
    // 大技は、向きと範囲が固まった後は止まらない。描いた危険色の場所に必ず出る
    const steady = this.committed(to)
    const k = steady ? 0 : m.knock * (1 - this.data.rules.stagger.knockDecay)
    to.kx += dx * k
    to.kz += dz * k
    to.freeze = Math.max(to.freeze, m.hitstop)
    if (direct) from.freeze = Math.max(from.freeze, m.hitstop)
    const ko = to.hp <= 0
    if (ko) {
      to.action = { type: 'down', t: 0 }
      to.buffer = null
    } else if (!steady && (to.staggerGuard === 0 || m.kind === 'big')) {
      const stun: Action = { type: 'stun', t: 0, ticks: m.stun }
      if (to.action.type !== 'stun' || to.action.ticks - to.action.t < m.stun) to.action = stun
      to.vx = to.vz = 0
    }
    this.hits.push({ tick: this.tick, from: from.id, to: to.id, moveId, damage })
    this.events.push({ type: 'hit', from: from.id, to: to.id, moveId, damage, x: to.x - dx * this.form(to).radius, z: to.z - dz * this.form(to).radius, ko })
  }

  /** 体の押し合い。回避中はすり抜ける */
  private separate(): void {
    for (let i = 0; i < this.units.length; i++) {
      for (let j = i + 1; j < this.units.length; j++) {
        const a = this.units[i]
        const b = this.units[j]
        if (a.hp <= 0 || b.hp <= 0 || a.action.type === 'dodge' || b.action.type === 'dodge') continue
        const ra = this.form(a).radius
        const rb = this.form(b).radius
        let dx = b.x - a.x
        let dz = b.z - a.z
        let d = Math.hypot(dx, dz)
        const over = ra + rb - d
        if (over <= 0) continue
        if (d < 0.001) { dx = 1; dz = 0; d = 1 }
        // 大きい方ほど動かない
        const wa = (rb * rb) / (ra * ra + rb * rb)
        a.x -= (dx / d) * over * wa
        a.z -= (dz / d) * over * wa
        b.x += (dx / d) * over * (1 - wa)
        b.z += (dz / d) * over * (1 - wa)
      }
    }
  }

  private keepInArena(u: Unit): void {
    const lim = this.data.rules.arenaRadius - this.form(u).radius
    const d = Math.hypot(u.x, u.z)
    if (d > lim) { u.x *= lim / d; u.z *= lim / d }
  }

  private updateRanges(first: boolean): void {
    for (const u of this.units) {
      if (u.hp <= 0) continue
      const t = this.target(u) ?? this.nearestEnemy(u)
      if (!t) { u.engaged = false; continue }
      const g = this.gap(u, t)
      const f = this.form(u)
      const band = first ? plainBand(f, g) : nextBand(f, u.band, g, this.data.rules.bandMargin)
      if (band !== u.band) {
        u.band = band
        if (!first) this.events.push({ type: 'band', unit: u.id, band })
      }
      u.outOfRange = g > gapRange(this.move(f.moves[band].normal), f.radius).max
      // 群れが相手のときは、一番近い敵との距離で決める
      const near = this.nearestEnemy(u)!
      u.engaged = this.gap(u, near) <= Math.max(longestReach(this.data, f), longestReach(this.data, this.form(near)))
    }
  }

  private regen(): void {
    for (const u of this.units) {
      if (u.hp <= 0 || !u.engaged) continue
      u.energy = Math.min(this.data.rules.energy.max, u.energy + this.form(u).stats.regen * DT)
    }
  }

  private checkEnd(): void {
    const alive = new Set(this.units.filter((u) => u.hp > 0).map((u) => u.team))
    if (alive.size > 1) return
    this.over = true
    this.winner = alive.size === 1 ? [...alive][0] : null
    this.events.push({ type: 'end', winner: this.winner })
  }
}

/** 1対1を左右に並べて始める */
export function duel(data: GameData, a: string, b: string, gap = data.rules.startGap): Battle {
  const d = gap + data.forms[a].radius + data.forms[b].radius
  return new Battle(data, [
    { team: 0, formId: a, x: -d / 2, z: 0 },
    { team: 1, formId: b, x: d / 2, z: 0 },
  ])
}

export type { Band }
