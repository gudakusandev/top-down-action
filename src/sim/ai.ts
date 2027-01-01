import type { AiProfile, Form, GameData, Input, Move, Unit } from './types.ts'
import type { Pose } from './shapes.ts'
import { Battle } from './battle.ts'
import { gapRange, longestReach, plainBand } from './data.ts'
import { angleDiff, clamp, makeRng } from './math.ts'
import { distToShape } from './shapes.ts'

/**
 * どの型でも同じAI。型の名前は見ず、技のデータ(届く距離、速さ、威力)だけから
 * 立つ距離と出す技を決める。出せるのはプレイヤーと同じ Input だけ。
 */

/** busy はひるみ中、roll は回避中 */
interface Seen { x: number; z: number; moveId: string | null; t: number; serial: number; pose: Pose; busy: boolean; roll: boolean; energy: number }

const HISTORY = 64
/** 相手の大技を覚えている長さ(ティック) */
const MEMORY = 900
/** どれだけ慣れても、よける割合はここまで */
const WARY = 0.95

export class Ai {
  readonly profile: AiProfile
  private rng: () => number
  private seen: Seen[] = []
  private watching = -1
  private wantGap = 100
  /** 次に撃てるまでの間に居たい距離。撃ち終わりに半歩下がるため */
  private waitGap = 100
  private replan = 0
  private nextAttack = 0
  private nextEscape = 0
  private strafeDir = 1
  private strafeUntil = 0
  private resting = false
  private judged = new Map<string, boolean>()
  private dodgeAt = -1
  /** ひるみが解けた直後に切り返すつもりか。1回のひるみにつき1度だけ決める */
  private back = false
  /** 切り返しを、間に合う範囲でどれだけ遅らせるか。0〜1 */
  private lag = 0
  private reeled = false
  private lastHits = 0
  private lastHitTick = 0
  private hurtTick = 0
  /** 当たったことに気づく時刻と、そのとき次を出せるようになる時刻 */
  private news: { at: number; free: number | null }[] = []
  /** 相手の大技を見た時刻。くり返す相手には慣れて、よけやすくなる */
  private bigs: { id: number; tick: number }[] = []
  private lastBig = 0
  private evade: { x: number; z: number; until: number } | null = null

  constructor(profile: AiProfile, seed: number) {
    this.profile = profile
    this.rng = makeRng(seed)
    this.strafeDir = this.rng() < 0.5 ? -1 : 1
    this.nextAttack = this.wait()
  }

  private wait(): number {
    const [a, b] = this.profile.interval
    return a + this.rng() * (b - a)
  }

  think(b: Battle, me: Unit): Input {
    const out: Input = { mx: 0, mz: 0, normal: false, big: false, dodge: false, lock: false }
    const foe = b.target(me)
    if (me.hp <= 0 || !foe) return out
    if (foe.id !== this.watching) { this.watching = foe.id; this.seen = []; this.lastBig = 0 }
    this.look(b, foe)
    if (this.profile.idle) return out

    const data = b.data
    const form = b.form(me)
    const old = this.past(data)
    const gap = b.gap(me, foe)
    const ex = me.energy / data.rules.energy.max

    if (b.hits.length !== this.lastHits) {
      const fresh = b.hits.slice(this.lastHits)
      const mine = fresh.some((h) => h.from === me.id && b.units[h.to].team !== me.team) && !fresh.some((h) => h.to === me.id) // 相打ちは数えない
      this.lastHits = b.hits.length
      if (me.action.type === 'stun' && fresh.some((h) => h.to === me.id)) this.hurtTick = b.tick
      // 自分の技が当たったら、間を置かずに次を出す
      const a = me.action
      const end = a.type === 'move' ? b.tick + b.totalTicks(b.move(a.moveId)) - a.t : b.tick
      this.news.push({ at: b.tick + this.profile.reaction, free: mine ? end : null })
    }
    // 当たったと気づくのは、反応の遅れの後
    while (this.news.length && b.tick >= this.news[0].at) {
      const { at, free } = this.news.shift()!
      this.lastHitTick = at
      if (free !== null && this.rng() < this.profile.follow) this.nextAttack = Math.min(this.nextAttack, Math.max(free, b.tick))
    }
    this.watchThreats(b, me, old, out)

    // 距離の取り方を、少し間をおいて考え直す
    if (--this.replan <= 0) {
      this.replan = 12 + this.rng() * 14
      if (ex < this.profile.restBelow) this.resting = true
      else if (ex > Math.min(0.96, this.profile.restBelow + 0.35)) this.resting = false
      this.wantGap = this.chooseGap(data, form, me, b.form(foe), old.energy, gap, b.tick - this.lastHitTick) + (this.rng() - 0.5) * 8
      this.waitGap = this.chooseWait(data, b.form(foe), old.energy)
    }
    if (b.tick > this.strafeUntil) {
      this.strafeUntil = b.tick + 30 + this.rng() * 60
      if (this.rng() < 0.5) this.strafeDir *= -1
    }

    // 移動
    if (this.evade && b.tick < this.evade.until) {
      out.mx = this.evade.x
      out.mz = this.evade.z
    } else {
      this.evade = null
      this.steer(b, me, foe, gap, out)
      if (me.action.type === 'idle' && b.tick >= this.hurtTick + this.profile.reaction) this.escape(b, me, foe, gap, out)
    }

    // 攻撃
    if (me.action.type === 'stun') this.reeled = true
    else if (this.reeled) {
      this.reeled = false
      this.back = this.rng() < this.profile.counter
      this.lag = this.rng() * this.profile.vary
    }
    if (me.staggerGuard === 0) this.back = false
    // 殴られたと気づくのも、反応の遅れの後
    // よけると決めた技が来ている間は、切り返しより先によける
    const ready = !this.evade && (this.back ? b.tick >= this.hurtTick + this.profile.reaction : b.tick >= this.nextAttack)
    if (me.action.type === 'idle' && !out.dodge && ready) this.attack(b, me, foe, old, gap, ex, out)
    return out
  }

  /** 反応の遅れの分だけ前の相手。見始めたばかりなら、まだ何をしているか分からない */
  private past(data: GameData): Seen {
    const i = this.seen.length - 1 - this.profile.reaction
    return i >= 0 ? this.seen[i] : { ...this.seen[0], moveId: null, t: 0, serial: 0, busy: false, roll: false, energy: data.rules.energy.max }
  }

  private look(b: Battle, foe: Unit): void {
    const a = foe.action
    this.seen.push({
      x: foe.x, z: foe.z,
      moveId: a.type === 'move' ? a.moveId : null,
      t: a.type === 'move' ? a.t : 0,
      serial: a.type === 'move' ? a.serial : 0,
      pose: b.strikePose(foe),
      busy: a.type === 'stun',
      roll: a.type === 'dodge',
      energy: foe.energy,
    })
    if (this.seen.length > HISTORY) this.seen.shift()
  }

  /** 1つの危険につき1回だけ、避けるかどうかを決める */
  private judge(key: string, extra = 0): boolean {
    let v = this.judged.get(key)
    if (v === undefined) {
      const skill = this.profile.dodgeSkill
      v = this.rng() < Math.max(skill, Math.min(WARY, skill + extra))
      if (this.judged.size > 200) this.judged.clear()
      this.judged.set(key, v)
    }
    return v
  }

  private watchThreats(b: Battle, me: Unit, old: Seen, out: Input): void {
    const r = b.form(me).radius
    const canDodge = me.energy >= b.data.rules.dodge.cost
    // 予約した回避
    if (this.dodgeAt >= 0 && b.tick >= this.dodgeAt) {
      this.dodgeAt = -1
      if (canDodge && this.evade) {
        out.dodge = true
        return
      }
    }
    // 相手の予備動作。見えているのは少し前の姿なので、その分を足して残り時間を見積もる
    if (old.moveId) {
      const m = b.move(old.moveId)
      if (m.kind === 'big' && old.serial !== this.lastBig) {
        this.lastBig = old.serial
        this.bigs = this.bigs.filter((v) => b.tick - v.tick < MEMORY)
        this.bigs.push({ id: this.watching, tick: b.tick })
      }
      const extra = m.kind === 'big' ? this.profile.wary + this.profile.habit * (this.bigs.filter((v) => v.id === this.watching).length - 1) : 0
      const left = m.windup - (old.t + this.profile.reaction)
      if (left > -m.active && m.shape.type !== 'shot' && me.action.type === 'idle') {
        const pose = old.pose
        const d = distToShape(m.shape, pose, me.x, me.z)
        if (d < r + 4 && this.judge(`m${old.serial}`, extra)) {
          const speed = b.form(me).stats.speed / 60
          const dir = this.exitDir(b, me, (x, z) => distToShape(m.shape, pose, x, z), r)
          const walk = (r + 4 - d + dir.need) / speed
          if (walk > left && canDodge && this.dodgeAt < 0) this.dodgeAt = b.tick + Math.max(0, left - 4)
          this.evade = { x: dir.x, z: dir.z, until: b.tick + 6 }
        }
      }
    }
    // 飛んでくる技
    for (const s of b.shots) {
      if (s.team === me.team || s.age <= this.profile.reaction) continue
      const sh = b.move(s.moveId).shape
      if (sh.type !== 'shot') continue
      const rx = me.x - s.x
      const rz = me.z - s.z
      const along = rx * s.dx + rz * s.dz
      const side = -rx * s.dz + rz * s.dx
      if (along < 0 || along > s.left + r || Math.abs(side) > r + sh.radius + 2) continue
      if (!this.judge(`s${s.id}`)) continue
      const sign = side >= 0 ? 1 : -1
      const ticks = (along - r) / (sh.speed / 60)
      const walk = (r + sh.radius + 2 - Math.abs(side)) / (b.form(me).stats.speed / 60)
      this.evade = { x: -s.dz * sign, z: s.dx * sign, until: b.tick + 5 }
      if (walk > ticks && ticks < 7 && canDodge && me.energy > b.data.rules.energy.max * 0.35) out.dodge = true
    }
  }

  /** 危険な範囲から、いちばん早く出られる向き */
  private exitDir(b: Battle, me: Unit, dist: (x: number, z: number) => number, r: number): { x: number; z: number; need: number } {
    let best = { x: 0, z: 0, need: 999 }
    const lim = b.data.rules.arenaRadius - r
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      const x = Math.cos(a)
      const z = Math.sin(a)
      for (let s = 0; s <= 90; s += 6) {
        const px = me.x + x * s
        const pz = me.z + z * s
        if (Math.hypot(px, pz) > lim) break
        if (dist(px, pz) > r + 2) {
          if (s < best.need) best = { x, z, need: s }
          break
        }
      }
    }
    return best
  }

  /** その距離で、技がどれくらい期待できるか(1秒あたり) */
  private value(data: GameData, form: Form, gap: number, energy: number): number {
    const slot = form.moves[plainBand(form, gap)]
    let v = 0
    const add = (id: string, weight: number): void => {
      const m = data.moves[id]
      const g = gapRange(m, form.radius)
      if (gap < g.min || gap > g.max) return
      const cycle = (m.windup + m.active + m.recovery) / 60
      v += (weight * m.power * form.stats.power * hitRate(m, gap)) / cycle
    }
    add(slot.normal, 1)
    if (slot.big && energy >= data.moves[slot.big].cost) add(slot.big, 0.5)
    return v
  }

  private chooseGap(data: GameData, form: Form, me: Unit, foeForm: Form, foeEnergy: number, now: number, quiet: number): number {
    const reach = Math.max(longestReach(data, form), longestReach(data, foeForm))
    if (this.profile.spacing === 'edge') return reach - 12
    // しばらく誰にも当たっていなければ、危険を承知で当てやすい距離へ詰める
    const risk = this.profile.risk * clamp(1.6 - quiet / 300, 0.1, 1)
    let best = now
    let top = -Infinity
    for (let g = 0; g <= reach - 6; g += 6) {
      const mine = this.resting ? 0 : this.value(data, form, g, me.energy)
      const theirs = this.value(data, foeForm, g, foeEnergy)
      const score = mine - (this.resting ? 1.5 : risk) * theirs - Math.abs(g - now) * 0.02
      if (score > top) { top = score; best = g }
    }
    return best
  }

  /** 撃てない間は、詰めたい距離の少し外で、相手の技が届きにくい所に居る */
  private chooseWait(data: GameData, foeForm: Form, foeEnergy: number): number {
    if (this.profile.spacing === 'edge') return this.wantGap
    let best = this.wantGap
    let top = -Infinity
    for (let g = this.wantGap; g <= this.wantGap + 48; g += 6) {
      const score = -this.profile.risk * this.value(data, foeForm, g, foeEnergy) - (g - this.wantGap) * 0.12
      if (score > top) { top = score; best = g }
    }
    return best
  }

  private steer(b: Battle, me: Unit, foe: Unit, gap: number, out: Input): void {
    const dx = foe.x - me.x
    const dz = foe.z - me.z
    const d = Math.hypot(dx, dz) || 1
    const nx = dx / d
    const nz = dz / d
    const goal = b.tick < this.nextAttack - 8 && !this.resting ? this.waitGap : this.wantGap
    const toward = clamp((gap - goal) / 14, -1, 1)
    // 飛ぶ技が届く距離を、まっすぐ歩いて詰めない
    let side = this.profile.strafe * this.strafeDir * (gap > 60 ? 1.2 : 1 - Math.abs(toward) * 0.5)
    // 端に追い込まれたら、中央側へ回り込む
    const edge = Math.hypot(me.x, me.z) / (b.data.rules.arenaRadius - b.form(me).radius)
    if (edge > 0.85 && toward < 0) {
      const c = -me.x * -nz + -me.z * nx
      this.strafeDir = c >= 0 ? 1 : -1
      side = this.strafeDir
    }
    let mx = nx * toward - nz * side
    let mz = nz * toward + nx * side
    const l = Math.hypot(mx, mz)
    if (l > 1) { mx /= l; mz /= l }
    if (l < 0.12) { mx = 0; mz = 0 }
    out.mx = mx
    out.mz = mz
  }

  /** 苦手な距離まで近づかれたら、回避で抜け出す。壁ぎわでは横へ抜ける */
  private escape(b: Battle, me: Unit, foe: Unit, gap: number, out: Input): void {
    const form = b.form(me)
    // 遠くが苦手な型は、離れても抜け出せない
    if (me.band !== form.worst || me.band === 'far' || gap > this.wantGap - 24 || b.tick < this.nextEscape) return
    this.nextEscape = b.tick + 20
    if (me.energy < b.data.rules.dodge.cost * 2 || this.rng() >= this.profile.dashOut) return
    const away = Math.atan2(me.z - foe.z, me.x - foe.x)
    const far = b.data.rules.arenaRadius - form.radius
    for (const turn of [0.5, -0.5, 1.2, -1.2, 1.8, -1.8]) {
      const a = away + turn * this.strafeDir
      const x = Math.cos(a)
      const z = Math.sin(a)
      const d = b.data.rules.dodge.distance
      if (Math.hypot(me.x + x * d, me.z + z * d) > far) continue
      out.dodge = true
      out.mx = x
      out.mz = z
      return
    }
  }

  /** 相手が歩いて離れていく速さ(1ティックあたり)。見えているのは反応の遅れの分だけ前の動き。踏み込みや回避の勢いは続かないので、歩く速さまでとみなす */
  private recede(b: Battle, me: Unit, foe: Unit): number {
    const i = this.seen.length - 1 - this.profile.reaction
    if (i < 8) return 0
    const p = this.seen[i - 8]
    const q = this.seen[i]
    const d = Math.hypot(foe.x - me.x, foe.z - me.z) || 1
    const walk = b.form(foe).stats.speed / 60
    return clamp(((q.x - p.x) * (foe.x - me.x) + (q.z - p.z) * (foe.z - me.z)) / d / 8, -walk, walk)
  }

  /** 相手が最近見せた、横へ動くいちばんの速さ(1ティックあたり)。技、ひるみ、回避の間は数えない */
  private sway(me: Unit, foe: Unit): number {
    const d = Math.hypot(foe.x - me.x, foe.z - me.z) || 1
    let top = 0
    for (let i = this.seen.length - 1 - this.profile.reaction; i >= 8; i -= 4) {
      const p = this.seen[i - 8]
      const q = this.seen[i]
      if ([p, q].some((v) => v.moveId || v.busy || v.roll)) continue
      top = Math.max(top, Math.abs((q.x - p.x) * (foe.z - me.z) - (q.z - p.z) * (foe.x - me.x)) / d / 8)
    }
    return top
  }

  /** 範囲が足元に固まった後、相手が踏み込む通常技を出すと、外へ抜けてしまうか */
  private slips(b: Battle, m: Move, foe: Unit, gap: number): boolean {
    if (m.shape.type !== 'circle' || m.shape.at !== 'target') return false
    const f = b.form(foe)
    const n = b.move(f.moves[plainBand(f, gap)].normal)
    return !!n.dash && Math.min(n.dash.max, gap - n.dash.stopGap) > m.shape.radius + f.radius - 2
  }

  /** いつも同じ拍子で切り返すと読まれるので、ひるまない間に収まる範囲で少し待つ */
  private linger(b: Battle, me: Unit, need: number): boolean {
    const room = b.data.rules.stagger.guardTicks - need - 1
    return me.staggerGuard > need + 1 + room * (1 - this.lag)
  }

  private attack(b: Battle, me: Unit, foe: Unit, old: Seen, gap: number, ex: number, out: Input): void {
    const slot = b.currentMoves(me)
    const r = b.form(me).radius
    const facing = Math.abs(angleDiff(me.facing, Math.atan2(foe.z - me.z, foe.x - me.x))) < 0.5
    if (!facing) return
    // 詰めたい距離より遠く、ここで撃っても見合わないなら、足を止めずに進む
    const here = this.value(b.data, b.form(me), gap, me.energy)
    const goal = this.value(b.data, b.form(me), this.wantGap, me.energy)
    if (!this.back && gap > this.wantGap + 16 && here < goal * 0.45) {
      if (gap > this.wantGap + 50 && ex > 0.55 && this.rng() < this.profile.dashIn) {
        const a = Math.atan2(foe.z - me.z, foe.x - me.x) + this.strafeDir * 0.35
        out.dodge = true
        out.mx = Math.cos(a)
        out.mz = Math.sin(a)
      }
      this.nextAttack = b.tick + 14
      return
    }
    // 当たる瞬間に相手がどこに居るかを、少し前の歩き方から見込む
    const away = this.recede(b, me, foe)
    const inside = (m: Move, slack: number): boolean => {
      const g = gapRange(m, r)
      const then = Math.max(0, gap + away * (m.windup + flyTicks(m, gap)))
      const s = m.shape
      if (s.type !== 'circle' || s.at !== 'target') return then >= g.min && then <= g.max - slack
      // 相手の足元に出す技は、範囲が固まる時の位置をねらう。近すぎるとねらいが奥へずれるが、円に入れば当たる
      const lock = Math.max(0, gap + away * (m.windup - m.aimLock))
      return lock <= g.max - slack && Math.abs(Math.max(lock, g.min) - then) < s.radius + b.form(foe).radius - 2
    }
    if (slot.big && (this.back || ex >= this.profile.bigEnergy)) {
      const m = b.move(slot.big)
      const m0 = old.moveId ? b.move(old.moveId) : null
      // 相手の隙、またはひるみ中なら狙い目
      const open = old.busy || (m0 !== null && old.t > m0.windup)
      // 切り返し。ひるまない間に範囲が固まる大技なら、連打を受けながらでも必ず出せる。次の1発で押される分は見込む
      const f = b.form(foe)
      const push = b.move(f.moves[plainBand(f, gap)].normal).knock
      // 範囲が固まってから歩いて外へ出られる相手には、外して隙をさらすだけなので出さない
      const caught = this.sway(me, foe) * m.aimLock < halfWidth(m) + f.radius
      const need = m.windup - m.aimLock
      const sure = this.back && need < me.staggerGuard && inside(m, push) && caught && !this.slips(b, m, foe, gap)
      if (sure && me.energy >= m.cost && this.linger(b, me, need)) return
      if (me.energy >= m.cost && (sure || !this.back && inside(m, 6) && this.rng() < (open ? Math.min(1, this.profile.bigChance * 1.6) : this.profile.bigChance * 0.5))) {
        out.big = true
        this.back = false
        this.nextAttack = b.tick + b.totalTicks(m) + this.wait()
        return
      }
    }
    const n = b.move(slot.normal)
    // ひるまない間に届かない通常技では切り返さない。撃ち合いに戻る
    if (this.back && n.windup + flyTicks(n, gap) >= me.staggerGuard) {
      this.back = false
      this.nextAttack = Math.max(this.nextAttack, b.tick + 6 + this.rng() * 10)
      return
    }
    // 横へ歩いてよけ続ける相手には、弾を無駄に撃たず、気力を溜めて1発の威力を上げてから撃つ
    const wide = n.shape.type !== 'shot' || this.sway(me, foe) * (n.aimLock + flyTicks(n, gap)) < n.shape.radius + b.form(foe).radius
    const need = wide ? this.profile.normalEnergy : Math.max(this.profile.normalEnergy, this.profile.hold)
    if (this.back && inside(n, 2) && this.linger(b, me, n.windup + flyTicks(n, gap))) return
    if ((this.back || ex >= need && !this.resting) && inside(n, 2)) {
      out.normal = true
      this.back = false
      this.nextAttack = b.tick + b.totalTicks(n) + this.wait()
      return
    }
    // 撃てる状況でなければ、少し待って考え直す
    this.nextAttack = b.tick + 4
  }
}

/** 動く相手に当たりそうな割合の見積もり。遅い技、遠い技ほど低い */
function hitRate(m: Move, gap: number): number {
  return clamp(1 - (m.windup + flyTicks(m, gap)) / 75, 0.15, 1)
}

/** 撃ってから届くまでのティック数。飛ばない技は0 */
function flyTicks(m: Move, gap: number): number {
  return m.shape.type === 'shot' ? (gap / m.shape.speed) * 60 : 0
}

/** 横へ逃げる相手から見た、範囲の半分の幅。扇は近くで広いので、歩いては逃げられないとみなす */
function halfWidth(m: Move): number {
  const s = m.shape
  return s.type === 'line' ? s.halfWidth : s.type === 'arc' ? Infinity : s.radius
}
