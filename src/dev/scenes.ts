import type { Game } from '../game.ts'
import { swarmBattle, teamBattle } from '../sim/teams.ts'
import { makeRng } from '../sim/math.ts'
import type { ThingKind } from '../render/look/things.ts'
import type { Input } from '../sim/types.ts'
import { NO_INPUT } from '../sim/types.ts'
import { type Roster, type Yomori, noShift } from '../sim/roster.ts'

/** self, foe: 2体目からは控え。swarm なら、foe は全員が始めから場に出る。at: 置く場所。energy, hp, at, act は、場に出ている順。things: 撮る少し前に置く物 */
interface Scene { self: string | string[]; foe: string | string[]; swarm?: boolean; gap: number; at?: [number, number][]; energy: number[]; hp?: number[]; ticks: number; act: (t: number) => Partial<Input>[]; things?: [kind: ThingKind, team: number, x: number, z: number, angle?: number][] }

/** 物を置いてから撮るまで。おとりが薄れ始める前で、花が狙っている間 */
const STAND = 18
const KINDS: [ThingKind, number][] = [['rock', 0], ['thorns', Math.PI / 2], ['bush', 0], ['vine', 0], ['flower', 0], ['decoy', 0]]

/** 毎回同じ条件で撮る場面。直す前と後を比べるために、条件を変えない */
export const SCENES: Record<string, Scene> = {
  // 画風の見本にする1場面。石灯籠のそばで向き合う。sample_big は、同じ場所で相手が大技を構えたところ
  sample: { self: 'togegaki', foe: 'hagureboshi', gap: 0, at: [[-122, -60], [-42, -98]], energy: [80, 60], ticks: 40, act: () => [{}, {}] },
  sample_big: { self: 'togegaki', foe: 'hagureboshi', gap: 0, at: [[-122, -60], [-42, -98]], energy: [80, 90], ticks: 52, act: (t) => [{}, { big: t === 20 }] },
  // 石灯籠のすぐ横と、いちばん暗い所
  lantern: { self: 'otoribi', foe: 'togegaki', gap: 0, at: [[-168, -92], [-132, -122]], energy: [70, 90], ticks: 37, act: (t) => [{}, { normal: t === 30 }] },
  dark: { self: 'togegaki', foe: 'otoribi', gap: 0, at: [[96, 168], [146, 128]], energy: [60, 80], ticks: 40, act: () => [{}, {}] },
  near: { self: 'togegaki', foe: 'hagureboshi', gap: 24, energy: [70, 45], ticks: 40, act: (t) => [{ normal: t === 30 }, {}] },
  far: { self: 'togegaki', foe: 'hagureboshi', gap: 150, energy: [90, 60], ticks: 52, act: (t) => [{ mz: 0.5, mx: 0.4, normal: t === 26 }, { normal: t === 30, mz: 0.3 }] },
  big_slam: { self: 'hagureboshi', foe: 'iwakura', gap: 24, energy: [55, 90], ticks: 46, act: (t) => [{}, { big: t === 20 }] },
  big_pillar: { self: 'togegaki', foe: 'hagureboshi', gap: 60, energy: [60, 90], ticks: 52, act: (t) => [{}, { big: t === 20 }] },
  big_ray: { self: 'togegaki', foe: 'mochizuki', gap: 140, energy: [60, 90], ticks: 60, act: (t) => [{}, { big: t === 20 }] },
  ray_fire: { self: 'togegaki', foe: 'mochizuki', gap: 140, energy: [60, 90], ticks: 69, act: (t) => [{ mz: t > 30 ? 1 : 0 }, { big: t === 20 }] },
  own_big: { self: 'togegaki', foe: 'hagureboshi', gap: 74, energy: [90, 60], ticks: 46, act: (t) => [{ big: t === 20 }, {}] },
  both_big: { self: 'mochizuki', foe: 'shigeri', gap: 84, energy: [90, 90], ticks: 54, act: (t) => [{ big: t === 20 }, { big: t === 21 }] },
  swings: { self: 'togegaki', foe: 'togegaki', gap: 34, energy: [70, 70], ticks: 40, act: (t) => [{ normal: t === 30 }, { normal: t === 30 }] },
  big_short: { self: 'togegaki', foe: 'hagureboshi', gap: 42, energy: [90, 60], ticks: 40, act: () => [{}, {}] },
  just: { self: 'hagureboshi', foe: 'iwakura', gap: 24, energy: [60, 90], ticks: 69, act: (t) => [{ dodge: t === 60, mz: t >= 60 ? 1 : 0, mx: t >= 60 ? 0.4 : 0 }, { big: t === 20 }] },
  low: { self: 'togegaki', foe: 'hagureboshi', gap: 70, energy: [40, 60], hp: [0.24, 0.62], ticks: 40, act: () => [{}, {}] },
  vs_small: { self: 'togegaki', foe: 'otoribi', gap: 20, energy: [80, 70], ticks: 37, act: (t) => [{}, { normal: t === 30 }] },
  small_dive: { self: 'togegaki', foe: 'otoribi', gap: 62, energy: [80, 90], ticks: 42, act: (t) => [{}, { big: t === 20 }] },
  own_small: { self: 'otoribi', foe: 'kokemusu', gap: 16, energy: [80, 70], ticks: 37, act: (t) => [{ normal: t === 32 }, {}] },
  vs_huge: { self: 'togegaki', foe: 'kokemusu', gap: 30, energy: [80, 70], ticks: 44, act: (t) => [{}, { normal: t === 30 }] },
  huge_quake: { self: 'togegaki', foe: 'iwakura', gap: 24, energy: [80, 90], ticks: 56, act: (t) => [{}, { big: t === 20 }] },
  huge_press: { self: 'hagureboshi', foe: 'kokemusu', gap: 84, energy: [80, 90], ticks: 60, act: (t) => [{}, { big: t === 20 }] },
  huge_throw: { self: 'hagureboshi', foe: 'kokemusu', gap: 140, energy: [80, 90], ticks: 54, act: (t) => [{}, { normal: t === 14 }] },
  own_huge: { self: 'iwakura', foe: 'togegaki', gap: 24, energy: [90, 70], ticks: 52, act: (t) => [{ big: t === 20 }, {}] },
  behind_huge: { self: 'otoribi', foe: 'kokemusu', gap: 20, at: [[4, -51], [0, 0]], energy: [80, 70], ticks: 40, act: () => [{}, {}] },
  enter: { self: ['togegaki', 'hagureboshi'], foe: ['hagureboshi', 'kokemusu', 'otoribi'], gap: 70, energy: [60, 60], hp: [0.5, 0.0001], ticks: 103, act: (t) => [{ normal: t === 10 }, {}] },
  swarm_behind: { self: 'hagureboshi', foe: ['kokemusu', 'otoribi', 'otoribi'], swarm: true, gap: 0, at: [[-70, 50], [20, 30], [6, -22], [40, -18]], energy: [70, 60, 90, 60], ticks: 50, act: (t) => [{}, {}, { big: t === 20 }, {}] },
  swarm: { self: ['hagureboshi', 'otoribi'], foe: ['kokemusu', 'otoribi', 'otoribi', 'otoribi'], swarm: true, gap: 0, at: [[-30, 20], [95, -40], [20, 48], [-74, 62], [14, -24]], energy: [70, 90, 60, 60, 60], ticks: 54, act: (t) => [{}, { big: t === 20 }, {}, { normal: t === 44 }, {}] },
  swarm_big: { self: ['togegaki', 'togegaki'], foe: ['kokemusu', 'otoribi', 'otoribi', 'otoribi'], swarm: true, gap: 0, at: [[-20, 0], [70, 6], [26, 46], [20, -36], [-66, 30]], energy: [70, 90, 60, 60, 60], ticks: 60, act: (t) => [{}, { big: t === 20 }, {}, {}, {}] },
  swarm_off: { self: 'togegaki', foe: ['otoribi', 'kokemusu', 'otoribi'], swarm: true, gap: 0, at: [[0, 70], [10, 196], [-20, -76], [-50, 130]], energy: [70, 60, 90, 60], ticks: 56, act: (t) => [{}, {}, { big: t === 20 }, {}] },
  // 同じ技を、左は気力が足りないまま、右は足りた気力で出す。faint_shots は飛ぶ技
  faint: { self: 'togegaki', foe: 'togegaki', gap: 34, energy: [1, 90], ticks: 40, act: (t) => [{ normal: t === 30 }, { normal: t === 30 }] },
  faint_shots: { self: 'hagureboshi', foe: 'hagureboshi', gap: 130, energy: [1, 90], ticks: 49, act: (t) => [{ normal: t === 30 }, { normal: t === 30 }] },
  // 場に残る物の全部。手前の列が自分の物、奥の列が相手の物
  things: { self: 'togegaki', foe: 'hagureboshi', gap: 0, at: [[-30, 8], [34, -4]], energy: [70, 70], ticks: 40, act: () => [{}, {}], things: [0, 1].flatMap((team) => KINDS.map(([kind, angle], i): [ThingKind, number, number, number, number] => [kind, team, i * 64 - 160, team ? -62 : 66, angle])) },
  // 低い物を踏んだ時と、高い物の後ろに居る時
  things_on: { self: 'togegaki', foe: 'otoribi', gap: 0, at: [[-70, 30], [40, -36]], energy: [70, 70], ticks: 40, act: () => [{}, {}], things: [['bush', 1, -70, 30], ['rock', 0, 42, -4], ['vine', 0, -10, -50], ['thorns', 1, -10, 70]] },
  apart: { self: 'hagureboshi', foe: 'hagureboshi', gap: 222, energy: [35, 60], ticks: 40, act: () => [{}, {}] },
}

/**
 * 型ごとの固有の大技。相手が、得意な距離で出す。
 * warn_型: 当たる少し前 / fire_型: 当たっている間 / after_型: 終わってしばらく後 / act_型: 得意な距離の通常技
 */
function formScene(game: Game, name: string): Scene | null {
  const [, when, id] = name.match(/^(warn|fire|after|act)_(\w+)$/) ?? []
  const f = game.data.forms[id]
  if (!f) return null
  const pair = f.moves[f.best]
  const m = game.data.moves[when === 'act' ? pair.normal : pair.big!]
  const inner = f.best === 'near' ? 0 : f.best === 'mid' ? f.bands.near : f.bands.mid
  const gap = f.best === 'near' ? 14 : inner + (f.bands[f.best] - inner) * 0.6
  const on = 20 + m.windup
  const ticks = when === 'warn' ? on - 5 : when === 'after' ? on + m.active + (m.delay ?? 0) + 36 : on + (m.delay ?? 0) + Math.ceil(m.active / 2)
  return { self: 'togegaki', foe: id, gap, energy: [80, 100], ticks, act: (t) => [{}, t === 20 ? { [when === 'act' ? 'normal' : 'big']: true } : {}] }
}

/** 地域の場面。x, z: 立つ所 / form: 宿る型 / lit: 灯した灯籠 / gone: 取り除いた物 / walk: 歩かせる入力 / fight: 挑む相手。ticks は、挑んだ後の長さ / roster: 持ち物 / end: 戦いを、この結果で終わらせる / taps: その後に押すボタン */
interface Place { x: number; z: number; form?: string; lit?: string[]; gone?: string[]; ticks?: number; walk?: (t: number) => Partial<Input>; fight?: string; roster?: (r: Roster) => void; end?: 'won' | 'lost'; taps?: string[] }

const PRESS = (t: number): Partial<Input> => ({ normal: t === 4 })
/** 少し集めて育てた後の持ち物。画面を撮るのに使う */
const some = (r: Roster): void => {
  const y = (id: string, form: string, o: Partial<Yomori> = {}): Yomori => ({ id, form, name: '', swaps: [], shift: noShift(), fights: 0, ...o })
  r.embers = { stone: 3, grass: 7, bug: 5, moon: 1 }
  r.known = ['near:scratch', 'near:fend', 'near:shade', 'mid:whip', 'mid:hop', 'mid:roll', 'far:seeds', 'far:needle', 'far:skip', 'far:rockfall', 'far:comet']
  r.yomori = [y('y1', 'shigeri', { name: 'こけ丸', fights: 12 }), y('y2', 'hanekake', { fights: 4 }), y('y3', 'togegaki'), y('y4', 'hagureboshi', { shift: { ...noShift(), hp: -10, power: 10 } }), y('y5', 'itomaki')]
  r.party = ['y1', 'y2']
  r.lead = 'y1'
  r.next = 6
}
const POST = { x: 312, z: 586, lit: ['front', 'pond'], roster: some, ticks: 30, walk: PRESS }
export const PLACES: Record<string, Place> = {
  f_start: { x: 330, z: 640 },
  f_lantern: { x: 312, z: 586, lit: ['front'] },
  f_wild: { x: 560, z: 590 },
  f_pond: { x: 1000, z: 640, lit: ['pond'] },
  f_vine: { x: 1060, z: 628, form: 'shigeri', lit: ['pond'], ticks: 26, walk: (t) => ({ normal: t === 4 }) },
  f_pots: { x: 360, z: 250 },
  f_gate: { x: 450, z: 190 },
  f_east: { x: 1540, z: 640, lit: ['back'] },
  f_dark: { x: 1740, z: 300 },
  f_moon: { x: 1740, z: 300, form: 'mochizuki' },
  f_lit: { x: 1860, z: 190, lit: ['lamp'] },
  f_bamboo: { x: 1440, z: 800 },
  f_wall: { x: 470, z: 90, gone: ['boulder'] },
  f_meet: { x: 600, z: 590, fight: 'wing', ticks: 20 },
  f_fight: { x: 1260, z: 340, form: 'togegaki', fight: 'roller', ticks: 90 },
  f_fight_dark: { x: 1760, z: 320, form: 'togegaki', fight: 'under', ticks: 90 },
  f_swap: { x: 430, z: 640, lit: ['front'], roster: some, ticks: 12, walk: (t) => ({ lock: t === 4 }) },
  f_break: { x: 388, z: 190, ticks: 12, roster: (r) => { r.yomori[0].form = 'iwakura' }, walk: PRESS },
  f_break_late: { x: 388, z: 190, ticks: 34, roster: (r) => { r.yomori[0].form = 'iwakura' }, walk: PRESS },
  f_pick: { x: 236, z: 905, ticks: 16, walk: (t) => ({ mz: t < 14 ? 1 : 0 }) },
  f_light: { x: 312, z: 586, ticks: 16, walk: PRESS },
  f_worn: { x: 430, z: 640, lit: ['front'], ticks: 20, roster: (r) => { some(r); r.yomori[2].form = 'iwakura'; r.yomori[2].fights = 30; r.yomori[2].name = 'いわじい'; r.party = ['y3']; r.lead = 'y3' } },
  f_hint: { x: 440, z: 210, roster: some },
  f_say: { x: 312, z: 586, ticks: 40, walk: PRESS },
  f_party: { x: 860, z: 700, lit: ['front'], roster: some },
  // 開く画面
  ui_meet: { x: 600, z: 590, ticks: 30, walk: PRESS },
  ui_meet_pack: { x: 1300, z: 650, roster: some, ticks: 30, walk: PRESS },
  ui_won: { x: 600, z: 590, fight: 'wing', ticks: 60, end: 'won' },
  ui_lost: { x: 600, z: 590, fight: 'wing', ticks: 60, end: 'lost' },
  ui_party: { ...POST, taps: ['[data-value=party]'] },
  ui_party_add: { ...POST, taps: ['[data-value=party]', '[data-pick=y3]'] },
  ui_make: { ...POST, taps: ['[data-value=make]', '[data-form=tsurubane]'] },
  ui_made: { ...POST, taps: ['[data-value=make]', '[data-form=hanekake]', '[data-do=make]'] },
  ui_tune: { ...POST, taps: ['[data-value=tune]'] },
  ui_tune_mid: { ...POST, taps: ['[data-value=tune]', '[data-slot="near:normal"]'] },
  ui_share: { ...POST, taps: ['[data-value=tune]', '[data-pick=y4]', '[data-slot=share]'] },
  ui_practice: { ...POST, taps: ['[data-value=practice]', '[data-form=togegaki]'] },
  ui_travel: { ...POST, taps: ['[data-value=travel]'] },
  f_fight_pond: { x: 1000, z: 300, form: 'hagureboshi', fight: 'full', ticks: 110 },
}

function runPlace(game: Game, s: Place): void {
  const f = game.visit({ x: s.x, z: s.z, form: s.form, lit: s.lit ?? [], gone: s.gone ?? [] }, s.roster)
  const go = (input: Partial<Input>): void => game.tickField({ ...NO_INPUT, ...input })
  for (let t = 0; t < 30; t++) { go({}); game.draw(1, 1 / 60) }
  if (s.fight) f.challenge(s.fight)
  for (let t = 0; t < (s.ticks ?? 40); t++) { go(s.walk?.(t) ?? {}); game.draw(1, 1 / 60) }
  if (s.end) {
    // 弱らせておいて、打ち合わせる
    const b = f.fight!
    for (const u of b.units) if ((u.team === 0) === (s.end === 'lost')) u.hp = 0.01
    for (let t = 0; t < 1200 && !b.over; t++) go({ normal: s.end === 'won' && t % 20 === 0, mx: s.end === 'won' ? 1 : 0 })
    game.journey!.finish()
  }
  const press = (q: string): void => document.querySelector<HTMLElement>(`#sheet ${q}`)!.click()
  s.taps?.forEach(press)
  game.draw(1, 0)
}

export function runScene(game: Game, name: string): void {
  Math.random = makeRng(7)
  // はじめの画面は、開いた時のまま撮る
  if (name === 'ui_home') { for (let t = 0; t < 60; t++) { game.tick(); game.draw(1, 1 / 60) } return }
  if (PLACES[name]) { runPlace(game, PLACES[name]); return }
  const s = SCENES[name] ?? formScene(game, name)
  if (!s) return
  const [self, foe] = [[s.self].flat(), [s.foe].flat()]
  const b = s.swarm ? swarmBattle(game.data, self, foe) : teamBattle(game.data, self, foe, s.gap)
  b.units.forEach((u, i) => {
    u.energy = s.energy[i]
    u.hp *= s.hp?.[i] ?? 1
    if (s.at) [u.x, u.z] = s.at[i]
    else u.z = i ? -10 : 10
    u.px = u.x
    u.pz = u.z
  })
  // 置き直した場所から、相手を向かせる
  if (s.at) for (const u of b.units) { const t = b.nearestEnemy(u)!; u.targetId = t.id; u.facing = u.pfacing = Math.atan2(t.z - u.z, t.x - u.x) }
  game.start()
  game.load(b)
  for (let t = 0; t < s.ticks; t++) {
    if (t === s.ticks - STAND) s.things?.forEach(([kind, team, x, z, angle = 0], i) => {
      const { life, hp = 1 } = game.data.things[kind]
      b.things.push({ id: 1000 + i, kind, ownerId: team, team, serial: 0, x, z, angle, t: 0, life, hp, mult: 1, wait: 0, prey: [], fading: false })
    })
    game.tick(s.act(t).map((a) => ({ ...NO_INPUT, ...a })))
    game.draw(1, 1 / 60)
  }
}
