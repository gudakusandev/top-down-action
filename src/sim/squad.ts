import type { Input, Unit } from './types.ts'
import { NO_INPUT } from './types.ts'
import type { Battle } from './battle.ts'
import { gapRange, longestReach } from './data.ts'
import { TAU, angleDiff } from './math.ts'

/** 群れの中での役割。attack/big: いま攻撃してよいか、大技を構えてよいか */
export interface Order {
  attack: boolean
  big: boolean
  /** 攻撃しない間に居る距離(縁から縁) */
  hold: number
  /** 相手から見て、どの方角に居るか */
  bearing: number
}

export interface Brain { think(b: Battle, me: Unit, order?: Order | null): Input }

/** 隣の仲間と、これ以上は広がらない角度 */
const SPREAD = (48 / 180) * Math.PI
/** 前に出ている間に出す技の数。これだけ出したら後ろと代わる */
const SWINGS = 2
/** いちばん広い空きが、これ以上ほかより広くなったら、空ける方角を移す */
const SWAP = 0.35

/**
 * その側で、いま攻めている個体と、まだ当たりうる大技の数。
 * 体から離れた攻撃、飛んでいる弾、撃つ前の花も数える。1つの技は、どこまで続いても1つ
 */
export function assault(b: Battle, team: number): { units: Set<number>; bigs: number } {
  const units = new Set<number>()
  const bigs = new Set<number>()
  for (const u of b.units) {
    const a = u.action
    if (u.team !== team || u.hp <= 0 || a.type !== 'move') continue
    units.add(u.id)
    const m = b.move(a.moveId)
    if (m.kind === 'big' && a.t <= m.windup + b.liveTicks(m)) bigs.add(a.serial)
  }
  for (const s of b.shots) if (s.team === team) units.add(s.ownerId)
  for (const w of b.blows) {
    if (w.team !== team) continue
    units.add(w.ownerId)
    if (b.move(w.moveId).kind === 'big') bigs.add(w.serial)
  }
  for (const w of b.things) {
    const gun = b.spec(w).shoots
    if (!gun || w.team !== team) continue
    const next = Math.max(0, Math.ceil((w.t - gun.first) / gun.every))
    if (next >= gun.times) continue
    bigs.add(w.serial)
    if (w.wait === 0 && gun.first + next * gun.every - w.t <= gun.lock) units.add(w.ownerId)
  }
  return { units, bigs: bigs.size }
}

interface Post { front: boolean; since: number; left: number; swings: number; serial: number; big: number }

/**
 * 群れの指揮。1体の強さは変えず、誰が攻めるか、どこに立つかだけを決める。
 * 同時に攻めるのは2体まで、大技を構えるのは1体まで。一方向は必ず空ける。
 */
export class Swarm {
  readonly team: number
  /** 空けておく方角(相手から見て)。まだ決めていなければ null */
  open: number | null = null
  private posts = new Map<number, Post>()

  constructor(team: number) { this.team = team }

  orders(b: Battle): Map<number, Order> {
    const out = new Map<number, Order>()
    const foe = b.lead(1 - this.team)
    const all = b.units.filter((u) => u.team === this.team && u.hp > 0)
    if (all.length < 2 || !foe || foe.hp <= 0) return out
    for (const u of all) if (!this.posts.has(u.id)) this.posts.set(u.id, { front: false, since: 0, left: -1, swings: 0, serial: 0, big: -1 })
    this.rotate(b, all, foe)
    const big = this.pickBig(b, all, foe)
    const spots = this.spread(b, all, foe)
    for (const u of all) {
      const p = this.posts.get(u.id)!
      out.set(u.id, { attack: p.front, big: u === big, hold: this.hold(b, u, foe), bearing: spots.get(u.id)! })
    }
    return out
  }

  /** 前に出る2体を入れ替える。技の途中の個体は、終わるまで前の数に入れておく */
  private rotate(b: Battle, all: Unit[], foe: Unit): void {
    const { attackers, turn } = b.data.rules.swarm
    for (const u of all) {
      const p = this.posts.get(u.id)!
      const a = u.action
      if (a.type === 'move') {
        if (a.serial !== p.serial) {
          p.serial = a.serial
          p.swings++
          if (b.move(a.moveId).kind === 'big') { p.big = b.tick; p.swings = SWINGS }
        }
      } else if (p.front && (p.swings >= SWINGS || b.tick - p.since > turn)) {
        p.front = false
        p.left = b.tick
      }
    }
    // 後ろへ代わっても、撃った弾や置いた攻撃が残っている間は、攻めている数に入れる
    const busy = assault(b, this.team).units
    // 花はまだ狙っていなくても、いずれ撃つ。撃ち終わるまで、その席を空けておく
    for (const w of b.things) { const gun = b.spec(w).shoots; if (gun && w.team === this.team && w.t < gun.first + (gun.times - 1) * gun.every) busy.add(w.ownerId) }
    for (const u of all) if (this.posts.get(u.id)!.front) busy.add(u.id)
    let room = attackers - busy.size
    const rest = all
      .filter((u) => !this.posts.get(u.id)!.front)
      .sort((u, v) => this.posts.get(u.id)!.left - this.posts.get(v.id)!.left || b.gap(u, foe) - b.gap(v, foe))
    for (const u of rest) {
      if (room-- <= 0) break
      Object.assign(this.posts.get(u.id)!, { front: true, since: b.tick, swings: 0 })
    }
  }

  /** 大技を構えてよい1体。誰かが構えている間と、相手が縛られていて避けられない間は、ほかには許さない */
  private pickBig(b: Battle, all: Unit[], foe: Unit): Unit | null {
    if (foe.held > 0 || assault(b, this.team).bigs >= b.data.rules.swarm.bigs) return null
    let best: Unit | null = null
    for (const u of all) {
      const p = this.posts.get(u.id)!
      if (p.front && (!best || p.big < this.posts.get(best.id)!.big)) best = u
    }
    return best
  }

  /** 攻めない間の距離。自分の得意距離の外側で、相手のすぐ出る技が届かない所 */
  private hold(b: Battle, u: Unit, foe: Unit): number {
    const f = b.form(u)
    const g = b.form(foe)
    const clear = gapRange(b.move(g.moves.near.normal), g.radius).max + 12
    const own = f.best === 'near' ? f.bands.near + 12 : f.best === 'mid' ? (f.bands.near + f.bands.mid) / 2 : (f.bands.mid + f.bands.far) / 2
    return Math.min(Math.max(own, clear), longestReach(b.data, f) - 4)
  }

  /** 立つ方角。いちばん広く空いている方角を空けたまま、残りの側に間をあけて並ぶ */
  private spread(b: Battle, all: Unit[], foe: Unit): Map<number, number> {
    const at = all.map((u) => ({ id: u.id, a: Math.atan2(u.z - foe.z, u.x - foe.x) })).sort((p, q) => p.a - q.a)
    const n = at.length
    const holes = at.map((p, i) => {
      const width = i + 1 < n ? at[i + 1].a - p.a : at[0].a + TAU - p.a
      return { width, mid: p.a + width / 2 }
    })
    let pick = holes.reduce((p, q) => (q.width > p.width ? q : p))
    if (this.open !== null) {
      const open = this.open
      const now = holes.find((h) => Math.abs(angleDiff(h.mid, open)) <= h.width / 2)
      if (now && now.width + SWAP > pick.width) pick = now
    }
    this.open = pick.mid
    const center = pick.mid + Math.PI
    const usable = TAU - (b.data.rules.swarm.open / 180) * Math.PI
    // 体の幅の分だけ内側に収める
    const widest = Math.max(...all.map((u) => Math.atan2(b.form(u).radius, Math.hypot(u.x - foe.x, u.z - foe.z))))
    const step = Math.min(SPREAD + widest, Math.max(0, usable - 2 * widest) / (n - 1))
    const line = at.map((p) => ({ id: p.id, d: angleDiff(center, p.a) })).sort((p, q) => p.d - q.d)
    return new Map(line.map((p, i) => [p.id, center + (i - (n - 1) / 2) * step]))
  }
}

/** 1つの側を動かす。1体ごとに頭を1つ持ち、場に2体以上居るときだけ群れとして指揮する */
export class Crew {
  readonly team: number
  readonly swarm: Swarm
  private make: (unit: Unit) => Brain
  private brains = new Map<number, Brain>()

  constructor(team: number, make: (unit: Unit) => Brain) {
    this.team = team
    this.make = make
    this.swarm = new Swarm(team)
  }

  /** inputs に、この側の全員の入力を書き込む */
  think(b: Battle, inputs: Input[]): void {
    const orders = this.swarm.orders(b)
    for (const u of b.units) {
      if (u.team !== this.team) continue
      if (u.hp <= 0) { inputs[u.id] = NO_INPUT; continue }
      let brain = this.brains.get(u.id)
      if (!brain) this.brains.set(u.id, (brain = this.make(u)))
      inputs[u.id] = brain.think(b, u, orders.get(u.id) ?? null)
    }
  }
}
