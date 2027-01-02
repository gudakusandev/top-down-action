import { describe, expect, it } from 'vitest'
import { Ai } from '../src/sim/ai.ts'
import { loadData } from '../src/sim/data.ts'
import { CROSS, Field, MEET, type Note, fresh, mend } from '../src/sim/field.ts'
import { type Region, loadRegion } from '../src/sim/region.ts'
import { loadGrowth } from '../src/sim/roster.ts'
import { type Input, NO_INPUT } from '../src/sim/types.ts'
import { press } from './bench.ts'

const d = loadData()
const g = loadGrowth()
const region = loadRegion()
const field = (form = region.start.form, at: { x: number; z: number } = region.start, lands: Region = region): Field => {
  const p = fresh(d, { ...lands, start: { ...lands.start, ...at, form } })
  return new Field(d, g, lands, p)
}
const run = (f: Field, n: number, input: Partial<Input> = {}): Note[] => { const out: Note[] = []; for (let i = 0; i < n; i++) { f.step(press(input)); out.push(...f.notes) } return out }
const until = (f: Field, done: () => boolean, max = 6000, input: () => Input = () => NO_INPUT): void => { for (let t = 0; t < max && !done(); t++) f.step(input()); expect(done()).toBe(true) }
/** 挑んで、戦いの始まりまで進める */
const meet = (f: Field, id: string): void => { f.challenge(id); until(f, () => f.phase === 'fight', MEET + 2) }
/** 相手の体力を1にして、自分は手強いAIで戦う */
function win(f: Field, level = 'strong'): void {
  const ai = new Ai(d.ai[level], 3)
  until(f, () => f.fight!.over, 5000, () => {
    const b = f.fight!
    for (const u of b.units) { if (u.team === 1 && u.hp > 0) u.hp = Math.min(u.hp, 1); if (u.team === 0) u.hp = Math.max(u.hp, 50) }
    return ai.think(b, b.lead(0))
  })
  expect(f.fight!.winner).toBe(0)
}
const lose = (f: Field): void => { for (const t of f.fight!.reserves) t.length = 0; until(f, () => f.fight!.over, 300, () => { const u = f.fight!.lead(0); u.hp = 0; u.action = { type: 'down', t: 0 }; return NO_INPUT }) }
const spot = (id: string): (typeof region.spots)[number] => region.spots.find((s) => s.id === id)!

describe('歩く', () => {
  it('同じ操作なら、いつも同じ結果になる', () => {
    const go = (): unknown => { const f = field(); for (let t = 0; t < 900; t++) f.step(press({ mx: Math.cos(t / 90), mz: Math.sin(t / 70), dodge: t % 90 === 0, normal: t % 200 === 0 })); return [f.progress, f.battle.units.map((u) => [u.x, u.z, u.facing])] }
    expect(go()).toEqual(go())
  })
  it('野生は居場所のまわりを歩き、近づくと、止まってこちらを見る。追いかけてはこない', () => {
    const f = field('hanekake', { x: 640, z: 800 })
    const at = (): { x: number; z: number; facing: number } => f.walk.units[1]
    const wing = (): boolean => Math.hypot(at().x - 640, at().z - 560) < 60
    let moved = 0
    for (let i = 0; i < 1800; i++) { const x = at().x; f.step(NO_INPUT); moved += Math.abs(at().x - x); expect(wing()).toBe(true) }
    expect(moved).toBeGreaterThan(30)
    until(f, () => f.me.z < 660, 400, () => press({ mz: -1 }))
    run(f, 120)
    const stay = { ...at() }
    run(f, 120)
    expect(Math.hypot(at().x - stay.x, at().z - stay.z)).toBeLessThan(1)
    const off = Math.atan2(f.me.z - at().z, f.me.x - at().x) - at().facing
    expect(Math.cos(off)).toBeGreaterThan(0.99)
  })
  it('灯火に触れると1つ増え、しばらくして、離れている間に戻る', () => {
    const f = field('shigeri', { x: 380, z: 742 })
    const notes = run(f, 40, { mx: 1 })
    expect(notes.filter((n) => n.type === 'pick')).toHaveLength(1)
    expect(f.progress.roster.embers.grass).toBe(1)
    expect(f.ripe('grass2')).toBe(false)
    f.progress.clock += g.back.pickup * 60
    expect(f.ripe('grass2')).toBe(true)
  })
})

describe('物に触れる', () => {
  it('石灯籠は、初めて触れたときに灯り、もう一度触れると開く', () => {
    const l = region.lanterns[0]
    const f = field('shigeri', { x: l.x, z: l.z + 40 })
    run(f, 1)
    expect(f.act).toMatchObject({ type: 'lantern', lit: false, ok: true })
    expect(run(f, 1, { normal: true }).map((n) => n.type)).toEqual(['light'])
    expect(f.progress.lit).toEqual([l.id])
    expect(f.act).toBeNull()
    run(f, 1)
    expect(f.act).toMatchObject({ type: 'lantern', lit: true })
    expect(run(f, 1, { normal: true }).map((n) => n.type)).toEqual(['open'])
  })
  it('ふさぐ岩は、石がメインの種でなければ砕けない', () => {
    const o = region.gates[0]
    const at = { x: o.x, z: o.z + o.r + 50 }
    const f = field('shigeri', { x: at.x, z: at.z - 20 })
    run(f, 1)
    expect(f.act).toMatchObject({ type: 'break', need: 'stone', ok: false })
    expect(run(f, 1, { normal: true })).toEqual([{ type: 'denied', need: 'stone' }])
    const s = field('korogan', at)
    run(s, 1)
    expect(run(s, 1, { normal: true }).some((n) => n.type === 'gone')).toBe(true)
    expect(s.progress.gone).toEqual([o.id])
    until(s, () => s.me.z < o.z, 300, () => press({ mz: -1 }))
  })
  it('つるでしか渡れない所は、草がメインの種なら渡れて、戻ってこられる', () => {
    const c = region.crossings[0]
    const no = field('mochizuki', c.a)
    run(no, 1)
    expect(no.act).toMatchObject({ type: 'cross', ok: false })
    const f = field('shigeri', c.a)
    run(f, 1)
    run(f, 1, { normal: true })
    expect(f.phase).toBe('cross')
    run(f, CROSS + 1)
    expect([f.phase, f.me.x, f.me.z]).toEqual(['walk', c.b.x, c.b.z])
    expect(f.act).toMatchObject({ type: 'cross', to: c.a })
  })
  it('水や岩をはさんだ野生には、挑めない', () => {
    const s = region.spots.find((o) => o.id === 'island')!
    const f = field('shigeri', { x: s.x - 205, z: s.z })
    run(f, 2)
    expect(f.act).toBeNull()
  })
})

describe('乗り換え', () => {
  it('編成の次の1体に、その場で替わる', () => {
    const f = field('hanekake')
    Object.assign(f.progress.roster.embers, { stone: 20, grass: 20, bug: 20 })
    const y = f.keeper.make('korogan')!
    const notes = run(f, 1, { lock: true })
    expect(notes.map((n) => n.type)).toContain('swap')
    expect(f.keeper.roster.lead).toBe(y.id)
    expect(f.me.formId).toBe(y.id)
    expect(f.walk.form(f.me).radius).toBe(d.forms.korogan.radius)
  })
  it('狭い所では、大きな体に替われない', () => {
    const inside = region.pickups.find((p) => p.id === 'bug2')!
    const f = field('hanekake', inside)
    Object.assign(f.progress.roster.embers, { stone: 20, bug: 20 })
    f.keeper.make('korogan')
    f.assemble()
    expect(run(f, 1, { lock: true }).map((n) => n.type)).toContain('narrow')
    expect(f.form.main).toBe('bug')
  })
  it('1体だけなら、替わらない', () => {
    expect(run(field(), 1, { lock: true }).map((n) => n.type)).toContain('alone')
  })
})

describe('挑む', () => {
  it('野生のそばでボタンを押すと、相手を確かめる画面を呼ぶ。まだ始まらない', () => {
    const s = spot('wing')
    const f = field('mochizuki', { x: s.x, z: s.z + 80 })
    run(f, 2)
    const at = { ...f.progress }
    expect(run(f, 1, { normal: true }).map((n) => n.type)).toEqual(['call'])
    expect(f.phase).toBe('walk')
    expect(f.progress.x).toBe(at.x)
    expect(f.act).toMatchObject({ type: 'fight' })
  })
  it('どの型で、どの向きから、どの野生に挑んでも、体が収まる所で、同じだけ離れて始まる', () => {
    for (const s of region.spots) for (const form of ['hanekake', 'shigeri', 'iwakura']) for (const a of [0, 1.6, 3.1, 4.7]) {
      const f = field(form, { x: s.x + Math.cos(a) * 60, z: s.z + Math.sin(a) * 60 })
      meet(f, s.id)
      const b = f.fight!
      const note = `${s.id} ${form} ${a}`
      for (const u of b.units) expect(f.ground.room(u.x, u.z), note).toBeGreaterThanOrEqual(b.form(u).radius)
      for (const u of b.units) expect(b.edge(u.x, u.z, b.form(u).radius), note).toBeLessThanOrEqual(1.001)
      const gaps = b.units.filter((u) => u.team === 1).map((u) => b.gap(b.units[0], u))
      expect(Math.abs(Math.max(...gaps) - d.rules.startGap), note).toBeLessThan(25)
    }
  })
  it('単体とは宿っている1体だけで、群れとは編成で戦う', () => {
    const f = field('hanekake')
    Object.assign(f.progress.roster.embers, { bug: 40 })
    f.keeper.make('hanekake')
    f.keeper.make('hanekake')
    const mine = [f.keeper.roster.lead, ...f.keeper.roster.party.slice(1)]
    meet(f, 'wing')
    expect(f.fight!.reserves[0]).toEqual([])
    lose(f)
    f.settle()
    meet(f, 'trio')
    expect([f.fight!.lead(0).formId, ...f.fight!.reserves[0]]).toEqual(mine)
  })
  it('勝つと、倒した1体ごとの灯火と、とどめの距離の技を得て、その野生は去る', () => {
    for (const id of ['stray', 'pots']) {
      const s = spot(id)
      const f = field('mochizuki', { x: s.x, z: s.z + 80 })
      const before = { ...f.progress.roster.embers }
      const want = f.preview(s).embers
      meet(f, id)
      win(f)
      const out = f.settle()
      expect(out.won).toBe(true)
      for (const k of Object.keys(before)) expect(f.progress.roster.embers[k]).toBe(before[k] + (want[k] ?? 0))
      const last = out.learned!
      expect(last.band).toBe(out.band)
      expect(f.progress.roster.known).toEqual([`${last.band}:${last.move}`])
      expect(s.team.some((m) => { const o = d.forms[m.form].moves[last.band]; return [o.normal, o.big].includes(last.move) })).toBe(true)
      expect(f.phase).toBe('walk')
      expect(f.walk.units.some((u) => Math.hypot(u.x - s.x, u.z - s.z) < 60 && u.team === 1)).toBe(false)
      expect(f.keeper.lead.fights).toBe(1)
    }
  })
  it('去った野生は、しばらくして、離れている間に戻る', () => {
    const s = spot('wing')
    const f = field('mochizuki', { x: s.x, z: s.z + 80 })
    meet(f, 'wing')
    win(f)
    f.settle()
    const n = f.walk.units.length
    f.progress.clock += g.back.wild * 60
    run(f, 120)
    expect(f.walk.units.length).toBe(n)
    Object.assign(f.progress, { x: 1560, z: 600 })
    f.assemble()
    run(f, 120)
    expect(f.walk.units.length).toBe(n + 1)
  })
  it('負けても何も失わず、挑む前の場所に戻って、すぐにまた挑める', () => {
    const at = { x: 1700, z: 640 }
    const f = field('shigeri', at)
    f.progress.roster.embers.moon = 3
    const before = structuredClone(f.progress.roster)
    meet(f, 'boulder')
    lose(f)
    const out = f.settle()
    expect([out.won, out.embers, out.learned]).toEqual([false, {}, null])
    expect(f.progress.roster.embers).toEqual(before.embers)
    expect([f.me.x, f.me.z]).toEqual([at.x, at.z])
    expect(f.me.hp).toBe(f.me.maxHp)
    meet(f, 'boulder')
    expect(f.phase).toBe('fight')
  })
  it('戦いの中で水や岩を越えても、戦いの後は、歩いて行ける所に戻る', () => {
    const s = spot('island')
    // 島に居て、戦いが終わったときに、池の外に居た
    const f = field('shigeri', { x: s.x, z: s.z - 60 })
    meet(f, 'island')
    win(f)
    const u = f.fight!.lead(0)
    u.x = s.x - 205; u.z = s.z
    f.settle()
    expect(Math.hypot(f.me.x - s.x, f.me.z - s.z)).toBeLessThan(260)
    expect(f.ground.reach(s.x, s.z - 60, f.form.radius).has(f.me.x, f.me.z)).toBe(true)
  })
  it('練習では、何も得ないし、何も減らない', () => {
    const f = field()
    const before = structuredClone(f.progress.roster)
    f.practice('front', 'iwakura', 'easy')
    until(f, () => f.phase === 'fight', MEET + 2)
    expect(f.fight!.lead(1).formId).toBe('iwakura')
    win(f)
    const out = f.settle()
    expect(out).toMatchObject({ won: true, spot: null, learned: null, embers: {} })
    expect(f.progress.roster).toEqual(before)
  })
})

describe('石灯籠で変える', () => {
  it('大きな体に替わって収まらなければ、灯籠の前へ出る', () => {
    const l = region.lanterns[0]
    // 灯籠と岩の間の、小さな体しか入れない所
    const tight = { x: 205, z: 566 }
    const f = field('hanekake', tight)
    expect(f.me.x).toBe(tight.x)
    Object.assign(f.progress.roster.embers, { stone: 20, bug: 20 })
    const y = f.keeper.make('korogan')!
    f.keeper.roster.lead = y.id
    f.rebuild(l.id)
    expect(f.me.formId).toBe(y.id)
    expect(f.ground.room(f.me.x, f.me.z)).toBeGreaterThanOrEqual(f.form.radius)
    expect(Math.hypot(f.me.x - l.x, f.me.z - l.z)).toBeLessThan(160)
  })
  it('付けた名前が、戦う画面の名前になる', () => {
    const f = field()
    f.keeper.rename('y1', 'こけまる')
    f.assemble()
    expect(f.walk.form(f.me).name).toBe('こけまる')
  })
})

describe('保存', () => {
  it('書いて読むと、続きから始まる', () => {
    const s = spot('stray')
    const f = field('mochizuki', { x: s.x, z: s.z + 80 })
    meet(f, 'stray')
    win(f)
    f.settle()
    run(f, 30, { mx: 1 })
    const back = mend(d, g, region, JSON.parse(JSON.stringify(f.progress)))
    expect(back).toEqual(f.progress)
    const again = new Field(d, g, region, back)
    expect([again.me.x, again.me.z, again.walk.units.length]).toEqual([f.me.x, f.me.z, f.walk.units.length])
  })
  it('使えない物は捨て、埋まった場所からは始めない', () => {
    for (const bad of [null, {}, { v: 9 }, 'x']) expect(mend(d, g, region, bad)).toBeNull()
    const p = { ...fresh(d, region), x: region.lanterns[0].x, z: region.lanterns[0].z, lit: ['front', 'nowhere'], picked: { grass1: 1e12 } }
    const out = mend(d, g, region, p)!
    expect(out.lit).toEqual(['front'])
    expect(out.picked.grass1).toBe(g.back.pickup * 60)
    const f = new Field(d, g, region, out)
    expect([f.me.x, f.me.z]).toEqual([region.start.x, region.start.z])
  })
})
