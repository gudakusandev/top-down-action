import type { Band, Form, GameData, Input, SimEvent, Unit } from './types.ts'
import { BANDS, NO_INPUT } from './types.ts'
import { Ai } from './ai.ts'
import { Battle } from './battle.ts'
import { Ground } from './ground.ts'
import { TAU, clamp, lerp, makeRng } from './math.ts'
import { Crew } from './squad.ts'
import type { Crossing, Gate, Lamp, Lantern, Region, Spot } from './region.ts'
import { type Growth, Keeper, type Roster, addEmbers, bounty, derive, freshRoster, knownKey, lesson, mendRoster } from './roster.ts'

/** 調べたり挑んだりできる、体の縁からの距離 */
const HAND = 30
const CALL = 84
/** 野生がこちらに気づく距離と、歩きまわる広さ */
const NOTICE = 150
const ROAM = 34
/** 間合いを取り合う長さと、水を渡る長さ(ティック) */
export const MEET = 42
export const CROSS = 44
/** これより近くに居る間は、野生も灯火も戻ってこない。目の前で急に現れないように */
const UNSEEN = 460
/** 乗り換える体が収まる場所を、どこまで探すか */
const SHIFT = 48
/** 戦場の外へ、どこまで歩いて戻れれば、つながっているとみなすか */
const AROUND = 420
/** 中心をはさんで並べないほど狭いとき、2体をまとめてずらす長さ */
const SLIDE = [0, 16, -16, 32, -32, 48, -48]
const TICKS = 60

/** 保存する進み具合 */
export interface Progress {
  v: 1
  /** 遊んだ長さ(ティック) */
  clock: number
  x: number
  z: number
  roster: Roster
  /** 灯した石灯籠と、置き灯籠 */
  lit: string[]
  /** 取り除いた物 */
  gone: string[]
  /** 採った灯火と、去った野生が、戻ってくる時刻 */
  picked: Record<string, number>
  beaten: Record<string, number>
  /** その場所の野生に勝った回数 */
  won: Record<string, number>
}

/** いま通常技のボタンでできること。野生に挑む前には、相手を確かめる画面が開くので、ここでは呼びかけるだけ。ok でなければ、need の種に乗り換えるとできる */
export type Act =
  | { type: 'fight'; spot: Spot; ok: true }
  | { type: 'lantern'; lantern: Lantern; lit: boolean; ok: true }
  | { type: 'lamp'; lamp: Lamp; ok: true }
  | { type: 'break'; gate: Gate; need: string; ok: boolean }
  | { type: 'cross'; crossing: Crossing; to: { x: number; z: number }; need: string; ok: boolean }

/** 歩いている間に起きたこと。表示と音が見る */
export type Note =
  | { type: 'pick'; x: number; z: number; species: string }
  | { type: 'light'; id: string; x: number; z: number; first: boolean }
  | { type: 'open'; lantern: Lantern }
  | { type: 'call'; spot: Spot }
  | { type: 'gone'; gate: Gate }
  | { type: 'cross'; crossing: Crossing }
  | { type: 'swap' }
  | { type: 'narrow' }
  | { type: 'alone' }
  | { type: 'denied'; need: string }
  | { type: 'meet'; spot: Spot | null }
  | { type: 'fight' }

/** 戦いの結果と、手に入った物 */
export interface Spoils {
  won: boolean
  spot: Spot | null
  embers: Record<string, number>
  /** 覚えた技。もう知っている技だけだったら null */
  learned: { band: Band; move: string } | null
  /** とどめを刺した距離 */
  band: Band | null
}

/** 戦う前に見える、相手と、手に入る物 */
export interface Preview {
  spot: Spot
  /** 相手の型(data.forms の番号) */
  foes: string[]
  cost: number
  mine: number
  /** こちらの編成の上限をこえる群れか */
  over: boolean
  embers: Record<string, number>
}

interface Animal { x: number; z: number; facing: number; tx: number; tz: number; wait: number }
interface Wild { spot: Spot; forms: string[]; body: Animal[]; here: boolean }
interface Meeting { spot: Spot | null; t: number; from: Place[]; to: Place[]; ids: string[]; team: string[]; foes: string[]; level: string; x: number; z: number; sx: number; sz: number }
interface Place { x: number; z: number }

/**
 * 1つの地域を歩きまわり、出会った野生とその場で戦う。画面や音には触れない。
 * 歩く間も戦う間も、体を動かすのは Battle で、どちらの側も同じ Input だけで動く
 */
export class Field {
  readonly base: GameData
  /** 手元の個体と、変わり者の野生の型を足したもの */
  data!: GameData
  readonly region: Region
  readonly growth: Growth
  readonly keeper: Keeper
  readonly progress: Progress
  ground: Ground
  walk!: Battle
  fight: Battle | null = null
  phase: 'walk' | 'meet' | 'fight' | 'cross' = 'walk'
  act: Act | null = null
  notes: Note[] = []
  /** 体を並べ直すたびに増える。表示は、これが変わったら作り直す */
  scene = 0
  private wilds: Wild[]
  /** walk の個体の番号から、どの野生の何番目か */
  private who: { wild: Wild; i: number }[] = []
  private meeting: Meeting | null = null
  private crew: Crew | null = null
  private way: { crossing: Crossing; to: Place; from: Place; t: number } | null = null
  private rng: () => number
  /** このティックで、場の時間が進んだか */
  private moved = false

  constructor(data: GameData, growth: Growth, region: Region, saved: Progress | null = null) {
    this.base = data
    this.growth = growth
    this.region = region
    this.progress = saved ?? fresh(data, region)
    this.keeper = new Keeper(data, growth, this.progress.roster)
    this.rng = makeRng(this.progress.clock + 7)
    this.ground = new Ground(region, this.progress.gone)
    this.wilds = region.spots.map((spot) => ({
      spot,
      forms: spot.team.map((m, i) => (m.swaps?.length ? `${spot.id}.${i}` : m.form)),
      body: lineUp(data, spot).map((p) => ({ ...p, facing: Math.PI / 2, tx: p.x, tz: p.z, wait: 0 })),
      here: !((this.progress.beaten[spot.id] ?? 0) > this.progress.clock),
    }))
    // 置いた場所がふさがっていたら(地形のデータを変えた後など)、始めの場所へ戻す
    if (this.ground.room(this.progress.x, this.progress.z) < this.form.radius - 1) { this.progress.x = region.start.x; this.progress.z = region.start.z }
    this.assemble()
  }

  get form(): Form { return this.keeper.form(this.keeper.lead) }
  get me(): Unit { return this.walk.units[0] }
  /** いま画面に出す場 */
  get battle(): Battle { return this.fight ?? this.walk }
  /** いまのティックに、場で起きたこと。体を運んでいる間は何も起きない */
  get events(): SimEvent[] { return this.moved ? this.battle.events : [] }
  get clock(): number { return this.progress.clock }
  /** 歩く場の個体の番号から、どこの野生か。自分なら null */
  spotOf(unit: number): Spot | null { return this.who[unit - 1]?.wild.spot ?? null }

  /** 手元の個体や、居る野生が変わったら、歩く場を組み直す */
  assemble(): void {
    const forms = { ...this.base.forms }
    for (const y of this.keeper.roster.yomori) forms[y.id] = { ...this.keeper.form(y), name: this.keeper.title(y) }
    for (const w of this.wilds) w.spot.team.forEach((m, i) => { if (m.swaps?.length) forms[w.forms[i]] = derive(this.base, this.base.forms[m.form], m.swaps) })
    this.data = { ...this.base, forms }
    const { x, z } = this.progress
    const facing = this.walk?.units[0]?.facing ?? Math.PI / 2
    this.who = this.wilds.filter((w) => w.here).flatMap((wild) => wild.body.map((_, i) => ({ wild, i })))
    const { width, height } = this.region
    this.walk = new Battle(this.data, [
      { team: 0, formId: this.keeper.lead.id, x, z },
      ...this.who.map(({ wild, i }) => ({ team: 1, formId: wild.forms[i], x: wild.body[i].x, z: wild.body[i].z })),
    ], [], { x, z, land: this.ground.things, walk: { x0: 0, z0: 0, x1: width, z1: height } })
    this.walk.units.forEach((u, i) => { u.facing = u.pfacing = i === 0 ? facing : this.who[i - 1].wild.body[this.who[i - 1].i].facing })
    this.scene++
  }

  step(input: Input): void {
    this.notes = []
    this.moved = this.phase === 'fight' || this.phase === 'walk'
    this.progress.clock++
    if (this.phase === 'fight') this.stepFight(input)
    else if (this.phase === 'meet') this.stepMeet()
    else if (this.phase === 'cross') this.stepCross()
    else this.stepWalk(input)
  }

  private stepWalk(input: Input): void {
    const b = this.walk
    const me = this.me
    if (input.lock && this.change(1)) { this.look(); return }
    const inputs: Input[] = [{ ...NO_INPUT, mx: input.mx, mz: input.mz, dodge: input.dodge }]
    this.who.forEach(({ wild, i }, n) => { inputs[n + 1] = this.graze(wild, i, b.units[n + 1]) })
    b.step(inputs)
    this.progress.x = me.x
    this.progress.z = me.z
    this.who.forEach(({ wild, i }, n) => {
      const u = b.units[n + 1]
      Object.assign(wild.body[i], { x: u.x, z: u.z, facing: u.facing })
    })
    this.gather()
    if (this.clock % TICKS === 0) this.comeBack()
    this.look()
    if (input.normal && this.act) this.touch(this.act)
  }

  /** 野生の歩き方。居場所のまわりをゆっくり歩き、近づくと立ち止まってこちらを見る。追いかけてはこない */
  private graze(w: Wild, i: number, u: Unit): Input {
    const a = w.body[i]
    const d = Math.hypot(this.me.x - u.x, this.me.z - u.z)
    if (d > UNSEEN * 1.5) return NO_INPUT
    if (d < NOTICE) {
      const want = Math.atan2(this.me.z - u.z, this.me.x - u.x)
      const off = ((want - u.facing + Math.PI * 3) % TAU) - Math.PI
      u.facing += clamp(off, -0.06, 0.06)
      a.wait = 40
      return NO_INPUT
    }
    if (a.wait > 0) { a.wait--; return NO_INPUT }
    const dx = a.tx - u.x
    const dz = a.tz - u.z
    const l = Math.hypot(dx, dz)
    if (l < 6) {
      const home = lineUp(this.base, w.spot)[i]
      const t = this.rng() * TAU
      const r = this.rng() * ROAM
      a.wait = 60 + Math.floor(this.rng() * 160)
      const x = home.x + Math.cos(t) * r
      const z = home.z + Math.sin(t) * r
      if (this.ground.clear(u.x, u.z, x, z, this.walk.form(u).radius)) { a.tx = x; a.tz = z }
      return NO_INPUT
    }
    const k = Math.min(0.38, 34 / this.walk.form(u).stats.speed) / l
    return { ...NO_INPUT, mx: dx * k, mz: dz * k }
  }

  /** 触れた灯火を拾う */
  private gather(): void {
    const p = this.progress
    for (const k of this.region.pickups) {
      if ((p.picked[k.id] ?? 0) > p.clock || Math.hypot(k.x - p.x, k.z - p.z) > this.form.radius + 12) continue
      p.picked[k.id] = p.clock + this.growth.back.pickup * TICKS
      addEmbers(p.roster.embers, { [k.species]: this.growth.pickup })
      this.notes.push({ type: 'pick', x: k.x, z: k.z, species: k.species })
    }
  }

  /** 去った野生が、見えない所で戻ってくる */
  private comeBack(): void {
    const p = this.progress
    let more = false
    for (const w of this.wilds) {
      if (w.here || (p.beaten[w.spot.id] ?? 0) > p.clock || Math.hypot(w.spot.x - p.x, w.spot.z - p.z) < UNSEEN) continue
      w.here = more = true
      lineUp(this.base, w.spot).forEach((s, i) => Object.assign(w.body[i], { x: s.x, z: s.z, tx: s.x, tz: s.z, wait: 0 }))
    }
    if (more) this.assemble()
  }

  /** その灯火が、いま採れるか */
  ripe(id: string): boolean { return !((this.progress.picked[id] ?? 0) > this.clock) }

  /** ボタンでできることを1つ決める。手の届く物が先で、野生は後 */
  private look(): void {
    const { x, z } = this.me
    const r = this.form.radius
    const p = this.progress
    const main = this.form.main
    let least = Infinity
    this.act = null
    const offer = (d: number, far: number, act: () => Act): void => { if (d < far && d < least) { least = d; this.act = act() } }
    const to = (o: Place): number => Math.hypot(o.x - x, o.z - z) - r
    for (const l of this.region.lanterns) offer(to(l) - this.region.post, HAND, () => ({ type: 'lantern', lantern: l, lit: p.lit.includes(l.id), ok: true }))
    for (const l of this.region.lamps) if (!p.lit.includes(l.id)) offer(to(l) - this.region.post * 0.7, HAND, () => ({ type: 'lamp', lamp: l, ok: true }))
    for (const g of this.region.gates) if (!p.gone.includes(g.id)) offer(to(g) - g.r, HAND, () => ({ type: 'break', gate: g, need: g.need, ok: main === g.need }))
    for (const c of this.region.crossings) for (const [a, b] of [[c.a, c.b], [c.b, c.a]]) offer(to(a), HAND, () => ({ type: 'cross', crossing: c, to: b, need: c.need, ok: main === c.need }))
    if (this.act) return
    for (const w of this.wilds) {
      if (!w.here) continue
      for (const [i, a] of w.body.entries()) {
        const d = to(a) - this.data.forms[w.forms[i]].radius
        if (d < CALL && this.ground.clear(x, z, a.x, a.z, 3)) offer(d, CALL, () => ({ type: 'fight', spot: w.spot, ok: true }))
      }
    }
  }

  private touch(act: Act): void {
    const p = this.progress
    if (!act.ok) { this.notes.push({ type: 'denied', need: act.need }); return }
    switch (act.type) {
      case 'fight': this.notes.push({ type: 'call', spot: act.spot }); return
      case 'lantern': {
        const { id, x, z } = act.lantern
        // 初めは灯すだけ。灯りと言葉を見てから、もう一度触れると開く
        if (act.lit) { this.notes.push({ type: 'open', lantern: act.lantern }); return }
        p.lit.push(id)
        this.notes.push({ type: 'light', id, x, z, first: true })
        break
      }
      case 'lamp': p.lit.push(act.lamp.id); this.notes.push({ type: 'light', id: act.lamp.id, x: act.lamp.x, z: act.lamp.z, first: false }); break
      case 'break':
        p.gone.push(act.gate.id)
        this.ground = new Ground(this.region, p.gone)
        this.notes.push({ type: 'gone', gate: act.gate })
        this.assemble()
        break
      case 'cross':
        this.way = { crossing: act.crossing, from: { x: this.me.x, z: this.me.z }, to: act.to, t: 0 }
        this.phase = 'cross'
        // 途中で保存しても、水の中から始まらないように、もう着いたことにしておく
        Object.assign(p, act.to)
        this.notes.push({ type: 'cross', crossing: act.crossing })
        break
    }
    this.act = null
  }

  private stepCross(): void {
    const w = this.way!
    const me = this.me
    const k = ++w.t / CROSS
    const s = k * k * (3 - 2 * k)
    me.px = me.x; me.pz = me.z; me.pfacing = me.facing
    me.x = lerp(w.from.x, w.to.x, s)
    me.z = lerp(w.from.z, w.to.z, s)
    me.facing = Math.atan2(w.to.z - w.from.z, w.to.x - w.from.x)
    me.vx = me.vz = 0
    if (w.t < CROSS) return
    this.phase = 'walk'
    this.way = null
  }

  /** 水を渡っている途中の割合。渡っていなければ -1 */
  get crossing(): { k: number; crossing: Crossing; from: Place; to: Place } | null {
    const w = this.way
    return w ? { k: w.t / CROSS, crossing: w.crossing, from: w.from, to: w.to } : null
  }

  /** 編成の中で、次の1体に乗り換える */
  change(by: number): boolean {
    const r = this.keeper.roster
    if (r.party.length < 2) { this.notes.push({ type: 'alone' }); return false }
    const n = r.party.length
    return this.ride(r.party[(r.party.indexOf(r.lead) + by + n) % n])
  }

  /** その1体に宿る。体が収まらなければ、近くの収まる所へずれる */
  ride(id: string): boolean {
    const { x, z } = this.progress
    const now = this.form.radius
    const next = this.keeper.form(this.keeper.get(id)).radius
    let spot: Place | null = this.ground.room(x, z) >= next ? { x, z } : null
    for (let d = 4; d <= SHIFT && !spot; d += 4) {
      for (let i = 0; i < 24 && !spot; i++) {
        const q = { x: x + Math.cos((i / 24) * TAU) * d, z: z + Math.sin((i / 24) * TAU) * d }
        if (this.ground.room(q.x, q.z) >= next && this.ground.clear(x, z, q.x, q.z, Math.min(now, next) - 1)) spot = q
      }
    }
    if (!spot) { this.notes.push({ type: 'narrow' }); return false }
    this.keeper.roster.lead = id
    Object.assign(this.progress, spot)
    this.assemble()
    this.notes.push({ type: 'swap' })
    return true
  }

  /** 石灯籠で編成や個体を変えた後に呼ぶ。大きな体に替わって収まらなければ、灯籠の前へ出る */
  rebuild(lanternId: string): void {
    this.assemble()
    if (this.ground.room(this.progress.x, this.progress.z) < this.form.radius && !this.ride(this.keeper.roster.lead)) this.travel(lanternId)
    this.look()
  }

  /** 灯した石灯籠の前へ移る */
  travel(id: string): void {
    const l = this.region.lanterns.find((o) => o.id === id)!
    const spot = this.ground.reach(l.x, l.z + this.region.post + 46, this.form.radius, 120).nearest(l.x, l.z + this.region.post + this.form.radius + 8)
    Object.assign(this.progress, spot ?? this.region.start)
    for (const w of this.wilds) if (!w.here && (this.progress.beaten[w.spot.id] ?? 0) <= this.clock) w.here = true
    this.assemble()
    this.look()
  }

  preview(spot: Spot): Preview {
    const foes = this.wilds.find((w) => w.spot === spot)!.forms
    const cost = foes.reduce((s, id) => s + this.data.forms[id].cost, 0)
    const embers: Record<string, number> = {}
    for (const id of foes) addEmbers(embers, bounty(this.growth, this.data.forms[id]))
    const k = this.keeper
    return { spot, foes, cost, mine: foes.length > 1 ? k.weight : k.base(k.lead).cost, over: foes.length > 1 && cost > this.growth.limit, embers }
  }

  /** その相手の、距離ごとの覚えられる技と、もう覚えたか */
  lessons(formId: string): { band: Band; move: string; known: boolean }[] {
    const f = this.data.forms[formId]
    return BANDS.flatMap((band) => [f.moves[band].normal, f.moves[band].big]
      .filter((m): m is string => m !== null && !this.data.moves[m].unique)
      .map((move) => ({ band, move, known: this.keeper.roster.known.includes(knownKey(band, move)) })))
  }

  /** 挑む。単体とは、いま宿っている1体だけで、群れとは編成で戦う */
  challenge(spotId: string): void {
    const w = this.wilds.find((o) => o.spot.id === spotId)!
    const r = this.keeper.roster
    const team = w.forms.length > 1 ? [r.lead, ...r.party.filter((id) => id !== r.lead)] : [r.lead]
    this.face(w.spot, team, w.forms, w.spot.level, w.spot, w.body)
  }

  /** 石灯籠のそばで、好きな型と練習する。何も得ないし、何も失わない */
  practice(lanternId: string, formId: string, level: string): void {
    const l = this.region.lanterns.find((o) => o.id === lanternId)!
    this.face(null, [this.keeper.roster.lead], [formId], level, l.yard, [l.yard])
  }

  /** お互いに間合いを取って、向き合う */
  private face(spot: Spot | null, team: string[], foes: string[], level: string, at: Place, from: Place[]): void {
    const { x, z } = this.progress
    const to = this.arrange(team[0], foes, at, [{ x, z }, ...from])
    this.meeting = { spot, t: 0, from: [{ x, z }, ...from.map((p) => ({ x: p.x, z: p.z }))], to, ids: [team[0], ...foes], team, foes, level, x: at.x, z: at.z, sx: x, sz: z }
    this.phase = 'meet'
    this.act = null
    // 戦う者だけの場に組み替える
    this.walk = new Battle(this.data, this.meeting.from.map((p, i) => ({ team: i ? 1 : 0, formId: this.meeting!.ids[i], x: p.x, z: p.z })), [], { x: at.x, z: at.z, land: this.ground.things, walk: { x0: 0, z0: 0, x1: this.region.width, z1: this.region.height } })
    this.walk.units.forEach((u, i) => { u.facing = u.pfacing = Math.atan2(to[i].z - u.z, to[i].x - u.x) })
    this.turnTo(1)
    this.scene++
    this.notes.push({ type: 'meet', spot })
  }

  /** 戦場の中心をはさんで、同じだけ離れて並ぶ場所。いちばん動かずに済む向きを選ぶ */
  private arrange(mine: string, foes: string[], at: Place, now: Place[]): Place[] {
    const { startGap, arenaRadius } = this.base.rules
    const r = this.data.forms[mine].radius
    const sizes = foes.map((id) => this.data.forms[id].radius)
    let best: Place[] = []
    let least = Infinity
    // 群れは、正面に扇の形で並ぶ
    const away = sizes.map((k) => startGap + r + k)
    const turn = [0]
    for (let k = 1; k < sizes.length; k++) turn.push(turn[k - 1] + (sizes[k - 1] + sizes[k] + 12) / Math.min(away[k - 1], away[k]))
    const mid = turn[turn.length - 1] / 2
    const half = (startGap + r + Math.max(...sizes)) / 2
    for (let i = 0; i < 32 * SLIDE.length; i++) {
      const a = (i / 32) * TAU
      const c = Math.cos(a)
      const s = Math.sin(a)
      const slide = SLIDE[Math.floor(i / 32)]
      const me = { x: at.x - c * (half + slide), z: at.z - s * (half + slide) }
      const spots = [me, ...sizes.map((k, n) => {
        const q = { x: me.x + Math.cos(a + turn[n] - mid) * away[n], z: me.z + Math.sin(a + turn[n] - mid) * away[n] }
        const d = Math.hypot(q.x - at.x, q.z - at.z)
        const f = Math.min(1, (arenaRadius - k) / d)
        return { x: at.x + (q.x - at.x) * f, z: at.z + (q.z - at.z) * f }
      })]
      let cost = Math.abs(slide) * 4
      spots.forEach((p, n) => {
        const size = n ? sizes[n - 1] : r
        cost += Math.hypot(p.x - now[n].x, p.z - now[n].z)
        if (cost < least && this.ground.room(p.x, p.z) < size + 3) cost += 2000
        // 間に岩があると、始まってすぐに見合いになる
        if (n && cost < least && !this.ground.clear(me.x, me.z, p.x, p.z, 8)) cost += 500
      })
      if (cost < least) { least = cost; best = spots }
    }
    return best
  }

  private turnTo(k: number): void {
    const [me, ...rest] = this.walk.units
    const near = rest[0]
    const turn = (u: Unit, o: Unit): void => {
      const off = ((Math.atan2(o.z - u.z, o.x - u.x) - u.facing + Math.PI * 3) % TAU) - Math.PI
      u.facing += off * k
    }
    turn(me, near)
    for (const u of rest) turn(u, me)
  }

  private stepMeet(): void {
    const m = this.meeting!
    const k = Math.min(1, ++m.t / (MEET - 10))
    const s = 1 - (1 - k) ** 3
    for (const [i, u] of this.walk.units.entries()) {
      u.px = u.x; u.pz = u.z; u.pfacing = u.facing
      u.x = lerp(m.from[i].x, m.to[i].x, s)
      u.z = lerp(m.from[i].z, m.to[i].z, s)
    }
    this.turnTo(0.25)
    if (m.t < MEET) return
    const land = this.ground.near(m.x, m.z, this.base.rules.arenaRadius + 30)
    const { units } = this.walk
    this.fight = new Battle(this.data, units.map((u) => ({ team: u.team, formId: u.formId, x: u.x, z: u.z })), [m.team.slice(1)], { x: m.x, z: m.z, land })
    const seed = (this.clock * 31 + m.level.length) % 1_000_003
    this.crew = new Crew(1, (u) => new Ai(this.base.ai[m.level], seed * 2 + 1 + u.slot * 1_000_003))
    this.phase = 'fight'
    this.scene++
    this.notes.push({ type: 'fight' })
  }

  /** 間合いを取り合う進み具合。0から1 */
  get meeting01(): number { return this.meeting ? Math.min(1, this.meeting.t / MEET) : 0 }
  /** 戦場の中心。戦っていなければ null */
  get arena(): Place | null { return this.meeting }
  /** いま挑んでいる野生の居場所。練習なら null */
  get spotNow(): Spot | null { return this.meeting?.spot ?? null }

  private stepFight(input: Input): void {
    const b = this.fight!
    const inputs: Input[] = b.units.map(() => NO_INPUT)
    this.crew!.think(b, inputs)
    inputs[b.lead(0).id] = input
    b.step(inputs)
  }

  /** 決着の後に呼ぶ。手に入った物を受け取り、歩く場へ戻る */
  settle(): Spoils {
    const b = this.fight!
    const m = this.meeting!
    const won = b.winner === 0
    const out: Spoils = { won, spot: m.spot, embers: {}, learned: null, band: null }
    const p = this.progress
    if (m.spot) {
      for (const u of b.units) if (u.team === 0) this.keeper.get(u.formId).fights++
      if (won) {
        for (const id of m.foes) addEmbers(out.embers, bounty(this.growth, this.data.forms[id]))
        addEmbers(p.roster.embers, out.embers)
        const { foe, band } = this.finish(b)
        out.band = band
        const move = lesson(this.data, p.roster, this.data.forms[foe], band)
        if (move) { this.keeper.learn(band, move); out.learned = { band, move } }
        p.beaten[m.spot.id] = p.clock + this.growth.back.wild * TICKS
        p.won[m.spot.id] = (p.won[m.spot.id] ?? 0) + 1
        this.wilds.find((w) => w.spot === m.spot)!.here = false
      }
    }
    // 勝てば、いま立っている所から。水や岩を越えてしまっていたら、歩いて行ける所まで戻す
    const end = won && m.spot ? b.lead(0) : { x: m.sx, z: m.sz }
    const reach = this.ground.reach(m.sx, m.sz, this.form.radius, AROUND)
    const spot = reach.has(end.x, end.z) && this.ground.room(end.x, end.z) >= this.form.radius ? end : reach.nearest(end.x, end.z) ?? { x: m.sx, z: m.sz }
    p.x = spot.x
    p.z = spot.z
    this.leave()
    return out
  }

  /** 途中でやめて、挑む前の場所へ戻る */
  quit(): void {
    const m = this.meeting!
    this.progress.x = m.sx
    this.progress.z = m.sz
    this.leave()
  }

  private leave(): void {
    for (const w of this.wilds) lineUp(this.base, w.spot).forEach((s, i) => Object.assign(w.body[i], { x: s.x, z: s.z, tx: s.x, tz: s.z, wait: 30 }))
    this.fight = this.meeting = this.crew = null
    this.phase = 'walk'
    this.assemble()
    this.look()
  }

  /** 最後に倒した1体と、そのとき自分の画面に出ていた距離 */
  private finish(b: Battle): { foe: string; band: Band } {
    for (let i = b.hits.length - 1; i >= 0; i--) {
      const h = b.hits[i]
      const to = b.units[h.to]
      if (to.team === 0) continue
      const from = b.units[h.from]
      return { foe: to.formId, band: (from.team === 0 ? from : b.lead(0)).band }
    }
    return { foe: b.lead(1).formId, band: b.lead(0).band }
  }
}

/** 居場所のまわりに、触れないように並んだ所 */
export function lineUp(data: GameData, spot: Spot): Place[] {
  const sizes = spot.team.map((m) => data.forms[m.form].radius)
  if (sizes.length === 1) return [{ x: spot.x, z: spot.z }]
  // 大きい体を真ん中に、残りをまわりへ
  const big = sizes.indexOf(Math.max(...sizes))
  let n = 0
  return sizes.map((r, i) => {
    if (i === big) return { x: spot.x, z: spot.z }
    const a = (n++ / (sizes.length - 1)) * TAU + 0.6
    const d = sizes[big] + r + 20
    return { x: spot.x + Math.cos(a) * d, z: spot.z + Math.sin(a) * d * 0.8 }
  })
}

export function fresh(data: GameData, region: Region): Progress {
  const { x, z, form } = region.start
  return { v: 1, clock: 0, x, z, roster: freshRoster(data, form), lit: [], gone: [], picked: {}, beaten: {}, won: {} }
}

/** 保存してあった進み具合を、いまのデータに合う形に直す。使えなければ null */
export function mend(data: GameData, growth: Growth, region: Region, raw: unknown): Progress | null {
  const p = raw as Progress | null
  if (!p || typeof p !== 'object' || p.v !== 1) return null
  const roster = mendRoster(data, growth, p.roster)
  if (!roster) return null
  const ids = (list: unknown, of: { id: string }[]): string[] => (Array.isArray(list) ? [...new Set(list)].filter((id) => of.some((o) => o.id === id)) : [])
  const clock = Number.isFinite(p.clock) && p.clock > 0 ? Math.floor(p.clock) : 0
  const times = (t: unknown, of: { id: string }[], most: number): Record<string, number> => Object.fromEntries(of.map((o) => [o.id, Math.min(clock + most, Number((t as Record<string, number> | undefined)?.[o.id]) || 0)]).filter(([, n]) => (n as number) > 0))
  return {
    v: 1, clock, roster,
    x: Number.isFinite(p.x) ? clamp(p.x, 0, region.width) : region.start.x,
    z: Number.isFinite(p.z) ? clamp(p.z, 0, region.height) : region.start.z,
    lit: ids(p.lit, [...region.lanterns, ...region.lamps]),
    gone: ids(p.gone, region.gates),
    picked: times(p.picked, region.pickups, growth.back.pickup * TICKS),
    beaten: times(p.beaten, region.spots, growth.back.wild * TICKS),
    won: times(p.won, region.spots, Infinity),
  }
}
