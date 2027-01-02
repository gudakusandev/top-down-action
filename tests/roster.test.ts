import { describe, expect, it } from 'vitest'
import { chainOf, checkData, gapRange, loadData, might } from '../src/sim/data.ts'
import { Keeper, STATS, derive, fairShift, freshRoster, knownKey, lesson, loadGrowth, mendRoster, noShift, price, spareBand, wrongSwaps } from '../src/sim/roster.ts'
import { BANDS } from '../src/sim/types.ts'

const d = loadData()
const g = loadGrowth()
const rich = (form = 'shigeri'): Keeper => {
  const r = freshRoster(d, form)
  for (const k of Object.keys(r.embers)) r.embers[k] = 99
  return new Keeper(d, g, r)
}
/** 固有でない技と、それを覚えられる距離 */
const learnable = Object.values(d.forms).flatMap((f) => BANDS.flatMap((band) => (['normal', 'big'] as const).flatMap((kind) => {
  const move = f.moves[band][kind]
  return move && !d.moves[move].unique ? [{ band, kind, move }] : []
})))

describe('灯火', () => {
  it('生み出すと減り、戻すと、使った分がすべて戻る', () => {
    for (const id of Object.keys(d.forms)) {
      const k = rich()
      const before = { ...k.roster.embers }
      const y = k.make(id)!
      const cost = price(g, d.forms[id])
      for (const s of Object.keys(before)) expect(k.roster.embers[s]).toBe(before[s] - (cost[s] ?? 0))
      expect(k.melt(y.id)).toBeNull()
      expect(k.roster.embers).toEqual(before)
    }
  })
  it('要る数は、体の大きさで決まる。メインの種がサブの2倍', () => {
    expect(price(g, d.forms.hanekake)).toEqual({ bug: 3 })
    expect(price(g, d.forms.yoibana)).toEqual({ grass: 4, moon: 2 })
    expect(price(g, d.forms.iwakura)).toEqual({ stone: 9 })
  })
  it('足りなければ生み出せず、何も減らない', () => {
    const k = rich()
    k.roster.embers.moon = 1
    const before = structuredClone(k.roster)
    expect(k.make('yoibana')).toBeNull()
    expect(k.short('yoibana')).toContain('月')
    expect(k.roster).toEqual(before)
  })
  it('最後の1体は、戻すことも、編成から外すこともできない', () => {
    const k = rich()
    expect(k.melt('y1')).not.toBeNull()
    expect(k.leave('y1')).not.toBeNull()
    expect(k.roster.party).toEqual(['y1'])
  })
})

describe('編成', () => {
  it('合計コストが上限をこえる1体と、7体目は入らない', () => {
    const k = rich('hanekake')
    for (let i = 0; i < 3; i++) k.make('hanekake')
    expect(k.weight).toBe(60)
    const y = k.make('hanekake')!
    expect(k.roster.party).not.toContain(y.id)
    expect(k.join(y.id)).toContain('60')
  })
  it('宿っている1体が抜けたら、先頭の1体に宿る', () => {
    const k = rich('itomaki')
    const y = k.make('itomaki')!
    k.roster.lead = y.id
    k.melt(y.id)
    expect(k.roster.lead).toBe('y1')
  })
})

describe('覚えた技', () => {
  it('通常技、大技の順に1つずつ。固有の大技は覚えない', () => {
    const k = rich()
    const seen: string[] = []
    for (const band of BANDS) for (let i = 0; i < 4; i++) {
      const m = lesson(d, k.roster, d.forms.shigeri, band)
      if (m) { k.learn(band, m); seen.push(m) }
    }
    expect(seen.length).toBeGreaterThan(2)
    for (const m of seen) expect(d.moves[m].unique).toBeFalsy()
    for (const band of BANDS) expect(seen.includes(d.forms.shigeri.moves[band].normal)).toBe(true)
  })
  it('覚えたときと同じ距離の枠にだけ付く', () => {
    const k = rich()
    k.learn('mid', 'whip')
    expect(k.choices(k.get('y1'), 'near', 'normal')).toEqual([])
    const y = k.make('mochizuki')!
    expect(k.equip(y.id, 'mid', 'normal', 'whip')).toBeNull()
    expect(k.equip(y.id, 'near', 'normal', 'whip')).not.toBeNull()
    expect(k.form(y).moves.mid.normal).toBe('whip')
  })
  it('得意な距離の大技は替えられず、苦手な距離に大技は付かず、3枠目は付かない', () => {
    for (const [id, f] of Object.entries(d.forms)) {
      const big = learnable.find((l) => l.kind === 'big' && l.move !== f.moves[l.band].big)!
      for (const band of BANDS) {
        const no = wrongSwaps(d, g, d.forms[id], [{ band, kind: 'big', move: big.move }])
        if (band !== spareBand(f)) expect(no).not.toBeNull()
      }
    }
    const swaps = BANDS.map((band) => ({ band, kind: 'normal' as const, move: learnable.find((l) => l.band === band && l.kind === 'normal' && l.move !== d.forms.mochizuki.moves[band].normal)!.move }))
    expect(wrongSwaps(d, g, d.forms.mochizuki, swaps)).toContain('2枠')
    expect(wrongSwaps(d, g, d.forms.mochizuki, swaps.slice(0, 2))).toBeNull()
  })
  it('どの付け替えでも、どの距離の通常技もその距離の中で届き、データの決まりに合う', () => {
    const forms = { ...d.forms }
    for (const [id, f] of Object.entries(d.forms)) for (const l of [...learnable, { band: 'far' as const, kind: 'normal' as const, move: 'skip' }, { band: 'near' as const, kind: 'normal' as const, move: 'shade' }]) {
      if (wrongSwaps(d, g, f, [l])) continue
      const x = derive(d, f, [l])
      forms[`${id}/${l.band}/${l.move}`] = x
      if (l.kind === 'normal') expect(gapRange(d.moves[l.move], x.radius).max).toBeGreaterThanOrEqual(x.bands[l.band])
    }
    expect(Object.keys(forms).length).toBeGreaterThan(100)
    expect(checkData({ ...d, forms })).toEqual([])
  })
  it('付け替えた技には、型の威力の高さが乗らない。もともとの技と、配分で足した分には乗る', () => {
    for (const f of Object.values(d.forms)) for (const l of learnable) {
      if (wrongSwaps(d, g, f, [l])) continue
      const x = derive(d, f, [l], { ...noShift(), power: 20, speed: -20 })
      for (const id of chainOf(d, l.move)) expect(might(x, id)).toBeCloseTo(Math.min(1, f.stats.power) * 1.2)
      const own = BANDS.flatMap((b) => Object.values(f.moves[b])).filter((m) => m && m !== f.moves[l.band][l.kind]) as string[]
      for (const id of own) expect(might(x, id)).toBeCloseTo(f.stats.power * 1.2)
    }
  })
  it('付けた技を外すと、元の型に戻る', () => {
    const k = rich('mochizuki')
    k.learn('near', 'scratch')
    k.equip('y1', 'near', 'normal', 'scratch')
    expect(k.form(k.lead)).not.toEqual(d.forms.mochizuki)
    k.equip('y1', 'near', 'normal', null)
    expect(k.form(k.lead)).toEqual(d.forms.mochizuki)
  })
})

describe('配分', () => {
  it('片方を上げた分だけ、もう片方が下がる。全体の2割まで', () => {
    const k = rich()
    for (let i = 0; i < 4; i++) expect(k.shift('y1', 'hp', 'power')).toBeNull()
    expect(k.shift('y1', 'hp', 'power')).not.toBeNull()
    expect(k.shift('y1', 'regen', 'speed')).not.toBeNull()
    const f = k.form(k.lead)
    expect(f.stats.hp).toBeCloseTo(d.forms.shigeri.stats.hp * 0.8)
    expect(f.stats.power).toBeCloseTo(d.forms.shigeri.stats.power * 1.2)
    expect(STATS.reduce((s, n) => s + k.lead.shift[n], 0)).toBe(0)
  })
  it('決まりに合わない配分は通さない', () => {
    expect(fairShift(g, { ...noShift(), hp: 20 })).toBe(false)
    expect(fairShift(g, { ...noShift(), hp: 25, speed: -25 })).toBe(false)
    expect(fairShift(g, { ...noShift(), hp: 3, speed: -3 })).toBe(false)
    expect(fairShift(g, { ...noShift(), hp: 10, power: 10, speed: -20 })).toBe(true)
  })
})

describe('保存した持ち物', () => {
  it('書いて読むと、同じ物が戻る', () => {
    const k = rich('mochizuki')
    k.learn('near', 'scratch')
    k.equip('y1', 'near', 'normal', 'scratch')
    k.shift('y1', 'hp', 'speed')
    k.rename('y1', 'つき')
    k.make('hanekake')
    expect(mendRoster(d, g, JSON.parse(JSON.stringify(k.roster)))).toEqual(k.roster)
  })
  it('壊れた物や、決まりに合わない物は、直すか捨てる', () => {
    for (const bad of [null, 3, {}, { yomori: [], party: [], known: [] }]) expect(mendRoster(d, g, bad)).toBeNull()
    const r = freshRoster(d, 'shigeri')
    Object.assign(r, { embers: { moon: -4, bug: 'x', grass: 2.5 }, known: ['near:scratch', 'near:nothing', 'here:scratch', 'near:scratch'], lead: 'zz' })
    r.yomori.push({ id: 'y9', form: 'iwakura', name: '<b>いし</b>', swaps: [{ band: 'far', kind: 'big', move: 'arrow' }], shift: { ...noShift(), hp: 90 }, fights: 2 }, { id: 'y3', form: 'gone', name: '', swaps: [], shift: noShift(), fights: 0 })
    r.party = ['y1', 'y9', 'y3']
    const out = mendRoster(d, g, r)!
    expect(out.embers).toEqual({ stone: 0, grass: 2, bug: 0, moon: 0 })
    expect(out.known).toEqual([knownKey('near', 'scratch')])
    expect(out.yomori.map((y) => y.id)).toEqual(['y1', 'y9'])
    expect(out.yomori[1]).toMatchObject({ swaps: [], shift: noShift() })
    expect(out.yomori[1].name).not.toMatch(/[<>]/)
    expect(out.party).toEqual(['y1'])
    expect([out.lead, out.next]).toEqual(['y1', 10])
  })
})
