import type { Battle } from '../sim/battle.ts'
import type { Band, Form, GameData, HitRecord, Kind, Move, Unit } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import { bodyMark, formMark, partMark } from './mark.ts'
import text from '../../data/text.json' with { type: 'json' }

/** 1つだけ選ぶボタンの並び */
export const seg = (set: string, items: [string, string][], now: string): string =>
  `<div class="seg">${items.map(([v, n]) => `<button data-set="${set}" data-value="${v}" class="${v === now ? 'on' : ''}" aria-pressed="${v === now}">${n}</button>`).join('')}</div>`

/** 「草×石」。前がメインの種 */
export const kinds = (data: GameData, f: Form): string => `${data.species[f.main].name}×${data.species[f.sub].name}`

/** 印と名前と数を、重い順に。出る順は分からない */
export function crowd(data: GameData, team: string[]): string {
  const f = data.forms
  const all = [...new Set(team)].sort((a, b) => f[b].cost - f[a].cost)
  return `<div class="crowd">${all.map((id) => { const n = team.filter((v) => v === id).length; return `<span class="chip">${formMark(data, id)}${f[id].name}${n > 1 ? `<b>×${n}</b>` : ''}</span>` }).join('')}</div>`
}

/** 16の型の表。行がメインの種、列がサブの種。attr と tag で、欄ごとのボタンの働きと、コストの横の印を決める */
export function formTable(data: GameData, lit: string | null, cell: (id: string) => { attr: string; tag: string }): string {
  const all = Object.keys(data.species)
  const on = (k: 'main' | 'sub', s: string): string => (lit && data.forms[lit][k] === s ? ' on' : '')
  const box = (id: string): string => {
    const f = data.forms[id]
    const { attr, tag } = cell(id)
    return `<button ${attr}>${formMark(data, id)}<span class="${f.name.length > 4 ? 'long' : ''}">${f.name}<small>${f.cost}${tag}</small></span></button>`
  }
  // 個体ごとの型も data.forms に入るので、元からある型だけを並べる
  const base = Object.keys(text.bigs)
  return `<div class="table"><i>${text.menu.sub}</i>${all.map((s) => `<i class="${on('sub', s)}">${partMark(s)}${data.species[s].name}</i>`).join('')}
    ${all.map((m) => `<i class="row${on('main', m)}">${bodyMark(m)}${data.species[m].name}</i>${all.map((s) => box(base.find((id) => data.forms[id].main === m && data.forms[id].sub === s)!)).join('')}`).join('')}</div>`
}

/**
 * 型の説明。固有の大技は、得意な距離で出る。狭い画面では、more の付いた所を省く。
 * own: その個体の、付け替えと配分を当てた型。元の型と違う技には印を付ける
 */
export function about(data: GameData, id: string, own: Form | null = null, title = ''): string {
  const t = text.menu
  const base = data.forms[id]
  const f = own ?? base
  const line = (label: string, body: string, cls = ''): string => `<dt class="${cls}">${label}</dt><dd class="${cls}">${body}</dd>`
  const move = (band: Band, kind: Kind): string => {
    const m = f.moves[band][kind]
    return `<span class="${m !== base.moves[band][kind] ? 'changed' : ''}">${m ? data.moves[m].name : t.noBig}</span>`
  }
  return `<div class="about"><div class="who">${formMark(data, id)}<p><b>${title || base.name}</b><small>${title ? `${base.name} ` : ''}${kinds(data, f)}</small><br>${(text.sizes as Record<string, string>)[f.size]} ${t.cost}${f.cost}<br>${t.best} <em>${text.bands[f.best]}</em>${t.worst} <em>${text.bands[f.worst]}</em>${f.moves[f.worst].big ? '' : `(${t.noBig})`}</p></div>
    <dl>${line(text.buttons.big, `<b>${data.moves[f.moves[f.best].big!].name}</b> ${(text.bigs as Record<string, string>)[id]}`)}
    ${line(t.dodge, text.species[f.main as keyof typeof text.species].dodge, 'more')}${line(t.trait, text.species[f.sub as keyof typeof text.species].trait, 'more')}</dl>
    <ul class="moves">${BANDS.map((k) => `<li><b>${text.bands[k]}</b>${move(k, 'normal')}${move(k, 'big')}</li>`).join('')}</ul></div>`
}

/** 途中で決着がついて、出番のない控えが残っていても、全員を数える */
export const bodies = (b: Battle): number => b.units.length + b.reserves[0].length + b.reserves[1].length

/** その個体を倒した一撃。最後に受けた技を見る */
const last = (b: Battle, u: Unit): HitRecord | undefined => b.hits.filter((h) => h.to === u.id).at(-1)
/** その個体が倒した相手。同士討ちは数えない */
const downed = (b: Battle, u: Unit): Unit[] => b.units.filter((o) => o.hp <= 0 && o.team !== u.team && last(b, o)?.from === u.id)

/** 技ごとの合計。mine: 自分の側が受けた分。false なら、自分の側が相手に当てた分。同士討ちは数えない */
function sum(b: Battle, team: number, mine: boolean): { id: string; n: number; dmg: number }[] {
  const ours = (id: number): boolean => b.units[id].team === team
  const m = new Map<string, { id: string; n: number; dmg: number }>()
  for (const h of b.hits) {
    if (ours(h.to) !== mine || ours(h.from) === mine) continue
    const e = m.get(h.moveId) ?? { id: h.moveId, n: 0, dmg: 0 }
    e.n++
    e.dmg += h.damage
    m.set(h.moveId, e)
  }
  return [...m.values()].sort((x, y) => y.dmg - x.dmg)
}

/** 受けた技と当てた技の表 */
export function tallies(b: Battle, team: number): string {
  const t = text.result
  const n = bodies(b)
  const list = (title: string, mine: boolean): string => {
    const rows = sum(b, team, mine).slice(0, n > 7 ? 2 : n > 2 ? 3 : 4)
    const max = Math.max(1, ...rows.map((r) => r.dmg))
    return `<div class="tally"><h3>${title}</h3>${rows.length ? rows.map((r) => {
      const m = b.move(r.id)
      return `<div class="bar ${m.kind}"><span>${m.name}<small>${r.n}${t.times}</small></span><i style="width:${Math.round((r.dmg / max) * 100)}%"></i><b>${Math.round(r.dmg)}</b></div>`
    }).join('') : `<p>${t.none}</p>`}</div>`
  }
  return `<div class="tallies">${list(t.taken, true)}${list(t.given, false)}</div>`
}

/** 誰が誰に倒されたか */
export function rosters(b: Battle, team: number): string {
  const t = text.result
  const list = (side: number): string => b.units.filter((u) => u.team === side).map((u) => {
    const f = b.form(u)
    const n = downed(b, u).length
    const end = last(b, u)
    const fate = u.hp > 0 ? `${t.left}${Math.ceil((u.hp / u.maxHp) * 100)}%` : end ? `${b.form(b.units[end.from]).name}「${b.move(end.moveId).name}」` : ''
    return `<li class="${u.hp > 0 ? '' : 'gone'}">${formMark(b.data, u.formId)}<span>${f.name}</span><b>${n ? `${n}${t.beat}` : ''}</b><small>${fate}</small></li>`
  }).join('') + b.reserves[side].map((id) => `<li>${formMark(b.data, id)}<span>${b.data.forms[id].name}</span><b></b><small>${t.unused}</small></li>`).join('')
  return `<div class="tallies"><ul class="roster self">${list(team)}</ul><ul class="roster foe">${list(1 - team)}</ul></div>`
}

/** 負けた理由を1行で。勝ったときや、技を受けていないときは空 */
export function why(b: Battle, team: number): string {
  const t = text.result
  if (b.winner === team) return ''
  const many = bodies(b) > 2
  const ace = b.units.filter((u) => u.team !== team).sort((x, y) => downed(b, y).length - downed(b, x).length)[0]
  const lost = downed(b, ace)
  if (many && lost.length > 1) {
    // 出た順に途切れず倒されたときだけ「続けて」と言う
    const row = lost.at(-1)!.slot - lost[0].slot === lost.length - 1
    return `<p class="why">${t.foe}の${b.form(ace).name}に、${lost.length}体${row ? '続けて' : ''}倒された</p>`
  }
  const [top] = sum(b, team, true)
  if (!top) return ''
  const from = b.hits.filter((h) => h.moveId === top.id && b.units[h.to].team === team && b.units[h.from].team !== team).at(-1)!.from
  const [band, kind] = origin(b.data, b.units[from], top.id)
  return `<p class="why">いちばん痛かったのは、${many ? b.form(b.units[from]).name : t.foe}の「${text.bands[band]}」の${text.buttons[kind]}「${b.move(top.id).name}」</p>`
}

/** その技が、どの距離の、どちらのボタンから出たか。続きの技や、置いた物が撃つ技は、元の技で答える */
function origin(d: GameData, u: Unit, moveId: string): [Band, Kind] {
  const leads = (m: Move): boolean => m.next === moveId || (m.leave !== undefined && d.things[m.leave].shoots?.move === moveId)
  const { moves } = d.forms[u.formId]
  for (const band of BANDS) for (const kind of ['normal', 'big'] as const) {
    const id = moves[band][kind]
    if (id && (id === moveId || leads(d.moves[id]))) return [band, kind]
  }
  return ['near', 'normal']
}
