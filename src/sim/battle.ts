import type { Action, Blow, DodgeSpec, Form, GameData, HitRecord, Input, Move, Pose, Shape, Shot, SimEvent, Thing, ThingSpec, Trait, Unit } from './types.ts'
import { NO_INPUT } from './types.ts'
import { gapRange, longestReach, might, nextBand, plainBand, trueReach } from './data.ts'
import { TAU, angleDiff, clamp, lerp } from './math.ts'
import { atTarget, distToShape, farther, live, segDist } from './shapes.ts'

const DT = 1 / 60
/** 次の1体が出る場所を探す細かさ */
const RINGS = 8
const SPOKES = 24
/** 次の1体が出る場所から、通れない物までと、相手の残した物までの、空けておく長さ */
const CLEAR = 8
const WARD = 40
/** 置いた岩と戦場の端の間が、これより狭ければ、砕けて残らない。体が挟まるのを防ぐ */
const ALLEY = 30
/** 足をとる物は、この半径までの体に、いちばん強く効く */
const LIGHT = 14
/** 相手の背後に出られないとき、ずらして試す角度(度) */
const BEHIND = [0, 30, -30, 60, -60, 90, -90, 130, -130, 180]
const NO_TRAIT: Trait = {}

type Acting = Extract<Action, { type: 'move' }>
/** 1ティック分の、当たる所。体から出ている技も、体から離れた攻撃も、ここで同じ形にする */
interface Swing { from: Unit; team: number; moveId: string; m: Move; shape: Shape; pose: Pose; hit: number[]; mult: number; direct: boolean; serial: number }
/** via: どう届いたか。body: 体から出ている技 / blow: 体から離れた攻撃 / shot: 飛ぶ技 */
interface Found { from: Unit; to: Unit; moveId: string; mult: number; dx: number; dz: number; via: 'body' | 'blow' | 'shot'; serial: number }
/** 攻撃の範囲と、それを出す位置。表示も、当たりの判定も、AIも、これだけを見る */
export interface Strike { shape: Shape; pose: Pose }

export interface Entry { team: number; formId: string; x: number; z: number }

/**
 * 戦う場所。x, z は戦場の中心。land は、もとからある地形(どちらの側の物でもない)。
 * walk があれば、戦わずに歩きまわる場所。この四角の中を動き、誰も誰かを狙わず、技も体には当たらない
 */
export interface Site { x: number; z: number; land?: Thing[]; walk?: { x0: number; z0: number; x1: number; z1: number } }

/** もとからある地形の側。0 と 1 のどちらの敵でもあり、どちらからも壊せない */
export const LAND = 2

/** 出だしを速く、終わりを遅く進むとき、t ティック目に進む割合 */
const ease = (t: number, ticks: number): number => (1 - (t - 1) / ticks) ** 2 - (1 - t / ticks) ** 2

/** 当たった体が押される向き。円は中心から外へ、帯は奥へ、転がる体は横へ、引き寄せる技は逆へ */
function pushWay(s: Swing, o: Unit): { dx: number; dz: number } {
  const c = Math.cos(s.pose.facing)
  const n = Math.sin(s.pose.facing)
  const rx = o.x - s.pose.x
  const rz = o.z - s.pose.z
  let dx = rx
  let dz = rz
  if (s.shape.type === 'bar') { dx = c; dz = n }
  else if (s.m.path === 'roll') {
    const side = -rx * n + rz * c >= 0 ? 1 : -1
    dx = c * 0.5 - n * side
    dz = n * 0.5 + c * side
  } else if (atTarget(s.shape)) {
    const ox = o.x - s.pose.aimX
    const oz = o.z - s.pose.aimZ
    if (Math.hypot(ox, oz) >= 2) { dx = ox; dz = oz }
    // 真上に落ちたときは、落ちてきた向きへ
    else if (Math.hypot(rx, rz) < 2) { dx = c; dz = n }
  }
  if (s.m.pull !== undefined) { dx = -rx; dz = -rz }
  const l = Math.hypot(dx, dz) || 1
  return { dx: dx / l, dz: dz / l }
}

export class Battle {
  data: GameData
  units: Unit[] = []
  shots: Shot[] = []
  /** 体から離れて、後から当たる攻撃 */
  blows: Blow[] = []
  /** 場に残っている物 */
  things: Thing[] = []
  /** 直前の step で起きたこと */
  events: SimEvent[] = []
  hits: HitRecord[] = []
  tick = 0
  over = false
  winner: number | null = null
  /** まだ出ていない控え。team ごとに、出る順 */
  reserves: string[][]
  /** 次の1体が出るまでの残り。控えを待っていなければ0 */
  relief: number[]
  /** 型ごとの、始めたときの体力 */
  private full: Record<string, number>
  private nextShot = 1
  private nextBlow = 1
  private nextThing = 1
  private nextSerial = 1
  /** 気力が足りないまま出した技の通し番号 */
  private faint = new Set<number>()
  /** 全員を1体ずつ動かしている間か。この間、ほかの個体は、ティックの始めの姿で見る。番号の若い方が有利にならないように */
  private early = false
  /** ティックの始めに、消えていた個体 */
  private gone: boolean[] = []
  /** 全員が動き終わってから置く物 */
  private drops: (() => void)[] = []
  private settled = false
  readonly site: Site

  /** reserves: 場の個体が全員倒れたら、先頭から1体ずつ出る */
  constructor(data: GameData, entries: Entry[], reserves: string[][] = [], site: Site = { x: 0, z: 0 }) {
    this.data = data
    this.site = site
    this.things = [...(site.land ?? [])]
    this.reserves = [0, 1].map((t) => [...(reserves[t] ?? [])])
    this.relief = [0, 0]
    this.full = Object.fromEntries(Object.entries(data.forms).map(([id, f]) => [id, f.stats.hp]))
    for (const e of entries) this.place(e)
    for (const u of this.units) this.face(u)
    this.updateRanges(true)
  }

  private place(e: Entry): Unit {
    const hp = this.full[e.formId]
    const u: Unit = {
      id: this.units.length, team: e.team, slot: this.units.filter((o) => o.team === e.team).length, formId: e.formId,
      x: e.x, z: e.z, px: e.x, pz: e.z, vx: 0, vz: 0, kx: 0, kz: 0,
      facing: 0, pfacing: 0,
      hp, maxHp: hp, energy: this.data.rules.energy.start,
      targetId: -1, lockTick: -Infinity, band: 'far', outOfRange: false,
      action: { type: 'idle' }, freeze: 0, staggerGuard: 0, buffer: null, engaged: false,
      held: 0, holdGuard: 0, lureGuard: 0, rush: 0, soaked: 0, reeled: 0,
    }
    this.units.push(u)
    return u
  }

  private face(u: Unit): void {
    const t = this.nearestEnemy(u)
    if (t) u.targetId = t.id
    u.facing = u.pfacing = t ? Math.atan2(t.z - u.z, t.x - u.x) : Math.atan2(this.site.z - u.z, this.site.x - u.x)
  }

  /** 戦わずに歩きまわっている間か */
  get calm(): boolean { return this.site.walk !== undefined }

  /** 半径 r の体が居られる所。端の外なら、中へ戻した所 */
  inside(x: number, z: number, r: number): { x: number; z: number } {
    const { x: cx, z: cz, walk } = this.site
    if (walk) return { x: clamp(x, walk.x0 + r, walk.x1 - r), z: clamp(z, walk.z0 + r, walk.z1 - r) }
    const k = Math.min(1, (this.data.rules.arenaRadius - r) / (Math.hypot(x - cx, z - cz) || 1))
    return { x: cx + (x - cx) * k, z: cz + (z - cz) * k }
  }

  /** 戦場の端までの近さ。真ん中で0、半径 r の体が端に触れると1 */
  edge(x: number, z: number, r: number): number {
    return this.calm ? 0 : Math.hypot(x - this.site.x, z - this.site.z) / (this.data.rules.arenaRadius - r)
  }

  form(u: Unit): Form { return this.data.forms[u.formId] }
  move(id: string): Move { return this.data.moves[id] }
  dodgeOf(u: Unit): DodgeSpec { return this.data.species[this.form(u).main].dodge }
  /** その技に効く、サブの特性 */
  traitOf(u: Unit, m: Move): Trait { return m.unique ? NO_TRAIT : this.data.species[this.form(u).sub].trait }
  spec(w: Thing): ThingSpec { return w.spec ?? this.data.things[w.kind] }
  target(u: Unit): Unit | null {
    const t = this.units[u.targetId]
    return t && t.hp > 0 ? t : null
  }
  enemies(u: Unit): Unit[] { return this.calm ? [] : this.units.filter((o) => o.team !== u.team && o.hp > 0) }
  /** 体の縁から縁までの距離。重なっていれば0 */
  gap(a: Unit, b: Unit): number {
    const p = this.at(a)
    const q = this.at(b)
    return Math.max(0, Math.hypot(p.x - q.x, p.z - q.z) - this.form(a).radius - this.form(b).radius)
  }
  /** ほかの個体から見た、その個体の居場所と向き */
  private at(u: Unit): { x: number; z: number; facing: number } {
    return this.early ? { x: u.px, z: u.pz, facing: u.pfacing } : u
  }
  nearestEnemy(u: Unit): Unit | null {
    let best: Unit | null = null
    for (const o of this.enemies(u)) if (!best || this.gap(u, o) < this.gap(u, best)) best = o
    return best
  }
  /** その側の、いま見るべき1体。場に居る個体、居なければ最後に倒れた個体 */
  lead(team: number): Unit {
    const list = this.units.filter((u) => u.team === team)
    return list.find((u) => u.hp > 0) ?? list[list.length - 1]
  }
  /** 吹き飛ぶ距離の倍率。小さい体の技は、大きい相手をあまり押せない */
  knockScale(from: Form, to: Form): number {
    const s = this.data.rules.stagger.size
    return clamp(Math.sqrt(from.radius / to.radius), s.min, s.max)
  }
  /** いまボタンを押すと出る技 */
  currentMoves(u: Unit): { normal: string; big: string | null } { return this.form(u).moves[u.band] }
  energyMult(energy: number): number {
    const e = this.data.rules.energy
    return lerp(e.minMult, e.maxMult, clamp(energy / e.max, 0, 1))
  }
  /** 技を出した体が、当たりの間ずっと動けない長さ。後から当たる技は、放したらすぐ次へ移る */
  liveTicks(m: Move): number { return m.delay === undefined ? m.active : 1 }
  totalTicks(m: Move): number { return m.windup + this.liveTicks(m) + m.recovery }

  /** いま出している技の、範囲の全体と、当たる瞬間の位置と向き。踏み込みの残りも見込む */
  strike(u: Unit): Strike {
    const a = u.action
    const radius = this.form(u).radius
    if (a.type !== 'move') return { shape: { type: 'none', range: 0 }, pose: { x: u.x, z: u.z, facing: u.facing, radius, aimX: u.x, aimZ: u.z } }
    const m = this.move(a.moveId)
    const aim = a.aimed ? null : this.computeAim(u, m)
    const aimX = aim ? aim.x : a.aimX
    const aimZ = aim ? aim.z : a.aimZ
    if (m.path === 'roll' && m.shape.type === 'line') {
      // 体は動いていくが、範囲は転がり始めた所から描く
      const x = aim ? u.x : a.x0
      const z = aim ? u.z : a.z0
      return { shape: { ...m.shape, outer: aim ? this.span(u, m.shape.outer) : a.span }, pose: { x, z, facing: u.facing, radius, aimX, aimZ } }
    }
    const { x, z } = aim ? this.dashEnd(u, aim.dash) : { x: u.x + Math.cos(a.dashWay) * a.dashLeft, z: u.z + Math.sin(a.dashWay) * a.dashLeft }
    return { shape: m.shape, pose: { x, z, facing: u.facing, radius, aimX, aimZ } }
  }

  /** 踏み込んだ先。戦場の外なら、中へ戻した所 */
  private dashEnd(u: Unit, dash: number): { x: number; z: number } {
    return this.inside(u.x + Math.cos(u.facing) * dash, u.z + Math.sin(u.facing) * dash, this.form(u).radius)
  }

  /** 前へ転がれる長さ。戦場の端で止まる */
  private span(u: Unit, max: number): number {
    const lim = this.data.rules.arenaRadius - this.form(u).radius
    const x = u.x - this.site.x
    const z = u.z - this.site.z
    const along = x * Math.cos(u.facing) + z * Math.sin(u.facing)
    return clamp(Math.sqrt(Math.max(0, along * along + lim * lim - x * x - z * z)) - along, 0, max)
  }

  /** 向く先、狙う先。おとりに引きつけられている間は、おとりの方になる */
  aimAt(u: Unit): { x: number; z: number; radius: number } | null {
    const a = u.action
    const t = a.type === 'move' && a.focus >= 0 && this.units[a.focus].hp > 0 ? this.units[a.focus] : this.target(u)
    if (!t) return null
    const lure = this.things.length ? this.things.find((w) => w.ownerId === t.id && w.prey.includes(u.id)) : undefined
    const p = lure ?? this.at(t)
    return { x: p.x, z: p.z, radius: this.form(t).radius }
  }

  private computeAim(u: Unit, m: Move): { x: number; z: number; dash: number } {
    const t = this.aimAt(u)
    const r = this.form(u).radius
    const far = t ? Math.hypot(t.x - u.x, t.z - u.z) : 0
    const gap = t ? Math.max(0, far - r - t.radius) : 0
    // 縛られている間は、その場で出す
    let dash = m.dash && u.held === 0 ? clamp(gap - m.dash.stopGap, 0, m.dash.max) : 0
    // 通常技の踏み込みは、通れない物の手前で止まる。大技は突き破る
    if (dash > 0 && m.kind === 'normal') dash = this.clearWay(u, dash)
    if (!atTarget(m.shape)) return { x: u.x, z: u.z, dash }
    // 範囲の縁が相手の体に触れる所まで届けばよいので、中心は射程の端まで
    const g = clamp(gap, m.shape.minRange ?? 0, m.shape.range ?? 0)
    const a = t ? Math.atan2(t.z - u.z, t.x - u.x) : u.facing
    const d = r + g + (t ? t.radius : 0)
    let x = u.x + Math.cos(a) * d
    let z = u.z + Math.sin(a) * d
    if (m.path === 'leap') {
      // 体が落ちる技は、体が収まる所にしか落ちない
      ;({ x, z } = this.inside(x, z, r))
    }
    return { x, z, dash }
  }

  /** その向きへ、通れない物に当たらずに進める長さ */
  private clearWay(u: Unit, max: number, way = u.facing): number {
    let best = max
    const c = Math.cos(way)
    const s = Math.sin(way)
    for (const w of this.things) {
      if (!this.bars(w, u)) continue
      // 触れていても、離れていく向きなら止めない
      let last = this.toThing(w, u.x, u.z)
      for (let d = 4; d <= best + 4; d += 4) {
        const k = Math.min(d, best)
        const now = this.toThing(w, u.x + c * k, u.z + s * k)
        if (now < this.form(u).radius && now < last) { best = Math.max(0, d - 4); break }
        last = now
      }
    }
    return best
  }

  /** その物は、この個体の体を通さないか */
  bars(w: Thing, u: Unit): boolean {
    const solid = this.spec(w).solid
    return solid === 'all' || (solid === 'foe' && w.team !== u.team)
  }

  /** 点から、物の縁までの距離。中なら負 */
  toThing(w: Thing, x: number, z: number): number {
    const p = this.spec(w)
    const h = p.halfLength ?? 0
    const c = Math.cos(w.angle) * h
    const s = Math.sin(w.angle) * h
    return segDist(x, z, w.x - c, w.z - s, w.x + c, w.z + s) - p.radius
  }

  /** inputs は個体の番号順。足りない分は無入力 */
  step(inputs: Input[]): void {
    this.events = []
    if (this.over) { this.settle(); return }
    this.tick++
    for (const u of this.units) { u.px = u.x; u.pz = u.z; u.pfacing = u.facing }
    for (const u of this.units) if (u.hp > 0) this.readButtons(u, inputs[u.id] ?? NO_INPUT)
    this.gone = this.units.map((u) => this.away(u))
    this.early = true
    for (const u of this.units) this.advance(u, inputs[u.id] ?? NO_INPUT)
    this.early = false
    for (const put of this.drops.splice(0)) put()
    if (!this.calm) {
      this.stepBlows()
      this.stepThings()
      this.resolveHits()
    }
    this.separate()
    this.blockBodies()
    for (const u of this.units) this.keepInArena(u)
    this.updateRanges(false)
    this.regen()
    if (this.calm) return
    this.relieve()
    this.checkEnd()
  }

  /** 決着の後。倒れる動きと、出しかけの技の終わりだけを進める。もう何も当たらない */
  private settle(): void {
    if (!this.settled) {
      this.settled = true
      // まだ出ていない技は取りやめる。跳んでいる体だけは、着くまで動かす
      for (const u of this.units) {
        const a = u.action
        u.buffer = null
        if (a.type !== 'move') continue
        a.chain = false
        if (a.t <= this.move(a.moveId).windup && !this.passes(u)) u.action = { type: 'idle' }
      }
    }
    for (const u of this.units) {
      u.px = u.x
      u.pz = u.z
      u.pfacing = u.facing
      this.advance(u, NO_INPUT)
      this.keepInArena(u)
    }
    this.shots = []
    this.blows = []
  }

  private readButtons(u: Unit, input: Input): void {
    if (this.calm) {
      if (input.dodge && u.energy >= this.dodgeOf(u).cost) u.buffer = { button: 'dodge', age: 0 }
      return
    }
    if (input.lock) this.switchLock(u)
    // 技は、押した瞬間の距離帯(=画面に出ている技)で確定する
    if (input.normal) u.buffer = { button: 'move', moveId: this.currentMoves(u).normal, age: 0 }
    if (input.big) {
      const id = this.currentMoves(u).big
      if (!id) this.events.push({ type: 'denied', unit: u.id, reason: 'worstBand', button: 'big' })
      else if (this.rooted(u, this.move(id))) this.events.push({ type: 'denied', unit: u.id, reason: 'held', button: 'big' })
      else if (u.energy < this.move(id).cost) this.events.push({ type: 'denied', unit: u.id, reason: 'energy', button: 'big' })
      else u.buffer = { button: 'move', moveId: id, age: 0 }
    }
    if (input.dodge) {
      if (u.held > 0) this.events.push({ type: 'denied', unit: u.id, reason: 'held', button: 'dodge' })
      else if (u.energy < this.dodgeOf(u).cost) this.events.push({ type: 'denied', unit: u.id, reason: 'energy', button: 'dodge' })
      else u.buffer = { button: 'dodge', age: 0 }
    }
  }

  /** 縛られていて、体ごと動く技を出せないか */
  rooted(u: Unit, m: Move): boolean { return u.held > 0 && m.path !== undefined }

  /** 1回目は一番近い敵へ。続けて押すか、もう一番近い敵を見ていれば、時計回りで次の敵へ */
  private switchLock(u: Unit): void {
    const near = this.nearestEnemy(u)
    if (!near) return
    const cur = this.target(u)
    let next = near
    if (cur && (cur === near || this.tick - u.lockTick <= this.data.rules.lockCycleTicks)) {
      const from = Math.atan2(cur.z - u.z, cur.x - u.x)
      let least = Infinity
      for (const o of this.enemies(u)) {
        if (o === cur) continue
        const d = angleDiff(from, Math.atan2(o.z - u.z, o.x - u.x))
        const turn = d > 0 ? d : d + TAU
        if (turn < least) { least = turn; next = o }
      }
    }
    u.lockTick = this.tick
    u.targetId = next.id
    u.band = plainBand(this.form(u), this.gap(u, next))
    this.events.push({ type: 'lock', unit: u.id, target: next.id })
  }

  /** 場の個体が全員倒れた側は、少し間をおいて、控えの先頭が出る。勝ち残った側の体力と気力はそのまま */
  private relieve(): void {
    const ready: number[] = []
    for (const team of [0, 1]) {
      if (this.reserves[team].length === 0 || this.units.some((u) => u.team === team && u.hp > 0)) continue
      if (this.relief[team] === 0) this.relief[team] = this.data.rules.relief.wait + 1
      if (--this.relief[team] === 0) ready.push(team)
    }
    // 同時に出るときは、場所を決めてから並べる。番号の若い方が有利にならないように
    const spots = ready.map((team) => {
      const formId = this.reserves[team].shift()!
      return { team, formId, ...this.spot(team, this.data.forms[formId]) }
    })
    const fresh = spots.map((s) => this.place(s))
    for (const u of fresh) {
      u.action = { type: 'enter', t: 0 }
      this.face(u)
      this.events.push({ type: 'enter', unit: u.id })
    }
    if (fresh.length) this.updateRanges(false)
  }

  /** 次の1体が出る場所。一番近い敵と、始めと同じだけ離れた所のうち、倒れた場所に近い方 */
  private spot(team: number, form: Form): { x: number; z: number } {
    const { startGap, arenaRadius } = this.data.rules
    const foes = this.units.filter((u) => u.team !== team && u.hp > 0)
    const side = team === 0 ? -1 : 1
    const home = { x: this.site.x + side * (startGap / 2 + form.radius), z: this.site.z }
    const fell = foes.length ? this.lead(team) : home
    const lim = arenaRadius - form.radius
    let best = { x: this.site.x, z: this.site.z }
    let top = -Infinity
    // 相手が居ないときは、始めの場所がふさがっていなければそこ、ふさがっていればその近く
    for (let r = foes.length ? 0 : -1; r <= RINGS; r++) {
      for (let i = 0; i < SPOKES; i++) {
        const a = (i / SPOKES) * TAU
        const x = r < 0 ? home.x : this.site.x + (Math.cos(a) * lim * r) / RINGS
        const z = r < 0 ? home.z : this.site.z + (Math.sin(a) * lim * r) / RINGS
        const near = foes.length ? Math.min(...foes.map((o) => Math.hypot(o.x - x, o.z - z) - this.form(o).radius - form.radius)) : startGap
        if (this.things.some((w) => this.toThing(w, x, z) < form.radius + (this.spec(w).solid ? CLEAR : w.team !== team && this.spec(w).slow ? WARD - this.spec(w).radius : -Infinity))) continue
        const score = -Math.abs(near - startGap) - 0.05 * Math.hypot(fell.x - x, fell.z - z)
        if (score > top + 1e-9) { top = score; best = { x, z } }
      }
    }
    return best
  }

  private advance(u: Unit, input: Input): void {
    if (u.freeze > 0) { u.freeze--; return }
    if (u.staggerGuard > 0) u.staggerGuard--
    if (u.rush > 0) u.rush--
    if (u.lureGuard > 0) u.lureGuard--
    if (u.held > 0) { if (--u.held === 0) u.holdGuard = this.data.rules.holdGuard } else if (u.holdGuard > 0) u.holdGuard--
    if (u.hp <= 0) {
      if (u.action.type === 'down') u.action.t++
      this.applyKnock(u)
      return
    }
    if (!this.target(u)) {
      const t = this.nearestEnemy(u)
      if (t) u.targetId = t.id
    }
    if (u.buffer && (u.action.type === 'idle' || this.canChain(u))) this.startBuffered(u, input)
    // 続けて跳べる型は、跳んでいる間に押した2回目を、着くまで覚えておく
    const waiting = u.buffer?.button === 'dodge' && u.action.type === 'dodge' && u.action.n < (this.dodgeOf(u).chain ?? 1)
    if (u.buffer && !waiting && ++u.buffer.age > this.data.rules.bufferTicks) u.buffer = null

    let moveScale = 1
    let turning = true
    const a = u.action
    switch (a.type) {
      case 'idle':
        break
      case 'move': {
        const m = this.move(a.moveId)
        moveScale = m.moveScale
        const live = this.liveTicks(m)
        if (m.slip) this.slip(u, a, m, m.slip)
        if (!a.aimed && a.t >= m.windup - m.aimLock) this.lockAim(u, a, m, input)
        // 固めた後は動かない。描いた範囲と当たる範囲をずらさないため
        if (a.aimed) { turning = false; if (a.t < m.windup + live) moveScale = 0 }
        if (a.aimed && a.dashLeft > 0.001) {
          const d = Math.min(a.dashLeft, a.dashPerTick)
          u.x += Math.cos(a.dashWay) * d
          u.z += Math.sin(a.dashWay) * d
          a.dashLeft -= d
        }
        a.t++
        if (a.aimed) this.travel(u, a, m)
        if (a.t === m.windup + 1) this.release(u, a, m)
        if (a.chain && a.t >= m.windup + live && this.units[a.focus].hp > 0) this.begin(u, m.next!, a.mult, a.focus)
        else if (a.t >= m.windup + live + Math.ceil(m.recovery * (a.quick ? this.traitOf(u, m).quick!.recovery : 1))) u.action = { type: 'idle' }
        break
      }
      case 'dodge': {
        const d = this.dodgeOf(u)
        moveScale = 0
        a.t++
        if (a.t <= d.ticks && d.distance > 0) {
          // 歩きまわる間は、回避でも物をすり抜けない。岩や水を、どの種でも越えられてしまうため
          const s = this.calm ? this.clearWay(u, ease(a.t, d.ticks) * d.distance, Math.atan2(a.dz, a.dx)) : ease(a.t, d.ticks) * d.distance
          u.x += a.dx * s
          u.z += a.dz * s
        }
        if (a.t >= d.ticks + (a.n > 1 ? d.tired ?? d.recovery : d.recovery)) u.action = { type: 'idle' }
        break
      }
      case 'stun':
        moveScale = 0
        turning = false
        if (++a.t >= a.ticks) { u.action = { type: 'idle' }; u.staggerGuard = this.data.rules.stagger.guardTicks }
        break
      case 'enter':
        moveScale = 0
        if (++a.t >= this.data.rules.relief.enter) u.action = { type: 'idle' }
        break
      case 'down':
        return
    }

    if (u.held > 0) moveScale = 0
    const len = Math.hypot(input.mx, input.mz)
    const k = len > 1 ? 1 / len : 1
    const speed = this.form(u).stats.speed * moveScale * this.retreatScale(u, input) * this.footing(u)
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

    if (turning) this.turn(u, input)
  }

  /** 足元の物による、歩く速さの倍率。重なっていても、いちばん強い1つだけが効く */
  footing(u: Unit): number {
    let slow = 1
    for (const w of this.things) {
      const p = this.spec(w)
      if (p.slow !== undefined && w.team !== u.team && this.toThing(w, u.x, u.z) < 0) slow = Math.min(slow, p.slow)
    }
    return 1 - (1 - slow) * Math.min(1, LIGHT / this.form(u).radius)
  }

  /** 攻撃の範囲を固める。ここから先、範囲は動かない */
  private lockAim(u: Unit, a: Acting, m: Move, input: Input): void {
    // 固める直前に、一度だけ大きく向き直る。すばやい型は向ききり、鈍い型は背中を取られたまま
    this.turn(u, input, this.data.rules.aimTurnTicks)
    const aim = this.computeAim(u, m)
    a.aimed = true
    a.aimX = aim.x
    a.aimZ = aim.z
    a.x0 = u.x
    a.z0 = u.z
    // 着く所は、ここで決めたら動かさない。端では、端に沿う向きへ真っすぐ踏み込む
    const end = this.dashEnd(u, aim.dash)
    a.dashLeft = aim.dash > 0 ? Math.hypot(end.x - u.x, end.z - u.z) : 0
    a.dashWay = Math.atan2(end.z - u.z, end.x - u.x)
    a.dashPerTick = a.dashLeft / Math.max(1, m.windup - a.t)
    if (m.path === 'roll' && m.shape.type === 'line') a.span = this.span(u, m.shape.outer)
    // 固まる前に押されていた勢いも、ここで止める
    if (m.kind === 'big') u.kx = u.kz = 0
  }

  /** 背後へ回る技。消えるときに物を残し、しばらくしてから相手の背後に現れる */
  private slip(u: Unit, a: Acting, m: Move, s: { at: number; ticks: number }): void {
    if (a.t === s.at && m.leave) this.leave(u, m.leave, u.x, u.z, u.facing, a.mult)
    // まだ消えている最後の1ティックで移る。元の場所に、姿も当たりも戻らない
    if (a.t === s.at + s.ticks - 2) this.slipBehind(u, m)
  }

  /** 狙った相手の背後へ移る。戦場の端で背後が空いていなければ、横へ回る。遠すぎれば、手前までしか行けない */
  private slipBehind(u: Unit, m: Move): void {
    const t = this.target(u)
    const r = this.form(u).radius
    if (!t || this.gap(u, t) > (m.range ?? 0)) {
      u.x += Math.cos(u.facing) * (m.range ?? 0)
      u.z += Math.sin(u.facing) * (m.range ?? 0)
      this.keepInArena(u)
      return
    }
    const d = this.form(t).radius + r + 5
    const p = this.at(t)
    for (const off of BEHIND) {
      const a = p.facing + Math.PI + (off / 180) * Math.PI
      const x = p.x + Math.cos(a) * d
      const z = p.z + Math.sin(a) * d
      if (this.edge(x, z, r) > 1) continue
      u.x = x
      u.z = z
      u.facing = Math.atan2(p.z - z, p.x - x)
      break
    }
  }

  /** 体ごと動く技の、いまの場所。時刻だけで決まるので、途中で止められてもずれない */
  private travel(u: Unit, a: Acting, m: Move): void {
    const from = m.windup - m.aimLock
    const end = m.windup + this.liveTicks(m)
    if (m.path === 'roll' && a.t > m.windup && a.t <= end) {
      const d = a.span * ((a.t - m.windup) / m.active)
      u.x = a.x0 + Math.cos(u.facing) * d
      u.z = a.z0 + Math.sin(u.facing) * d
    } else if (m.path === 'leap' && a.t <= m.windup) {
      const p = (a.t - from) / m.aimLock
      u.x = lerp(a.x0, a.aimX, p)
      u.z = lerp(a.z0, a.aimZ, p)
    } else if (m.path === 'loop' && m.shape.type === 'circle') {
      // 何回も当てる技は当てながら、1回だけの技は当てる前に回る
      const [t0, t1] = m.times ? [m.windup, end] : [from, m.windup]
      if (a.t > t0 && a.t <= t1) {
        const p = (a.t - t0) / (t1 - t0)
        const rx = a.x0 - a.aimX
        const rz = a.z0 - a.aimZ
        const turn = Math.atan2(rz, rx) + TAU * (m.turns ?? 1) * p
        const d = lerp(Math.hypot(rx, rz), m.shape.radius, Math.min(1, p * 4))
        u.x = a.aimX + Math.cos(turn) * d
        u.z = a.aimZ + Math.sin(turn) * d
      }
    }
    const back = m.away ? a.t - end - m.away.wait : 0
    if (m.away && back > 0 && back <= m.away.ticks) {
      const s = ease(back, m.away.ticks) * m.away.dist
      u.x -= Math.cos(u.facing) * s
      u.z -= Math.sin(u.facing) * s
    }
  }

  /** 当たり始める瞬間。弾や、体から離れる攻撃や、残す物は、ここで体から離れる */
  private release(u: Unit, a: Acting, m: Move): void {
    a.dashLeft = 0
    if (this.over) return
    this.events.push({ type: 'active', unit: u.id, moveId: a.moveId, faint: this.faint.has(a.serial) })
    const { shape, pose } = this.strike(u)
    const blow = { ownerId: u.id, team: u.team, moveId: a.moveId, active: m.active, t: 0, hit: [], serial: a.serial }
    if (shape.type === 'shot') this.fire(u.id, u.team, a.moveId, a.mult, shape, pose, a.serial)
    if (m.delay !== undefined) this.blows.push({ ...blow, id: this.nextBlow++, mult: a.mult, shape, pose, wait: m.delay, echo: false })
    if (m.leave && m.path !== 'behind') {
      const bar = shape.type === 'bar'
      const on = atTarget(shape)
      const ahead = on ? 0 : pose.radius + this.data.things[m.leave].radius
      this.leave(u, m.leave, on ? pose.aimX : pose.x + Math.cos(pose.facing) * ahead, on ? pose.aimZ : pose.z + Math.sin(pose.facing) * ahead, pose.facing + (bar ? Math.PI / 2 : 0), a.mult, a.serial)
    }
    const echo = this.traitOf(u, m).echo
    if (echo) this.blows.push({ ...blow, id: this.nextBlow++, mult: a.mult * echo.power, ...farther(shape, pose, echo.step), wait: echo.delay, echo: true })
  }

  /** 物を置く。同じ側の同じ物が多すぎれば、古い物から消える */
  private leave(u: Unit, kind: string, x: number, z: number, angle: number, mult: number, serial = 0): void {
    if (this.over) return
    if (this.early) { this.drops.push(() => this.leave(u, kind, x, z, angle, mult, serial)); return }
    const p = this.data.things[kind]
    const id = this.nextThing++
    // 敵も味方も通さない物は、端との間に体が挟まる所には残らない
    if (p.solid === 'all' && this.edge(x, z, p.radius + ALLEY) > 1) {
      this.events.push({ type: 'break', id, kind, x, z })
      return
    }
    const own = this.things.filter((w) => w.kind === kind && w.team === u.team)
    if (own.length >= p.max) this.things.splice(this.things.indexOf(own[0]), 1)
    const prey = p.lure ? this.enemies(u).filter((o) => o.targetId === u.id && o.lureGuard === 0) : []
    for (const o of prey) o.lureGuard = this.data.rules.lureGuard
    const alone = !this.units.some((o) => o.team !== u.team && o.hp > 0)
    this.things.push({ id, kind, ownerId: u.id, team: u.team, serial, x, z, angle, t: 0, life: alone ? Math.min(p.life, this.data.rules.leftover) : p.life, hp: p.hp ?? 1, mult, wait: 0, prey: prey.map((o) => o.id), fading: alone })
    this.events.push({ type: 'place', id, kind, x, z })
  }

  /** 気力が足りないまま出した技か。弱々しく見せるのに使う */
  isFaint(serial: number): boolean { return this.faint.has(serial) }

  private stepBlows(): void {
    for (const w of this.blows) {
      if (++w.t !== w.wait + 1) continue
      this.events.push({ type: 'blow', id: w.id, moveId: w.moveId, x: w.pose.aimX, z: w.pose.aimZ })
      if (w.shape.type === 'shot') {
        const serial = this.nextSerial++
        if (this.faint.has(w.serial)) this.faint.add(serial)
        this.fire(w.ownerId, w.team, w.moveId, w.mult, w.shape, w.pose, serial)
      }
    }
  }

  private stepThings(): void {
    // 相手が居なくなったら、残した側の物は早めに片付く。次の1体が、罠の中へ出てこないように
    for (const team of [0, 1]) {
      if (this.units.some((u) => u.team === team && u.hp > 0)) continue
      for (const w of this.things) {
        if (w.team === team || w.team === LAND || w.fading) continue
        w.fading = true
        w.life = Math.min(w.life, w.t + this.data.rules.leftover)
      }
    }
    for (const w of this.things) {
      const gun = this.spec(w).shoots
      if (gun) {
        // 撃つ相手が居ない間は、時を止めて待つ。出てきた直後も、しばらくは撃たない。残る時間だけは減っていく
        if (!this.units.some((o) => o.team !== w.team && o.hp > 0 && o.action.type !== 'enter')) { w.wait = gun.every; if (w.fading) w.life--; continue }
        if (w.wait > 0) { w.wait--; if (w.fading) w.life--; continue }
      }
      w.t++
      if (!gun) continue
      const n = (w.t - gun.first) / gun.every
      const next = Math.max(0, Math.ceil(n))
      if (next >= gun.times) continue
      const left = gun.first + next * gun.every - w.t
      if (left >= gun.lock) {
        const t = this.nearestTo(w.x, w.z, w.team)
        if (t) w.angle = Math.atan2(t.z - w.z, t.x - w.x)
      } else if (left === 0) {
        const shape = this.move(gun.move).shape
        if (shape.type !== 'shot') continue
        this.events.push({ type: 'shoot', id: w.id, kind: w.kind, x: w.x, z: w.z })
        this.fire(w.ownerId, w.team, gun.move, w.mult, shape, { x: w.x, z: w.z, facing: w.angle, radius: this.spec(w).radius, aimX: w.x, aimZ: w.z }, 0)
      }
    }
    this.things = this.things.filter((w) => w.t < w.life)
  }

  /** その場所に一番近い、team の相手 */
  private nearestTo(x: number, z: number, team: number): Unit | null {
    let best: Unit | null = null
    let least = Infinity
    for (const o of this.units) {
      if (o.team === team || o.hp <= 0) continue
      const d = Math.hypot(o.x - x, o.z - z) - this.form(o).radius
      if (d < least) { least = d; best = o }
    }
    return best
  }

  /** ロック中の相手の方へ、型の速さで向きを変える。相手が居なければ、歩く向きへ */
  private turn(u: Unit, input: Input, ticks = 1): void {
    const t = this.aimAt(u)
    const walking = Math.hypot(input.mx, input.mz) > 0.1
    const want = t ? Math.atan2(t.z - u.z, t.x - u.x) : walking ? Math.atan2(input.mz, input.mx) : u.facing
    const max = this.form(u).stats.turn * DT * ticks
    u.facing += clamp(angleDiff(u.facing, want), -max, max)
  }

  /** 相手から離れる向きほど遅い。逃げながら撃つだけの戦い方に、追いつけるように。すばやく歩ける間も、離れる向きは速くならない */
  private retreatScale(u: Unit, input: Input): number {
    const t = this.target(u)
    const len = Math.hypot(input.mx, input.mz)
    const ahead = u.rush > 0 ? this.data.species[this.form(u).sub].trait.quick?.speed ?? 1 : 1
    if (!t || len < 0.01) return ahead
    const p = this.at(t)
    const dx = p.x - u.x
    const dz = p.z - u.z
    const away = -(input.mx * dx + input.mz * dz) / (len * (Math.hypot(dx, dz) || 1))
    return lerp(ahead, this.data.rules.backpedal, clamp(away, 0, 1))
  }

  private applyKnock(u: Unit): void {
    // 強く押されても、通れない物は突き抜けない。刻んで進め、物へ向かう分だけを消す(沿って滑るのは残す)。自分を突いた壁は、向こうへ抜けてよい
    const walls = this.things.filter((w) => this.bars(w, u) && !(w.serial > 0 && u.reeled === w.serial))
    const r = this.form(u).radius
    const n = walls.length ? Math.max(1, Math.ceil(Math.hypot(u.kx, u.kz) / this.data.rules.pushMax)) : 1
    for (let i = 0; i < n; i++) {
      for (const w of walls) {
        if (this.toThing(w, u.x + u.kx / n, u.z + u.kz / n) >= Math.min(r, this.toThing(w, u.x, u.z))) continue
        const o = this.outward(w, u)
        const into = u.kx * o.x + u.kz * o.z
        if (into < 0) { u.kx -= o.x * into; u.kz -= o.z * into }
      }
      u.x += u.kx / n
      u.z += u.kz / n
    }
    u.kx *= this.data.rules.stagger.knockDecay
    u.kz *= this.data.rules.stagger.knockDecay
  }

  /** 跳び終えた直後に、もう一度跳べるか */
  private canChain(u: Unit): boolean {
    const a = u.action
    const d = this.dodgeOf(u)
    return u.buffer?.button === 'dodge' && a.type === 'dodge' && a.n < (d.chain ?? 1) && a.t >= d.ticks
  }

  private startBuffered(u: Unit, input: Input): void {
    const b = u.buffer!
    u.buffer = null
    if (b.button === 'dodge') {
      const d = this.dodgeOf(u)
      if (u.energy < d.cost || u.held > 0) return
      u.energy -= d.cost
      const way = this.dodgeWay(u, input, d)
      // 続けて跳んでも、見切りは合わせて1度だけ
      const before = u.action.type === 'dodge' ? u.action : null
      u.action = { type: 'dodge', t: 0, dx: way.x, dz: way.z, x0: u.x, z0: u.z, just: before?.just ?? false, n: (before?.n ?? 0) + 1 }
      if (d.leave && !this.calm) this.leave(u, d.leave, u.x, u.z, u.facing, 1)
      this.events.push({ type: 'dodge', unit: u.id })
      return
    }
    const m = this.move(b.moveId)
    if ((m.kind === 'big' && u.energy < m.cost) || this.rooted(u, m)) return
    // 気力が足りない通常技も出せるが、払えた分の威力しかなく、相手を止められない
    const paid = Math.min(1, u.energy / m.cost)
    if (paid < 1) this.faint.add(this.nextSerial)
    const mult = this.energyMult(u.energy) * Math.max(this.data.rules.energy.faint, paid)
    u.energy = Math.max(0, u.energy - m.cost)
    this.begin(u, b.moveId, mult, -1)
  }

  /** 回避で動く向き。倒していなければ真後ろ。後ろへしか動けない型は、前へ倒した分を横へ逃がす */
  private dodgeWay(u: Unit, input: Input, d: DodgeSpec): { x: number; z: number } {
    let x = input.mx
    let z = input.mz
    if (Math.hypot(x, z) < 0.15) return { x: -Math.cos(u.facing), z: -Math.sin(u.facing) }
    const t = d.back ? this.target(u) : null
    // 相手が消えている間は、どちらが後ろか分からないので、どこへでも動ける
    if (t && !this.gone[t.id]) {
      const p = this.at(t)
      const l = Math.hypot(p.x - u.x, p.z - u.z) || 1
      const fx = (p.x - u.x) / l
      const fz = (p.z - u.z) / l
      const f = Math.max(0, x * fx + z * fz)
      const len = Math.hypot(x, z)
      x -= fx * f
      z -= fz * f
      // ほぼ真っすぐ前へ倒したときは、真後ろへ
      if (Math.hypot(x, z) < len * 0.3) return { x: -fx, z: -fz }
    }
    const len = Math.hypot(x, z)
    return { x: x / len, z: z / len }
  }

  /** 技を出し始める。focus は、続きの技が狙う相手 */
  private begin(u: Unit, moveId: string, mult: number, focus: number): void {
    u.action = {
      type: 'move', moveId, t: 0, mult, aimed: false, aimX: u.x, aimZ: u.z,
      dashLeft: 0, dashPerTick: 0, dashWay: 0, hit: [], serial: this.nextSerial++,
      x0: u.x, z0: u.z, span: 0, part: 0, quick: false, chain: false, focus,
    }
    this.events.push({ type: 'moveStart', unit: u.id, moveId })
  }

  private fire(ownerId: number, team: number, moveId: string, mult: number, s: Extract<Shape, { type: 'shot' }>, pose: Pose, serial: number): void {
    const n = s.count ?? 1
    for (let i = 0; i < n; i++) {
      const a = pose.facing + ((i - (n - 1) / 2) * (s.fan ?? 0) * Math.PI) / 180
      const dx = Math.cos(a)
      const dz = Math.sin(a)
      const x = pose.x + dx * pose.radius
      const z = pose.z + dz * pose.radius
      this.shots.push({ id: this.nextShot++, ownerId, team, moveId, mult, x, z, px: x, pz: z, ox: pose.x, oz: pose.z, dx, dz, left: s.range - s.radius, age: 0, serial })
    }
  }

  /** 体ごと空中や物陰に居て、何にも触れない間か */
  away(u: Unit): boolean {
    const a = u.action
    if (a.type !== 'move') return false
    const m = this.move(a.moveId)
    if (m.slip) return a.t >= m.slip.at && a.t < m.slip.at + m.slip.ticks
    return m.path === 'leap' && a.aimed && a.t < m.windup
  }

  /** ほかの体も、通れない物も、すり抜ける間か */
  private passes(u: Unit): boolean {
    const a = u.action
    if (a.type === 'dodge') return this.dodgeOf(u).distance > 0 && !this.calm
    if (a.type !== 'move') return false
    const m = this.move(a.moveId)
    if (m.slip) return this.away(u)
    return m.path !== undefined && a.aimed && a.t <= m.windup + this.liveTicks(m)
  }

  invulnerable(u: Unit): boolean {
    return u.action.type === 'enter' || (u.action.type === 'dodge' && u.action.t <= this.dodgeOf(u).invuln) || this.away(u)
  }

  /** 踏ん張っている間か。傷は減り、ひるまず、押されず、縛られない */
  braced(u: Unit): boolean {
    const d = this.dodgeOf(u)
    return u.action.type === 'dodge' && d.kind === 'brace' && u.action.t <= d.ticks
  }

  /**
   * 見切り。避けなければ当たっていた攻撃を、回避の出だしですり抜けたら、気力が戻る。
   * 動いた先ではなく、回避を始めた場所で見る。早めに外へ逃げた回避と、引きつけた回避を分けるため。
   * 1回の回避につき1度だけ。飛ぶ技は対象にしない(待つだけで得をしてしまう)
   */
  private readsAttack(u: Unit, shape: Shape, pose: Pose): boolean {
    const j = this.data.rules.just
    const a = u.action
    if (!j.on || a.type !== 'dodge' || a.just || a.t > j.ticks || !this.invulnerable(u)) return false
    if (distToShape(shape, pose, a.x0, a.z0) > this.form(u).radius) return false
    a.just = true
    u.energy = Math.min(this.data.rules.energy.max, u.energy + this.dodgeOf(u).cost * j.refund)
    return true
  }

  /** いまの距離で出る大技が、ロック中の相手に届くか。届かないときは、画面のボタンを暗くする */
  bigReaches(u: Unit): boolean {
    const t = this.target(u)
    const id = this.currentMoves(u).big
    if (t === null || id === null) return false
    const m = this.move(id)
    const g = this.gap(u, t)
    const r = this.form(u).radius
    const tr = this.form(t).radius
    // 足元に穴のある技は、近すぎても届かない
    if ((m.shape.type === 'arc' || m.shape.type === 'line') && g < gapRange(m, r, tr).min) return false
    return g <= trueReach(m, r, tr)
  }

  /** 大技が、もう止められない段階に入っているか */
  committed(u: Unit): boolean {
    const a = u.action
    if (a.type !== 'move') return false
    const m = this.move(a.moveId)
    // 続きの技は、出し始めから止まらない
    return m.kind === 'big' && (a.aimed || a.focus >= 0) && a.t <= m.windup + this.liveTicks(m)
  }

  /** この1ティックに、実際に当たる所をすべて挙げる */
  private swings(): Swing[] {
    const out: Swing[] = []
    for (const u of this.units) {
      const a = u.action
      if (a.type !== 'move' || u.hp <= 0 || u.freeze > 0) continue
      const m = this.move(a.moveId)
      if (m.delay !== undefined || a.t <= m.windup || a.t > m.windup + m.active) continue
      if (m.times) {
        const part = Math.floor(((a.t - m.windup - 1) * m.times) / m.active)
        if (part !== a.part) { a.part = part; a.hit = [] }
      }
      const { shape, pose } = this.strike(u)
      out.push({ from: u, team: u.team, moveId: a.moveId, m, shape: live(m, shape, (a.t - m.windup) / m.active, pose.radius), pose, hit: a.hit, mult: a.mult, direct: true, serial: a.serial })
    }
    for (const w of this.blows) {
      if (w.t <= w.wait) continue
      const m = this.move(w.moveId)
      out.push({ from: this.units[w.ownerId], team: w.team, moveId: w.moveId, m, shape: live(m, w.shape, (w.t - w.wait) / w.active, w.pose.radius), pose: w.pose, hit: w.hit, mult: w.mult, direct: false, serial: w.serial })
    }
    this.blows = this.blows.filter((w) => w.t < w.wait + w.active)
    return out.filter((s) => s.shape.type !== 'shot' && s.shape.type !== 'none')
  }

  private resolveHits(): void {
    // 全員分を集めてから当てる。番号の若い方が有利にならないように
    const found: Found[] = []
    const { wear } = this.data.rules
    const scrape = (w: Thing, kind: Move['kind'], by: number): void => {
      const p = this.spec(w)
      if (p.hp !== undefined && !(p.tough && kind !== 'big')) w.hp -= by
    }
    for (const s of this.swings()) {
      for (const o of this.units) {
        // 通常技は敵だけ、大技は味方同士でも当たる(設計書2章 群れとの戦い)
        if (o === s.from || o.hp <= 0 || s.hit.includes(o.id)) continue
        if (o.team === s.team && s.m.kind !== 'big') continue
        if (o.team !== s.team && this.readsAttack(o, s.shape, s.pose)) {
          s.hit.push(o.id)
          this.events.push({ type: 'evade', unit: o.id, just: true })
          continue
        }
        if (distToShape(s.shape, s.pose, o.x, o.z) > this.form(o).radius) continue
        s.hit.push(o.id)
        if (this.invulnerable(o)) { this.events.push({ type: 'evade', unit: o.id, just: false }); continue }
        found.push({ from: s.from, to: o, moveId: s.moveId, mult: s.mult, ...pushWay(s, o), via: s.direct ? 'body' : 'blow', serial: s.serial })
      }
      // 物には負の番号を使い、体と同じく、1回の技で1度だけ触れる
      for (const w of this.things) {
        if (w.team === s.team || s.hit.includes(-w.id) || !this.touches(w, s.shape, s.pose)) continue
        s.hit.push(-w.id)
        scrape(w, s.m.kind, wear[s.m.kind])
      }
    }
    for (const s of this.shots) {
      const m = this.move(s.moveId)
      if (m.shape.type !== 'shot') continue
      const size = m.shape.radius
      s.px = s.x
      s.pz = s.z
      const d = Math.min(s.left, m.shape.speed * DT)
      s.x += s.dx * d
      s.z += s.dz * d
      s.left -= d
      s.age++
      // 物の中から外へ撃つ弾は止めない。中から撃ったかは、弾の出る縁ではなく、撃った体の芯で見る
      const wall = this.things.find((w) => this.stops(w, s.team) && this.toThing(w, s.x, s.z) <= size && (s.age > 1 ? this.toThing(w, s.px, s.pz) > size : this.toThing(w, s.ox, s.oz) > Math.max(0, this.toThing(w, s.x, s.z))))
      if (wall) {
        s.left = 0
        this.events.push({ type: 'block', id: wall.id, kind: wall.kind, x: s.x, z: s.z })
        if (wall.team !== s.team) scrape(wall, 'normal', wear.shot / (m.shape.count ?? 1))
        continue
      }
      for (const o of this.units) {
        if (o.hp <= 0 || o.team === s.team) continue
        // 1ティックで進んだ線分と体の距離
        const rx = o.x - s.px
        const rz = o.z - s.pz
        const f = clamp(rx * s.dx + rz * s.dz, 0, d)
        if (Math.hypot(rx - s.dx * f, rz - s.dz * f) > size + this.form(o).radius) continue
        if (this.invulnerable(o)) { if (s.age % 4 === 1) this.events.push({ type: 'evade', unit: o.id, just: false }); continue }
        found.push({ from: this.units[s.ownerId], to: o, moveId: s.moveId, mult: s.mult, dx: s.dx, dz: s.dz, via: 'shot', serial: s.serial })
        s.left = 0
        break
      }
    }
    this.shots = this.shots.filter((s) => s.left > 0.001)
    for (const w of this.things) if (w.hp <= 0.001) this.events.push({ type: 'break', id: w.id, kind: w.kind, x: w.x, z: w.z })
    this.things = this.things.filter((w) => w.hp > 0.001)
    // 相打ちで倒れても、当てた分の働き(つるを残すなど)は、どちらの側にも同じに出る
    const alive = this.units.map((u) => u.hp > 0)
    for (const h of found) this.applyHit(h, alive[h.from.id])
  }

  /** その物は、その側の弾を止めるか */
  private stops(w: Thing, team: number): boolean {
    const s = this.spec(w).stops
    return s === 'all' || (s === 'foe' && w.team !== team)
  }

  /** 範囲が、物に触れているか。壁は、長さに沿って調べる */
  private touches(w: Thing, shape: Shape, pose: Pose): boolean {
    const p = this.spec(w)
    const h = p.halfLength ?? 0
    const n = Math.ceil(h / p.radius)
    for (let i = -n; i <= n; i++) {
      const d = n === 0 ? 0 : (i / n) * h
      if (distToShape(shape, pose, w.x + Math.cos(w.angle) * d, w.z + Math.sin(w.angle) * d) <= p.radius) return true
    }
    return false
  }

  private applyHit({ from, to, moveId, mult, dx, dz, via, serial }: Found, alive: boolean): void {
    if (to.hp <= 0) return
    const m = this.move(moveId)
    const rules = this.data.rules
    const trait = this.traitOf(from, m)
    // 何回も当たる技は、初めの1回を踏ん張れば、残りも踏ん張ったことになる
    const braced = this.braced(to) || (serial > 0 && to.soaked === serial)
    if (braced) to.soaked = serial
    const damage = m.power * mult * might(this.form(from), moveId) * (braced ? this.dodgeOf(to).guard ?? 1 : 1)
    to.hp = Math.max(0, to.hp - damage)
    // 大技は、向きと範囲が固まった後は止まらない。描いた危険色の場所に必ず出る
    const steady = braced || this.committed(to) || this.faint.has(serial)
    let reels = false
    if (!steady) {
      const again = serial > 0 && to.reeled === serial
      // 1回の技でひるむのは1度だけ。続けて当たる技も、2回目からは動いて逃げられる
      reels = !again && (to.staggerGuard === 0 || m.kind === 'big')
      const scale = m.unique ? 1 : this.knockScale(this.form(from), this.form(to))
      // 引き寄せる技は、体が触れる所でちょうど止まる
      const push = m.knock * scale + (reels && trait.push ? trait.push[via === 'shot' ? 'shot' : 'body'] : 0)
      const far = m.pull !== undefined ? Math.min(m.pull, this.gap(from, to)) : m.kind === 'normal' ? Math.min(push, rules.stagger.normalKnock) : push
      const k = far * (1 - rules.stagger.knockDecay)
      to.kx += dx * k
      to.kz += dz * k
    }
    to.freeze = Math.max(to.freeze, m.hitstop)
    if (via === 'body') from.freeze = Math.max(from.freeze, m.hitstop)
    const ko = to.hp <= 0
    if (ko) {
      to.action = { type: 'down', t: 0 }
      to.buffer = null
    } else if (!steady) {
      if (reels) {
        to.reeled = serial
        const stun: Action = { type: 'stun', t: 0, ticks: m.stun }
        if (to.action.type !== 'stun' || to.action.ticks - to.action.t < m.stun) to.action = stun
        to.vx = to.vz = 0
      }
      if (m.hold && to.held === 0 && to.holdGuard === 0) {
        to.held = m.hold
        this.events.push({ type: 'hold', unit: to.id })
      }
    }
    if (to.team !== from.team && alive) {
      const a = from.action
      const own = a.type === 'move' && a.moveId === moveId && (via === 'body' || a.serial === serial) ? a : null
      // 2体に掛かったら、近い方へ続ける
      if (own && m.next && !steady && !ko && (own.focus < 0 || this.gap(from, to) < this.gap(from, this.units[own.focus]))) { own.chain = true; own.focus = to.id }
      if (trait.quick) {
        from.rush = trait.quick.ticks
        if (own) own.quick = true
      }
      if (trait.leave) this.leave(from, trait.leave, to.x, to.z, 0, mult)
    }
    if (braced) this.events.push({ type: 'brace', unit: to.id })
    this.hits.push({ tick: this.tick, from: from.id, to: to.id, moveId, damage })
    this.events.push({ type: 'hit', from: from.id, to: to.id, moveId, damage, x: to.x - dx * this.form(to).radius, z: to.z - dz * this.form(to).radius, ko, faint: this.faint.has(serial) })
  }

  /**
   * 体の押し合い。回避中はすり抜ける。範囲が固まった大技の最中は動かされず、相手の方が退く。
   * 深く重なっていても一度には離さない。体が瞬間移動して見えるため
   */
  private separate(): void {
    for (let i = 0; i < this.units.length; i++) {
      for (let j = i + 1; j < this.units.length; j++) {
        const a = this.units[i]
        const b = this.units[j]
        if (a.hp <= 0 || b.hp <= 0 || this.passes(a) || this.passes(b)) continue
        const sa = this.committed(a) || this.braced(a)
        const sb = this.committed(b) || this.braced(b)
        if (sa && sb) continue
        const ra = this.form(a).radius
        const rb = this.form(b).radius
        let dx = b.x - a.x
        let dz = b.z - a.z
        let d = Math.hypot(dx, dz)
        const over = Math.min(ra + rb - d, this.data.rules.pushMax)
        if (over <= 0) continue
        if (d < 0.001) {
          // ぴったり重なったら、技を出している方の向きへ離す
          const way = a.action.type !== 'move' && b.action.type === 'move' ? b.facing + Math.PI : a.facing
          dx = Math.cos(way)
          dz = Math.sin(way)
          d = 1
        }
        // 大きい方ほど動かない
        const wa = sa ? 0 : sb ? 1 : (rb * rb) / (ra * ra + rb * rb)
        a.x -= (dx / d) * over * wa
        a.z -= (dz / d) * over * wa
        b.x += (dx / d) * over * (1 - wa)
        b.z += (dz / d) * over * (1 - wa)
      }
    }
  }

  /** 物のいちばん近い所から体への向き。ちょうど重なっていれば、置いた側から見て奥への向き */
  private outward(w: Thing, u: Unit): { x: number; z: number } {
    const h = this.spec(w).halfLength ?? 0
    const c = Math.cos(w.angle)
    const s = Math.sin(w.angle)
    const along = clamp((u.x - w.x) * c + (u.z - w.z) * s, -h, h)
    const dx = u.x - w.x - c * along
    const dz = u.z - w.z - s * along
    const d = Math.hypot(dx, dz)
    return d < 0.001 ? { x: s, z: -c } : { x: dx / d, z: dz / d }
  }

  /** 通れない物から押し出す。技で体が動いている間は通す(範囲が固まった後にずれないように) */
  private blockBodies(): void {
    if (this.things.length === 0) return
    for (const u of this.units) {
      const a = u.action
      if (u.hp <= 0 || this.passes(u) || (a.type === 'move' && a.aimed && a.t <= this.move(a.moveId).windup + this.liveTicks(this.move(a.moveId)))) continue
      for (const w of this.things) {
        if (!this.bars(w, u)) continue
        let over = this.form(u).radius - this.toThing(w, u.x, u.z)
        if (over <= 0) continue
        const h = this.spec(w).halfLength ?? 0
        const c = Math.cos(w.angle)
        const s = Math.sin(w.angle)
        let { x: dx, z: dz } = this.outward(w, u)
        // この壁を生やした技でひるんでいる間だけは、近い方ではなく、置いた側から見て向こうへ出す。向こうに体が収まらないときは、近い方へ
        if (h > 0 && a.type === 'stun' && w.serial > 0 && u.reeled === w.serial && Math.abs((u.x - w.x) * c + (u.z - w.z) * s) < h) {
          const out = this.form(u).radius + this.spec(w).radius - (u.x - w.x) * s + (u.z - w.z) * c
          if (this.edge(u.x + s * out, u.z - c * out, this.form(u).radius) <= 1) { dx = s; dz = -c; over = out }
        }
        const k = Math.min(over, this.data.rules.pushMax)
        u.x += dx * k
        u.z += dz * k
      }
    }
  }

  private keepInArena(u: Unit): void {
    const r = this.form(u).radius
    if (this.edge(u.x, u.z, r) > 1 || this.calm) { const p = this.inside(u.x, u.z, r); u.x = p.x; u.z = p.z }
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
      if (u.hp <= 0 || !(u.engaged || this.calm)) continue
      u.energy = Math.min(this.data.rules.energy.max, u.energy + this.form(u).stats.regen * DT)
    }
  }

  private checkEnd(): void {
    const alive = [0, 1].filter((t) => this.reserves[t].length > 0 || this.units.some((u) => u.team === t && u.hp > 0))
    if (alive.length > 1) return
    this.over = true
    this.winner = alive[0] ?? null
    this.events.push({ type: 'end', winner: this.winner })
  }
}
