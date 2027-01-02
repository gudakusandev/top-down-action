import type { Band, AiProfile, Form, GameData, Input, Move, Pose, Shape, Unit } from './types.ts'
import type { Battle } from './battle.ts'
import { type Seen, Sight } from './sight.ts'
import type { Brain, Order } from './squad.ts'
import { fullPower, gapRange, lateTicks, longestReach, nextBand, plainBand } from './data.ts'
import { angleDiff, clamp, makeRng } from './math.ts'
import { BANDS } from './types.ts'
import { atTarget, contact, distToWhole, farther } from './shapes.ts'

/**
 * どの型でも同じAI。型の名前は見ず、技のデータ(届く距離、速さ、威力)だけから
 * 立つ距離と出す技を決める。出せるのはプレイヤーと同じ Input だけ。
 */

/** 相手の大技を覚えている長さ(ティック) */
const MEMORY = 900
/** どれだけ慣れても、よける割合はここまで */
const WARY = 0.95
/** 1発でほとんど持っていかれる技を、よける割合の上乗せ */
const DEADLY = 0.35
/** 通常技の構えがこれより長い(ティック)距離では、相手の大技を止めに行っても間に合わない */
const SLOW = 13
/** 相手が技を出している時間の割合を、およそこの長さ(ティック)でならして見る */
const MEMO = 70
/** その割合がここから上なら、攻め続けられているとみなし始める。幅 RUSH で、切り返す割合が最大になる */
const BUSY = 0.6
const RUSH = 0.12
/** 止められない大技を、よける割合の上乗せ */
const HELPLESS = 0.4
/** 狙っていない敵が、これより近ければ離れる(縁から縁) */
const CROWD = 46
/** 狙っている相手よりこれだけ近い敵が居れば、狙いを移す */
const NEARER = 24
/** 回り込む速さが、相手の向きを変える速さのこの割合を超えたら、背中を取りにいく */
const ORBIT = 0.5
/** 背中を取ろうとして、手を出さずに回る長さの上限(ティック) */
const PATIENCE = 60
/** 居たい距離よりこれだけ遠ければ、弾は前へよける */
const ADVANCE = 40
/** 届く技があっても撃たずに詰め続ける長さの上限(ティック)。逃げ続ける相手には、ここから撃つ */
const CHASE = 30
/** 居たい距離に詰められない間がこれだけ続いたら、まっすぐ追う(ティック) */
const PURSUE = 120
/** 相手が居ない間、中央からこれより離れていれば戻る */
const HOME = 70
/** 危険な範囲の外を、ここまで先まで探す。巨大な体でも外に届く長さ */
const REACH_OUT = 162
/** 当たる何ティック前に、回避を押すか */
const EARLY = 4
/** 構えている相手の向きと、自分の方角の差が、これより小さければ、自分を狙って追っているとみなす(ラジアン) */
const TRACKED = 0.6
/** 何体も巻き込めるときの、大技を出す割合の上乗せの上限(倍) */
const CROWDED = 4
/** 通れない物に、これより近づいたら、沿って歩く */
const SKIRT = 16

/** 当たりそうな所。left: あと何ティックで当たり始めるか */
interface Zone { m: Move; shape: Shape; pose: Pose; left: number; active: number; friend: boolean; key: string; owner: Unit }

export class Ai implements Brain {
  readonly profile: AiProfile
  private rng: () => number
  private sight!: Sight
  private foeId = -1
  /** 狙っている相手の体の半径 */
  private size = 0
  private nextLock = 0
  private wantGap = 100
  /** 次に撃てるまでの間に居たい距離。撃ち終わりに半歩下がるため */
  private waitGap = 100
  private replan = 0
  private nextAttack = 0
  private nextEscape = 0
  private strafeDir = 1
  private strafeUntil = 0
  private nearAt = 0
  /** 背中を取ろうと回り始めた時刻 */
  private circleFrom = 0
  /** 撃たずに詰め始めた時刻。詰めていなければ-1 */
  private chaseFrom = -1
  private resting = false
  private judged = new Map<string, boolean>()
  private dodgeAt = -1
  /** 予約した回避の向き。again: 続けてもう1回跳ぶ */
  private leap = { x: 0, z: 0, again: false }
  /** ひるみが解けた直後に切り返すつもりか。1回のひるみにつき1度だけ決める */
  private back = false
  /** 切り返しを、間に合う範囲でどれだけ遅らせるか。0〜1 */
  private lag = 0
  private reeled = false
  /** 相手が最近、技を出していた時間の割合。攻め続けるほど1に近づく */
  private heat = 0
  private lastHits = 0
  private lastHitTick = 0
  private hurtTick = 0
  /** 当たったことに気づく時刻と、そのとき次を出せるようになる時刻 */
  private news: { at: number; free: number | null }[] = []
  /** 相手の大技を見た時刻。くり返す相手には慣れて、よけやすくなる */
  private bigs: { id: number; tick: number }[] = []
  private lastBig = new Map<number, number>()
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

  /** order: 群れの中での役割。1体で戦うときは無し */
  think(b: Battle, me: Unit, order: Order | null = null): Input {
    const out: Input = { mx: 0, mz: 0, normal: false, big: false, dodge: false, lock: false }
    const foe = b.target(me)
    if (me.hp <= 0) return out
    this.sight = Sight.of(b)
    this.sight.look(b)
    this.foeId = foe ? foe.id : -1
    if (this.profile.idle) return out
    if (!foe) { this.regroup(b, me, out); return out }

    const data = b.data
    const form = b.form(me)
    this.size = b.form(foe).radius
    const old = this.sight.past(b, foe.id, this.profile.reaction)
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
    this.heat += ((old.moveId ? 1 : 0) - this.heat) / MEMO
    this.watchThreats(b, me, out)
    this.relock(b, me, gap, out)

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
      if (this.rng() < 0.5 && !this.orbits(b, me, foe)) this.strafeDir *= -1
    }

    // 移動
    if (this.evade && b.tick < this.evade.until) {
      out.mx = this.evade.x
      out.mz = this.evade.z
    } else {
      this.evade = null
      this.steer(b, me, foe, gap, order, out)
      if (me.action.type === 'idle' && b.tick >= this.hurtTick + this.profile.reaction) this.escape(b, me, foe, gap, out)
    }

    // 攻撃
    if (me.action.type === 'stun') this.reeled = true
    else if (this.reeled) {
      this.reeled = false
      this.back = this.rng() < this.profile.counter * clamp((this.heat - BUSY) / RUSH, this.profile.calm, 1)
      this.lag = this.rng() * this.profile.vary
    }
    if (me.staggerGuard === 0) this.back = false
    // 切り返しは、身構えて待っているので、見て反応するより早く押せる
    // よけると決めた技が来ている間は、切り返しより先によける
    const ready = !this.evade && (this.back ? b.tick >= this.hurtTick + this.profile.reflex : b.tick >= this.nextAttack)
    // 出てくる途中の相手には当たらないので、撃たない
    if (me.action.type === 'idle' && !out.dodge && ready && foe.action.type !== 'enter' && order?.attack !== false) this.attack(b, me, foe, old, gap, ex, order?.big !== false, out)
    return out
  }

  /** 次の相手が出てくるまで。飛んでいる弾はよけながら、広く動ける中央へ戻る */
  private regroup(b: Battle, me: Unit, out: Input): void {
    this.watchThreats(b, me, out)
    if (this.evade && b.tick < this.evade.until) {
      out.mx = this.evade.x
      out.mz = this.evade.z
      return
    }
    this.evade = null
    const d = Math.hypot(me.x, me.z)
    if (d < HOME) return
    out.mx = (-me.x / d) * 0.7
    out.mz = (-me.z / d) * 0.7
  }

  /** ずっと近い敵が別に居れば、狙いを移す */
  private relock(b: Battle, me: Unit, gap: number, out: Input): void {
    if (b.tick < this.nextLock) return
    this.nextLock = b.tick + 15
    const near = b.nearestEnemy(me)
    if (near && near.id !== this.foeId && b.gap(me, near) + NEARER < gap && b.tick - me.lockTick > b.data.rules.lockCycleTicks) out.lock = true
  }

  /** 満タンでも1発でほとんど持っていかれる技か。大きさの違う相手との戦いで効く */
  private deadly(b: Battle, me: Unit, foe: Unit, m: Move): boolean {
    return fullPower(b.data, m) * b.form(foe).stats.power >= me.maxHp * 0.75
  }

  /** 1つの危険につき1回だけ、避けるかどうかを決める */
  private judge(key: string, extra = 0, skill = this.profile.dodgeSkill): boolean {
    let v = this.judged.get(key)
    if (v === undefined) {
      v = this.rng() < Math.max(skill, Math.min(WARY, skill + extra))
      if (this.judged.size > 200) this.judged.clear()
      this.judged.set(key, v)
    }
    return v
  }

  /** 見えている危険な範囲をすべて挙げる。見えているのは少し前の姿なので、その分を足して残り時間を見積もる。味方の大技も当たるので見る */
  private zones(b: Battle, me: Unit): Zone[] {
    const out: Zone[] = []
    const late = this.profile.reaction
    const was = this.sight.at(me.id, late)
    for (const o of b.units) {
      if (o === me || o.hp <= 0) continue
      const old = this.sight.past(b, o.id, late)
      if (!old.moveId) continue
      const m = b.move(old.moveId)
      const friend = o.team === me.team
      if (friend && m.kind !== 'big') continue
      if (!friend && m.kind === 'big' && old.serial !== this.lastBig.get(o.id)) {
        this.lastBig.set(o.id, old.serial)
        this.bigs = this.bigs.filter((v) => b.tick - v.tick < MEMORY)
        this.bigs.push({ id: o.id, tick: b.tick })
      }
      const left = m.windup - (old.t + late)
      // 体から離れた後は、下で見る
      if (left <= (m.delay === undefined ? -m.active : 0) || old.shape.type === 'shot' || old.shape.type === 'none') continue
      let pose = old.pose
      // 範囲が固まるまでは、自分を追ってくる。見えた後に自分が動いた分だけ、ずらして考える
      if (!friend && was && old.t < m.windup - m.aimLock && Math.abs(angleDiff(pose.facing, Math.atan2(was.z - pose.z, was.x - pose.x))) < TRACKED) {
        const dx = me.x - was.x
        const dz = me.z - was.z
        pose = { ...pose, x: pose.x + dx, z: pose.z + dz, aimX: pose.aimX + dx, aimZ: pose.aimZ + dz }
      }
      const key = `m${old.serial}`
      out.push({ m, shape: old.shape, pose, left: left + (m.delay ?? 0), active: m.active, friend, key, owner: o })
      // 続きが出る型は、続きの分も初めから見込む。出た後は、下で見る
      const echo = left > 0 ? b.traitOf(o, m).echo : undefined
      if (echo) out.push({ m, ...farther(old.shape, pose, echo.step), left: left + echo.delay, active: m.active, friend, key, owner: o })
    }
    for (const w of b.blows) {
      const m = b.move(w.moveId)
      const friend = w.team === me.team
      if (w.ownerId === me.id || (friend && m.kind !== 'big') || w.shape.type === 'shot') continue
      // 体の技と同じで、出てから反応の遅れの分だけたつまでは気づかない
      if (m.windup + w.t < late) continue
      const left = w.wait - w.t
      if (left > -w.active) out.push({ m, shape: w.shape, pose: w.pose, left, active: w.active, friend, key: `m${w.serial}`, owner: b.units[w.ownerId] })
    }
    return out
  }

  private watchThreats(b: Battle, me: Unit, out: Input): void {
    const r = b.form(me).radius
    const spec = b.dodgeOf(me)
    const canDodge = me.energy >= spec.cost && me.held === 0
    // 続けて跳べる型は、1回で抜けきれないとき、跳んでいる間にもう一度押す
    if (this.leap.again && me.action.type === 'dodge') {
      if (me.action.t < spec.ticks - 2) return
      this.leap.again = false
      if (canDodge) { out.dodge = true; this.evade = { x: this.leap.x, z: this.leap.z, until: b.tick + 6 } }
      return
    }
    // 予約した回避
    if (this.dodgeAt >= 0 && b.tick >= this.dodgeAt) {
      this.dodgeAt = -1
      if (canDodge && this.evade) {
        out.dodge = true
        this.evade.x = this.leap.x
        this.evade.z = this.leap.z
        return
      }
    }
    const zones = me.action.type === 'idle' ? this.zones(b, me) : []
    let soon = Infinity
    let deepest = 0
    let ally = true
    /** 輪が縮み始めるまでの残り。輪の中に居なければ Infinity */
    let round = Infinity
    for (const v of zones) {
      const { m, owner: o } = v
      // 通り過ぎた輪には、もう構わない
      if (v.shape.type === 'ring' && v.left < 0 && contact(m, v.shape, v.active, v.pose, me.x, me.z, r) < -v.left - 4) continue
      const d = distToWhole(v.shape, v.pose, me.x, me.z)
      if (d >= r + 4) continue
      const extra = m.kind === 'big' ? this.profile.wary + this.profile.habit * (this.bigs.filter((w) => w.id === o.id).length - 1) + (this.deadly(b, me, o, m) ? DEADLY : 0) + (b.move(b.currentMoves(me).normal).windup > SLOW ? HELPLESS : 0) : 0
      if (!(v.friend ? this.judge(`a${v.key}`, 0, this.profile.mind) : this.judge(v.key, extra))) continue
      const hit = contact(m, v.shape, v.active, v.pose, me.x, me.z, r)
      let left = v.left + (hit === Infinity ? 0 : hit)
      // 何度も当たる技は、次に当たる時までの残りを見る
      if (m.times) while (left < 0 && left + v.active / m.times < v.left + v.active) left += v.active / m.times
      if (v.left + v.active <= 0 || (hit !== Infinity && left < -v.active / (m.times ?? 1))) continue
      if (left < soon) soon = left
      if (v.shape.type === 'ring') round = Math.min(round, v.left)
      deepest = Math.max(deepest, r + 4 - d)
      if (!v.friend) ally = false
    }
    if (deepest > 0) {
      const speed = (b.form(me).stats.speed / 60) * b.footing(me)
      // 縮み始めた輪は、外へは歩いて抜けられない。切れ目から出る
      const free = (x: number, z: number): number => Math.min(...zones.map((v) => v.shape.type === 'ring' && v.left <= 0 && Math.hypot(x - v.pose.aimX, z - v.pose.aimZ) > v.shape.radius - r ? 0 : distToWhole(v.shape, v.pose, x, z)))
      const dir = this.exitDir(b, me, free, r)
      const walk = (deepest + dir.need) / speed
      const ring = round < Infinity
      if (!ally && walk > soon && (ring || this.dodgeAt < 0) && canDodge) {
        // 後ろへしか動けない型は、後ろ側の向きから選ぶ。回避は物をすり抜けるので、歩く道とは別に探す
        const way = spec.back || b.things.length ? this.exitDir(b, me, free, r, spec.back ? b.target(me) : null, spec.distance) : dir
        this.dodgeAt = b.tick + Math.max(0, soon - EARLY)
        this.leap = { x: way.x, z: way.z, again: !ring && (spec.chain ?? 1) > 1 && way.need > spec.distance && me.energy >= spec.cost * 2 }
      }
      // 輪から歩いて出られないなら、動かずに引きつける。動くと、触れる時がずれる
      const stay = ring && walk > round
      this.evade = { x: stay ? 0 : dir.x, z: stay ? 0 : dir.z, until: b.tick + 6 }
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
      // 休んでいる間は歩いてよけるだけにする。回避に使うと、いつまでも気力が戻らない
      // 消える型は出るまで、踏ん張る型は届くまで、引きつけてから押す
      if (walk > ticks && ticks < 7 && canDodge && !this.resting && me.energy > b.data.rules.energy.max * 0.35) {
        out.dodge = true
        // 詰めたいときは、弾をすり抜けて斜め前へ。横へよけてばかりだと、いつまでも近づけない
        const foe = this.foeId >= 0 ? b.units[this.foeId] : null
        if (foe && b.gap(me, foe) > this.wantGap + ADVANCE) {
          const d = Math.hypot(foe.x - me.x, foe.z - me.z) || 1
          this.evade.x += (1.5 * (foe.x - me.x)) / d
          this.evade.z += (1.5 * (foe.z - me.z)) / d
          const l = Math.hypot(this.evade.x, this.evade.z) || 1
          this.evade.x /= l
          this.evade.z /= l
        }
      }
    }
  }

  /** 危険な範囲から、いちばん早く出られる向き。jump: 回避で動く長さ。歩くなら0。歩く道は、通れない物の手前で途切れる */
  private exitDir(b: Battle, me: Unit, dist: (x: number, z: number) => number, r: number, behind: Unit | null = null, jump = 0): { x: number; z: number; need: number } {
    const walls = b.things.filter((w) => b.bars(w, me))
    const shut = (x: number, z: number): boolean => walls.some((w) => b.toThing(w, x, z) < r && b.toThing(w, x, z) < b.toThing(w, me.x, me.z))
    // もう外に居るなら、動かない
    if (jump === 0 && dist(me.x, me.z) > r + 2) return { x: 0, z: 0, need: 0 }
    let best = { x: 0, z: 0, need: 999 }
    let time = 999
    let flow = 0
    const lim = b.data.rules.arenaRadius - r
    // 画面の向きではなく、相手の居る方角を基準に見る。後ずさりは遅いので、その分は遠いとみなす。同じ早さなら、いま動いている向き、次に横の向き
    const foe = b.target(me)
    const base = (foe ? Math.atan2(foe.z - me.z, foe.x - me.x) : me.facing) + (this.strafeDir * Math.PI) / 2
    for (let i = 0; i < 12; i++) {
      const a = base + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * this.strafeDir * Math.PI) / 6
      const x = Math.cos(a)
      const z = Math.sin(a)
      if (behind && x * (behind.x - me.x) + z * (behind.z - me.z) > 0) continue
      if (jump > 0 && walls.length && shut(me.x + x * jump, me.z + z * jump)) continue
      const slow = jump === 0 && foe ? 1 - (1 - b.data.rules.backpedal) * Math.max(0, -Math.cos(a - Math.atan2(foe.z - me.z, foe.x - me.x))) : 1
      for (let s = 0; s <= REACH_OUT; s += 6) {
        // 端に当たったら、端に沿って滑る
        const over = Math.max(1, Math.hypot(me.x + x * s, me.z + z * s) / lim)
        const px = (me.x + x * s) / over
        const pz = (me.z + z * s) / over
        if (jump === 0 && walls.length && shut(px, pz)) break
        if (dist(px, pz) > r + 2) {
          const on = x * me.vx + z * me.vz
          const c = s / slow
          if (c < time - 1e-6 || (c < time + 1e-6 && on > flow + 1e-6)) { best = { x, z, need: s }; time = c; flow = on }
          break
        }
      }
    }
    return best
  }

  /** 距離ごとに、技がどれくらい期待できるか(1秒あたり)を答える関数を作る。from は今の帯で、渡せば帯の切り替わりの遊びも見込む */
  private value(data: GameData, form: Form, energy: number, from?: Band): (gap: number) => number {
    const rate = (id: string, weight: number): { m: Move; min: number; max: number; v: number } => {
      const m = data.moves[id]
      const cycle = (m.windup + (m.delay === undefined ? m.active : 1) + m.recovery) / 60
      return { m, ...gapRange(m, form.radius, this.size), v: (weight * fullPower(data, m) * form.stats.power) / cycle }
    }
    const slots = BANDS.map((b) => {
      const { normal, big } = form.moves[b]
      return big && energy >= data.moves[big].cost ? [rate(normal, 1), rate(big, 0.5)] : [rate(normal, 1)]
    })
    return (gap) => {
      let sum = 0
      for (const o of slots[BANDS.indexOf(from ? nextBand(form, from, gap, data.rules.bandMargin) : plainBand(form, gap))]) if (gap >= o.min && gap <= o.max) sum += o.v * hitRate(o.m, gap)
      return sum
    }
  }

  private chooseGap(data: GameData, form: Form, me: Unit, foeForm: Form, foeEnergy: number, now: number, quiet: number): number {
    const reach = Math.max(longestReach(data, form), longestReach(data, foeForm))
    if (this.profile.spacing === 'edge') return reach - 12
    // しばらく誰にも当たっていなければ、危険を承知で当てやすい距離へ詰める
    const risk = this.profile.risk * clamp(1.6 - quiet / 300, 0.1, 1)
    // 帯の端ちょうどに立っても、技は切り替わらない。切り替わる所まで入る
    const own = this.value(data, form, me.energy, me.band)
    const other = this.value(data, foeForm, foeEnergy)
    let best = now
    let top = -Infinity
    for (let g = 0; g <= reach - 6; g += 6) {
      const mine = this.resting ? 0 : own(g)
      const theirs = other(g)
      const home = !this.resting && nextBand(form, me.band, g, data.rules.bandMargin) === form.best ? this.profile.home : 0
      const score = mine + home - (this.resting ? 1.5 : risk) * theirs - Math.abs(g - now) * 0.02
      if (score > top) { top = score; best = g }
    }
    return best
  }

  /** 撃てない間は、詰めたい距離の少し外で、相手の技が届きにくい所に居る */
  private chooseWait(data: GameData, foeForm: Form, foeEnergy: number): number {
    if (this.profile.spacing === 'edge') return this.wantGap
    const other = this.value(data, foeForm, foeEnergy)
    let best = this.wantGap
    let top = -Infinity
    for (let g = this.wantGap; g <= this.wantGap + 48; g += 6) {
      const score = -this.profile.risk * other(g) - (g - this.wantGap) * 0.12
      if (score > top) { top = score; best = g }
    }
    return best
  }

  private steer(b: Battle, me: Unit, foe: Unit, gap: number, order: Order | null, out: Input): void {
    const dx = foe.x - me.x
    const dz = foe.z - me.z
    const d = Math.hypot(dx, dz) || 1
    const nx = dx / d
    const nz = dz / d
    let goal = b.tick < this.nextAttack - 8 && !this.resting ? this.waitGap : this.wantGap
    if (order && !order.attack) goal = Math.max(this.waitGap, order.hold)
    // 向きを変えるのが遅い相手には、密着したまま同じ向きに回り続けて背中を取る
    const orbit = !order && this.profile.strafe > 0 && b.form(me).best === 'near' && this.orbits(b, me, foe)
    if (orbit) goal = Math.min(goal, 10)
    const toward = clamp((gap - goal) / 14, -1, 1)
    // 飛ぶ技が届く距離を、まっすぐ歩いて詰めない
    let side = this.profile.strafe * this.strafeDir * (gap > 60 ? 1.2 : 1 - Math.abs(toward) * 0.5)
    // 詰めたいのに離され続けたら、回り込むのをやめて、まっすぐ追う
    if (gap <= goal + 16 || this.resting) this.nearAt = b.tick
    if (b.tick - this.nearAt > PURSUE) side = 0
    if (orbit && gap < 70) side = this.strafeDir * 1.5
    // 端に追い込まれたら、中央側へ回り込む
    const edge = Math.hypot(me.x, me.z) / (b.data.rules.arenaRadius - b.form(me).radius)
    if (edge > 0.85 && toward < 0) {
      const c = -me.x * -nz + -me.z * nx
      this.strafeDir = c >= 0 ? 1 : -1
      side = this.strafeDir
    }
    // 群れの中では、割り当てられた方角へ回り込む。攻める番の間は、多少ずれていても攻めを優先する
    if (order) {
      const off = angleDiff(Math.atan2(-nz, -nx), order.bearing)
      const slack = order.attack ? 0.45 : 0.15
      if (Math.abs(off) > slack) side = clamp(-off / 0.3, -1, 1) * (order.attack ? 0.7 : 1)
      else if (!order.attack) side = 0
    }
    let mx = nx * toward - nz * side
    let mz = nz * toward + nx * side
    // 狙っていない敵には囲まれないよう離れる
    for (const o of b.units) {
      if (o.team === me.team || o === foe || o.hp <= 0) continue
      const g = b.gap(me, o)
      if (g >= CROWD) continue
      const k = (1 - g / CROWD) / (Math.hypot(me.x - o.x, me.z - o.z) || 1)
      mx += (me.x - o.x) * k
      mz += (me.z - o.z) * k
    }
    // 通れない物には突き当たらず、沿って回り込む
    for (const w of b.things) {
      if (!b.bars(w, me) || b.toThing(w, me.x + mx * SKIRT, me.z + mz * SKIRT) > b.form(me).radius) continue
      const half = b.spec(w).halfLength
      // 壁は長さの向きへ、丸い物は接する向きへ
      let tx = half ? Math.cos(w.angle) : -(me.z - w.z)
      let tz = half ? Math.sin(w.angle) : me.x - w.x
      const n = Math.hypot(tx, tz) || 1
      const way = half ? (me.x - w.x) * tx + (me.z - w.z) * tz || this.strafeDir : this.strafeDir
      const k = Math.sign(way) / n
      tx *= k
      tz *= k
      const back = Math.hypot(me.x - w.x, me.z - w.z) || 1
      mx = tx + ((me.x - w.x) / back) * 0.2
      mz = tz + ((me.z - w.z) / back) * 0.2
    }
    const l = Math.hypot(mx, mz)
    if (l > 1) { mx /= l; mz /= l }
    if (l < 0.12) { mx = 0; mz = 0 }
    out.mx = mx
    out.mz = mz
  }

  /** 回り込む速さが、相手の向きを変える速さに迫るか */
  private orbits(b: Battle, me: Unit, foe: Unit): boolean {
    const d = Math.hypot(foe.x - me.x, foe.z - me.z) || 1
    return b.form(me).stats.speed / d > b.form(foe).stats.turn * ORBIT
  }

  /** 背中を取れる相手なら、正面では手を出さずに回る。隙があれば待たない。いつまでも回り続けはしない */
  private circling(b: Battle, me: Unit, foe: Unit, old: Seen, gap: number): boolean {
    const f = b.form(foe)
    const n = b.move(f.moves[plainBand(f, gap)].normal)
    const open = old.busy || (old.moveId !== null && old.t > b.move(old.moveId).windup)
    if (open || n.shape.type !== 'arc' || gap > n.shape.outer || !this.orbits(b, me, foe)) { this.circleFrom = b.tick; return false }
    const off = Math.abs(angleDiff(old.pose.facing, Math.atan2(me.z - foe.z, me.x - foe.x)))
    return off < (n.shape.halfAngle * Math.PI) / 180 && b.tick - this.circleFrom < PATIENCE
  }

  /** 苦手な距離まで近づかれたら、回避で抜け出す。壁ぎわでは横へ抜ける */
  private escape(b: Battle, me: Unit, foe: Unit, gap: number, out: Input): void {
    const form = b.form(me)
    const spec = b.dodgeOf(me)
    if (spec.distance === 0 || me.held > 0) return
    // 遠くが苦手な型は、離れても抜け出せない
    if (me.band !== form.worst || me.band === 'far' || gap > this.wantGap - 24 || b.tick < this.nextEscape) return
    this.nextEscape = b.tick + 20
    if (me.energy < spec.cost * 2 || this.rng() >= this.profile.dashOut) return
    const away = Math.atan2(me.z - foe.z, me.x - foe.x)
    const far = b.data.rules.arenaRadius - form.radius
    for (const turn of [0.5, -0.5, 1.2, -1.2, 1.8, -1.8]) {
      const a = away + turn * this.strafeDir
      const x = Math.cos(a)
      const z = Math.sin(a)
      const d = spec.distance
      if (Math.hypot(me.x + x * d, me.z + z * d) > far) continue
      out.dodge = true
      out.mx = x
      out.mz = z
      return
    }
  }

  /** 相手が歩いて離れていく速さ(1ティックあたり)。見えているのは反応の遅れの分だけ前の動き。踏み込みや回避の勢いは続かないので、歩く速さまでとみなす */
  private recede(b: Battle, me: Unit, foe: Unit): number {
    const p = this.sight.at(foe.id, this.profile.reaction + 8)
    const q = this.sight.at(foe.id, this.profile.reaction)
    if (!p || !q) return 0
    const d = Math.hypot(foe.x - me.x, foe.z - me.z) || 1
    const walk = b.form(foe).stats.speed / 60
    return clamp(((q.x - p.x) * (foe.x - me.x) + (q.z - p.z) * (foe.z - me.z)) / d / 8, -walk, walk)
  }

  /** 相手が最近見せた、横へ動くいちばんの速さ(1ティックあたり)。技、ひるみ、回避の間は数えない */
  private sway(me: Unit, foe: Unit): number {
    const d = Math.hypot(foe.x - me.x, foe.z - me.z) || 1
    let top = 0
    for (let ago = this.profile.reaction; ; ago += 4) {
      const p = this.sight.at(foe.id, ago + 8)
      const q = this.sight.at(foe.id, ago)
      if (!p || !q) break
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

  /** 範囲が固まるまでに、相手の方を向ききれるか。足元を囲む技は向きを問わない */
  private lined(b: Battle, me: Unit, foe: Unit, m: Move): boolean {
    const s = m.shape
    if ((s.type === 'circle' && !m.dash) || atTarget(s) || s.type === 'none' || m.path === 'behind') return true
    const f = b.form(foe).radius
    const d = Math.hypot(foe.x - me.x, foe.z - me.z) || 1
    const slack = s.type === 'arc' ? (s.halfAngle * Math.PI) / 180 : Math.atan2(halfWidth(m) + f * 0.6, d)
    const off = Math.abs(angleDiff(me.facing, Math.atan2(foe.z - me.z, foe.x - me.x)))
    return off - (b.form(me).stats.turn / 60) * (m.windup - m.aimLock + b.data.rules.aimTurnTicks) <= slack
  }

  /** いま出すと、何体に当たりそうか */
  private catches(b: Battle, me: Unit, foe: Unit, m: Move): number {
    const s = m.shape
    if (s.type === 'line' || s.type === 'shot' || s.type === 'none' || m.path === 'behind') return 1
    const facing = atTarget(s) ? Math.atan2(foe.z - me.z, foe.x - me.x) : me.facing
    const r = b.form(me).radius
    const d = r + clamp(b.gap(me, foe), atTarget(s) ? s.minRange ?? 0 : 0, atTarget(s) ? s.range ?? 0 : Infinity) + this.size
    const p = { x: me.x, z: me.z, facing, radius: r, aimX: me.x + Math.cos(facing) * d, aimZ: me.z + Math.sin(facing) * d }
    return b.enemies(me).filter((o) => distToWhole(s, p, o.x, o.z) < b.form(o).radius - 2).length
  }

  /** 相手との間に、弾を止める壊せない物があるか */
  private shut(b: Battle, me: Unit, foe: Unit): boolean {
    for (const w of b.things) {
      const p = b.spec(w)
      if (!(p.tough || p.hp === undefined) || !(p.stops === 'all' || (p.stops === 'foe' && w.team !== me.team))) continue
      for (let i = 1; i < 12; i++) if (b.toThing(w, me.x + ((foe.x - me.x) * i) / 12, me.z + ((foe.z - me.z) * i) / 12) < 3) return true
    }
    return false
  }

  private attack(b: Battle, me: Unit, foe: Unit, old: Seen, gap: number, ex: number, allowBig: boolean, out: Input): void {
    const slot = b.currentMoves(me)
    const r = b.form(me).radius
    // 詰めたい距離より遠く、ここで撃っても見合わないなら、足を止めずに進む
    const worth = this.value(b.data, b.form(me), me.energy)
    const here = worth(gap)
    const goal = worth(this.wantGap)
    const short = gap > this.wantGap + 16 || (gap > this.wantGap && me.band !== plainBand(b.form(me), this.wantGap))
    const closing = !this.back && short && here < goal * 0.45
    if (!closing) this.chaseFrom = -1
    else if (this.chaseFrom < 0) this.chaseFrom = b.tick
    if (closing && b.tick - this.chaseFrom < CHASE) {
      const spec = b.dodgeOf(me)
      if (gap > this.wantGap + 50 && ex > 0.55 && spec.distance > 0 && !spec.back && me.held === 0 && this.rng() < this.profile.dashIn) {
        const a = Math.atan2(foe.z - me.z, foe.x - me.x) + this.strafeDir * 0.35
        out.dodge = true
        out.mx = Math.cos(a)
        out.mz = Math.sin(a)
      }
      this.nextAttack = b.tick + 14
      return
    }
    if (!this.back && this.circling(b, me, foe, old, gap)) { this.nextAttack = b.tick + 3; return }
    // 当たる瞬間に相手がどこに居るかを、少し前の歩き方から見込む
    const away = this.recede(b, me, foe)
    const inside = (m: Move, slack: number): boolean => {
      const g = gapRange(m, r, this.size)
      // 縛られている間は、踏み込めない
      if (me.held > 0) g.max -= m.dash?.max ?? 0
      const then = Math.max(0, gap + away * (m.windup + lateTicks(m, gap)))
      if (!atTarget(m.shape)) return then >= g.min && then <= g.max - slack
      // 相手の足元に出す技は、範囲が固まる時の位置をねらう。近すぎるとねらいが奥へずれるが、円に入れば当たる
      const lock = Math.max(0, gap + away * (m.windup - m.aimLock))
      return lock <= g.max - slack && Math.abs(Math.max(lock, g.min) - then) < depth(m.shape) + b.form(foe).radius - 2
    }
    // 弾を撃つ物を置く大技は、間に通れない物があれば置かない
    const wasted = slot.big !== null && b.data.things[b.move(slot.big).leave ?? '']?.shoots !== undefined && this.shut(b, me, foe)
    if (allowBig && slot.big && !wasted && !b.rooted(me, b.move(slot.big)) && (this.back || ex >= this.profile.bigEnergy) && this.lined(b, me, foe, b.move(slot.big))) {
      const m = b.move(slot.big)
      const m0 = old.moveId ? b.move(old.moveId) : null
      // 相手の隙、またはひるみ中なら狙い目
      const open = old.busy || (m0 !== null && old.t > m0.windup)
      // 切り返し。ひるまない間に範囲が固まる大技なら、連打を受けながらでも必ず出せる。次の1発で押される分は見込む
      const f = b.form(foe)
      const push = b.move(f.moves[plainBand(f, gap)].normal).knock * b.knockScale(f, b.form(me))
      // 範囲が固まってから歩いて外へ出られる相手には、外して隙をさらすだけなので出さない
      const caught = this.sway(me, foe) * m.aimLock < halfWidth(m) + f.radius
      const need = m.windup - m.aimLock
      // 当たる範囲のない技では、相手を止められない
      const sure = this.back && m.shape.type !== 'none' && need < me.staggerGuard && inside(m, push) && caught && !this.slips(b, m, foe, gap)
      if (sure && me.energy >= m.cost && this.linger(b, me, need)) return
      // まとめて巻き込めるなら、積極的に出す
      const many = this.catches(b, me, foe, m)
      const surround = many > 1 && !atTarget(m.shape)
      const chance = this.profile.bigChance * (me.band === b.form(me).best ? this.profile.show : 1)
      if (me.energy >= m.cost && (sure || !this.back && (surround || inside(m, 6)) && this.rng() < (open ? Math.min(1, chance * 1.6) : chance * 0.5) * clamp(many ** 2, 1, CROWDED))) {
        out.big = true
        this.back = false
        this.chaseFrom = -1
        this.nextAttack = b.tick + b.totalTicks(m) + this.wait()
        return
      }
    }
    const n = b.move(slot.normal)
    if (!this.lined(b, me, foe, n)) return
    // 通れない物の向こうへは、弾を撃たない。壊せる物なら、撃って壊す
    if (n.shape.type === 'shot' && this.shut(b, me, foe)) { this.nextAttack = b.tick + 6; return }
    // ひるまない間に届かない通常技では切り返さない。撃ち合いに戻る
    if (this.back && n.windup + lateTicks(n, gap) >= me.staggerGuard) {
      this.back = false
      this.nextAttack = Math.max(this.nextAttack, b.tick + 6 + this.rng() * 10)
      return
    }
    // 横へ歩いてよけ続ける相手には、弾を無駄に撃たず、気力を溜めて1発の威力を上げてから撃つ
    const wide = n.shape.type !== 'shot' || this.sway(me, foe) * (n.aimLock + lateTicks(n, gap)) < n.shape.radius + b.form(foe).radius
    const need = wide ? this.profile.normalEnergy : Math.max(this.profile.normalEnergy, this.profile.hold)
    if (this.back && inside(n, 2) && this.linger(b, me, n.windup + lateTicks(n, gap))) return
    if ((this.back || ex >= need && !this.resting) && inside(n, 2)) {
      out.normal = true
      this.back = false
      this.chaseFrom = -1
      this.nextAttack = b.tick + b.totalTicks(n) + this.wait()
      return
    }
    // 撃てる状況でなければ、少し待って考え直す
    this.nextAttack = b.tick + 4
  }
}

/** 動く相手に当たりそうな割合の見積もり。遅い技、遠い技ほど低い */
function hitRate(m: Move, gap: number): number {
  return clamp(1 - (m.windup + lateTicks(m, gap)) / 75, 0.15, 1)
}

/** 横へ逃げる相手から見た、範囲の半分の幅。扇は近くで広いので、歩いては逃げられないとみなす */
function halfWidth(m: Move): number {
  const s = m.shape
  switch (s.type) {
    case 'line': return s.halfWidth
    case 'bar': return s.halfLength
    case 'circle':
    case 'cluster':
    case 'ring':
    case 'shot': return s.radius
    default: return Infinity
  }
}

/** 狙った所に出す範囲の、前後の半分の幅 */
function depth(s: Shape): number {
  return s.type === 'bar' ? s.halfWidth : 'radius' in s ? s.radius : 0
}
