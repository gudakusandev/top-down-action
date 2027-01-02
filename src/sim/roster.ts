import growthJson from '../../data/growth.json' with { type: 'json' }
import type { Band, Form, GameData, Kind } from './types.ts'
import { BANDS } from './types.ts'
import { chainOf, fairHold, gapRange } from './data.ts'

/** 配分を動かせる能力値。向きを変える速さは、体の大きさの決まりなので動かさない */
export type Stat = 'hp' | 'speed' | 'power' | 'regen'
export const STATS: readonly Stat[] = ['hp', 'speed', 'power', 'regen']

/** 集めて育てる決まりの値(data/growth.json) */
export interface Growth {
  /** 生み出すのに要る灯火。体の大きさごとに、[メインの種, サブの種] */
  cost: Record<string, [number, number]>
  /** 野生を1体倒すと得る灯火。[メインの種, サブの種] */
  spoils: [number, number]
  /** 地形から1か所で採れる灯火 */
  pickup: number
  /** 覚えた技に付け替えられる枠の数 */
  swaps: number
  /** 能力値の配分。1回に動かす量と、合わせて動かせる量(どちらも、元の値に対する%) */
  shift: { step: number; max: number }
  /** 編成の合計コストの上限 */
  limit: number
  /** 手元に置ける個体の数 */
  keep: number
  nameLength: number
  /** 一緒に戦った回数が、これに達するたびに、見た目が古びる。強さは変わらない */
  worn: number[]
  /** 戻ってくるまでの秒数 */
  back: { wild: number; pickup: number }
}

/** 覚えた技への付け替え。どの距離の、どちらのボタンか */
export interface Swap { band: Band; kind: Kind; move: string }

/** 生み出した1体 */
export interface Yomori {
  id: string
  form: string
  /** 付けた名前。無ければ型の名前で呼ぶ */
  name: string
  swaps: Swap[]
  /** 能力値の配分。元の値に対する%で、合計は0 */
  shift: Record<Stat, number>
  /** 一緒に戦った回数 */
  fights: number
}

/** 集めた物と育てた物。保存するのは、これだけ */
export interface Roster {
  /** 種ごとの灯火 */
  embers: Record<string, number>
  /** 覚えた技。「距離:技」 */
  known: string[]
  yomori: Yomori[]
  /** 編成。出す順 */
  party: string[]
  /** いま宿っている1体。編成の中から */
  lead: string
  /** 次に付ける番号 */
  next: number
}

export const loadGrowth = (): Growth => structuredClone(growthJson) as unknown as Growth
export const noShift = (): Record<Stat, number> => ({ hp: 0, speed: 0, power: 0, regen: 0 })
/** 大技を付け替えられるただ1つの距離。得意な距離は固有の大技で、苦手な距離には大技がない */
export const spareBand = (f: Form): Band => BANDS.find((b) => b !== f.best && b !== f.worst)!
export const knownKey = (band: Band, move: string): string => `${band}:${move}`

/** 付け替えと配分を当てた、その1体だけの型。野生の変わり者にも、同じ決まりを使う */
export function derive(data: GameData, base: Form, swaps: Swap[], shift: Record<Stat, number> = noShift()): Form {
  const f = structuredClone(base)
  for (const s of swaps) f.moves[s.band][s.kind] = s.move
  // 付けた通常技が短ければ、その距離の境目を、技の届く所まで縮める。届かない距離に居続けないように
  for (const s of swaps) if (s.kind === 'normal') f.bands[s.band] = Math.min(base.bands[s.band], Math.floor(gapRange(data.moves[s.move], f.radius).max - data.rules.bandMargin))
  // 型の威力の高さは、もともとの技に合わせた値。付け替えた技には、その分を乗せない。配分で足した分は乗る
  for (const s of swaps) for (const id of chainOf(data, s.move)) (f.lent ??= {})[id] = Math.min(1, 1 / base.stats.power)
  for (const k of STATS) f.stats[k] = base.stats[k] * (1 + shift[k] / 100)
  return f
}

/** 帯の幅がこれより狭くなる付け替えはできない */
const NARROW = 12

/** 付け替えの決まりに合わない所。合っていれば null */
export function wrongSwaps(data: GameData, growth: Growth, base: Form, swaps: Swap[]): string | null {
  if (swaps.length > growth.swaps) return `付け替えは${growth.swaps}枠まで`
  if (new Set(swaps.map((s) => s.band + s.kind)).size < swaps.length) return '同じ枠に2つは付けられない'
  for (const s of swaps) {
    const m = data.moves[s.move]
    if (!m || m.kind !== s.kind) return 'この枠には付けられない'
    if (m.unique) return '固有の大技は付けられない'
    if (s.kind === 'big' && s.band !== spareBand(base)) return s.band === base.worst ? '苦手な距離に大技は付けられない' : '固有の大技は付け替えられない'
    if (base.moves[s.band][s.kind] === s.move) return 'もともと持っている技'
  }
  const f = derive(data, base, swaps)
  const { bands } = f
  if (bands.near < NARROW || bands.mid - bands.near < NARROW || bands.far - bands.mid < NARROW) return 'この体では届かない'
  // 縛る大技の後に、出の速い大技が続くと、避けようがない
  for (const b of BANDS) { const m = data.moves[f.moves[b].big ?? '']; if (m?.hold && m.hold > fairHold(data, f, m)) return `${m.name}の後に出すと、避けようがない` }
  return null
}

/** 能力値の配分が決まりに合うか */
export function fairShift(growth: Growth, shift: Record<Stat, number>): boolean {
  const v = STATS.map((k) => shift[k])
  return v.every((n) => Number.isInteger(n) && n % growth.shift.step === 0)
    && v.reduce((a, b) => a + b, 0) === 0 && v.reduce((a, n) => a + Math.max(0, n), 0) <= growth.shift.max
}

/** 種ごとの灯火の足し算 */
export function addEmbers(to: Record<string, number>, more: Record<string, number>, sign = 1): void {
  for (const [k, n] of Object.entries(more)) to[k] = (to[k] ?? 0) + n * sign
}

const pair = (f: Form, [main, sub]: [number, number]): Record<string, number> => {
  const out: Record<string, number> = { [f.main]: main }
  out[f.sub] = (out[f.sub] ?? 0) + sub
  return out
}
/** その型を生み出すのに要る灯火 */
export const price = (growth: Growth, f: Form): Record<string, number> => pair(f, growth.cost[f.size])
/** その型の野生を倒すと得る灯火 */
export const bounty = (growth: Growth, f: Form): Record<string, number> => pair(f, growth.spoils)

/** その相手の、その距離の技のうち、次に覚えられる1つ。通常技が先で、大技は後。固有の大技は覚えられない */
export function lesson(data: GameData, r: Roster, foe: Form, band: Band): string | null {
  const { normal, big } = foe.moves[band]
  for (const id of [normal, big]) if (id && !data.moves[id].unique && !r.known.includes(knownKey(band, id))) return id
  return null
}

/** 名前に使えない文字を除き、長さを揃える */
const cleanName = (growth: Growth, name: string): string => [...name.replace(/[\s<>&"'`]/g, '')].slice(0, growth.nameLength).join('')

/** 集めた物の出し入れ。できないときは理由を返し、何も変えない */
export class Keeper {
  readonly data: GameData
  readonly growth: Growth
  readonly roster: Roster

  constructor(data: GameData, growth: Growth, roster: Roster) {
    this.data = data
    this.growth = growth
    this.roster = roster
  }

  get(id: string): Yomori { return this.roster.yomori.find((y) => y.id === id)! }
  base(y: Yomori): Form { return this.data.forms[y.form] }
  form(y: Yomori): Form { return derive(this.data, this.base(y), y.swaps, y.shift) }
  title(y: Yomori): string { return y.name || this.base(y).name }
  get lead(): Yomori { return this.get(this.roster.lead) }
  get party(): Yomori[] { return this.roster.party.map((id) => this.get(id)) }
  get weight(): number { return this.party.reduce((s, y) => s + this.base(y).cost, 0) }
  /** 見た目の古び具合。0から */
  worn(y: Yomori): number { return this.growth.worn.filter((n) => y.fights >= n).length }
  /** data.forms の番号から。野生なら 0 */
  wornOf(id: string): number { const y = this.roster.yomori.find((o) => o.id === id); return y ? this.worn(y) : 0 }

  /** その型を、いま生み出せない理由 */
  short(formId: string): string | null {
    const r = this.roster
    if (r.yomori.length >= this.growth.keep) return 'これ以上は連れて歩けない'
    for (const [k, n] of Object.entries(price(this.growth, this.data.forms[formId]))) if ((r.embers[k] ?? 0) < n) return `${this.data.species[k].name}の灯火が足りない`
    return null
  }

  /** 生み出す。編成に空きがあれば、そのまま加わる */
  make(formId: string): Yomori | null {
    if (this.short(formId)) return null
    const r = this.roster
    addEmbers(r.embers, price(this.growth, this.data.forms[formId]), -1)
    const y: Yomori = { id: `y${r.next++}`, form: formId, name: '', swaps: [], shift: noShift(), fights: 0 }
    r.yomori.push(y)
    if (!this.cannotJoin(y.id)) r.party.push(y.id)
    return y
  }

  /** 灯火に戻す。使った分は、すべて戻る */
  melt(id: string): string | null {
    const r = this.roster
    if (r.yomori.length < 2) return '最後の1体は戻せない'
    if (r.party.length === 1 && r.party[0] === id) return '編成の最後の1体は戻せない'
    addEmbers(r.embers, price(this.growth, this.base(this.get(id))))
    r.yomori = r.yomori.filter((y) => y.id !== id)
    r.party = r.party.filter((p) => p !== id)
    if (r.lead === id) r.lead = r.party[0]
    return null
  }

  cannotJoin(id: string): string | null {
    const r = this.roster
    if (r.party.includes(id)) return 'もう編成に居る'
    if (r.party.length >= this.data.rules.team.max) return `編成は${this.data.rules.team.max}体まで`
    if (this.weight + this.base(this.get(id)).cost > this.growth.limit) return `合計コストが${this.growth.limit}をこえる`
    return null
  }

  join(id: string): string | null {
    const no = this.cannotJoin(id)
    if (!no) this.roster.party.push(id)
    return no
  }

  leave(id: string): string | null {
    const r = this.roster
    if (r.party.length < 2) return '1体は連れていく'
    r.party = r.party.filter((p) => p !== id)
    if (r.lead === id) r.lead = r.party[0]
    return null
  }

  /** 出す順を1つ前へ */
  raise(id: string): void {
    const p = this.roster.party
    const i = p.indexOf(id)
    if (i > 0) [p[i - 1], p[i]] = [p[i], p[i - 1]]
  }

  /** その枠に付けられる技 */
  choices(y: Yomori, band: Band, kind: Kind): string[] {
    const own = this.base(y).moves[band][kind]
    return this.roster.known.map((k) => k.split(':')).filter(([b, m]) => b === band && this.data.moves[m]?.kind === kind && m !== own).map(([, m]) => m)
  }

  /** 覚えた技を付ける。move が null なら、元の技へ戻す */
  equip(id: string, band: Band, kind: Kind, move: string | null): string | null {
    const y = this.get(id)
    const swaps = y.swaps.filter((s) => s.band !== band || s.kind !== kind)
    if (move !== null) {
      if (!this.roster.known.includes(knownKey(band, move))) return 'まだ覚えていない'
      swaps.push({ band, kind, move })
    }
    const no = wrongSwaps(this.data, this.growth, this.base(y), swaps)
    if (!no) y.swaps = swaps
    return no
  }

  /** 能力値を、from から to へ1段動かす */
  shift(id: string, from: Stat, to: Stat): string | null {
    const y = this.get(id)
    const { step, max } = this.growth.shift
    const next = { ...y.shift, [from]: y.shift[from] - step }
    next[to] += step
    if (!fairShift(this.growth, next)) return `動かせるのは全体の${max}%まで`
    y.shift = next
    return null
  }

  unshift(id: string): void { this.get(id).shift = noShift() }

  rename(id: string, name: string): void { this.get(id).name = cleanName(this.growth, name) }

  learn(band: Band, move: string): boolean {
    const key = knownKey(band, move)
    if (this.roster.known.includes(key)) return false
    this.roster.known.push(key)
    return true
  }
}

/** 始めの持ち物 */
export function freshRoster(data: GameData, form: string): Roster {
  return {
    embers: Object.fromEntries(Object.keys(data.species).map((k) => [k, 0])),
    known: [], yomori: [{ id: 'y1', form, name: '', swaps: [], shift: noShift(), fights: 0 }], party: ['y1'], lead: 'y1', next: 2,
  }
}

/** 保存してあった持ち物を、決まりに合う形に直す。使えなければ null */
export function mendRoster(data: GameData, growth: Growth, raw: unknown): Roster | null {
  const r = raw as Roster | null
  if (!r || typeof r !== 'object' || !Array.isArray(r.yomori) || !Array.isArray(r.party) || !Array.isArray(r.known)) return null
  const out = freshRoster(data, Object.keys(data.forms)[0])
  for (const k of Object.keys(out.embers)) { const n = Number(r.embers?.[k]); out.embers[k] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 }
  out.known = [...new Set(r.known.filter((k) => {
    const [b, m] = String(k).split(':')
    return (BANDS as readonly string[]).includes(b) && data.moves[m] && !data.moves[m].unique
  }))]
  const list: Yomori[] = []
  for (const y of r.yomori) {
    if (!y || typeof y.id !== 'string' || !data.forms[y.form] || list.some((o) => o.id === y.id)) continue
    const swaps = Array.isArray(y.swaps) && !wrongSwaps(data, growth, data.forms[y.form], y.swaps) ? y.swaps.map((s) => ({ band: s.band, kind: s.kind, move: s.move })) : []
    const shift = { ...noShift(), ...y.shift }
    list.push({ id: y.id, form: y.form, name: typeof y.name === 'string' ? cleanName(growth, y.name) : '', swaps, shift: fairShift(growth, shift) ? shift : noShift(), fights: Number(y.fights) || 0 })
  }
  if (!list.length) return null
  out.yomori = list
  out.party = [...new Set(r.party)].filter((id) => list.some((y) => y.id === id)).slice(0, data.rules.team.max)
  const cost = (id: string): number => data.forms[list.find((y) => y.id === id)!.form].cost
  while (out.party.reduce((s, id) => s + cost(id), 0) > growth.limit) out.party.pop()
  if (!out.party.length) out.party = [list.reduce((a, b) => (data.forms[b.form].cost < data.forms[a.form].cost ? b : a)).id]
  out.lead = out.party.includes(r.lead) ? r.lead : out.party[0]
  out.next = Math.max(Number(r.next) || 2, ...list.map((y) => (Number(y.id.slice(1)) || 0) + 1))
  return out
}
