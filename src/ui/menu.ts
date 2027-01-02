import type { Battle } from '../sim/battle.ts'
import type { GameData, HitRecord, Unit } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import { canAdd, fullTeams, randomTeam, teamCost } from '../sim/teams.ts'
import { formMark } from './mark.ts'
import { LOOKS, LOOK_IDS } from '../render/looks/index.ts'
import text from '../../data/text.json' with { type: 'json' }

export type Mode = 'duel' | 'team' | 'swarm'
/** team: 自分の編成。並びがそのまま出る順 / foes: 相手の編成。順番は、始めるたびに決める / pack: 群れの番号 / look: 画風 */
export interface Choice { mode: Mode; self: string; foe: string; level: string; sound: boolean; limit: number; team: string[]; foes: string[]; pack: number; look: string }
export type Command = 'start' | 'tune' | 'resume' | 'restart' | 'menu' | 'swap' | 'sound' | 'look'

const KEY = 'yomori.choice.2'
const MODES = Object.keys(text.modes) as Mode[]
const roll = (data: GameData, limit: number): string[] => randomTeam(data, limit, Math.random)
const same = (a: string[], b: string[]): boolean => [...a].sort().join() === [...b].sort().join()
/** 名前を省いて、順番と印だけにする数 */
const TIGHT = 5

export function loadChoice(data: GameData): Choice {
  const { limits } = data.rules.team
  const c: Choice = { mode: 'duel', self: 'test_near', foe: 'test_far', level: 'easy', sound: true, limit: limits[0], team: ['test_near', 'test_far'], foes: [], pack: 1, look: LOOK_IDS[0] }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Choice>
    const ok = (team: unknown, limit: number): team is string[] =>
      Array.isArray(team) && team.every((id) => id in data.forms) && team.length <= data.rules.team.max && teamCost(data, team) <= limit
    if (s.mode && MODES.includes(s.mode)) c.mode = s.mode
    if (s.self && data.forms[s.self]) c.self = s.self
    if (s.foe && data.forms[s.foe]) c.foe = s.foe
    if (s.level && s.level in text.levels) c.level = s.level
    if (typeof s.sound === 'boolean') c.sound = s.sound
    if (s.limit && limits.includes(s.limit)) c.limit = s.limit
    if (ok(s.team, c.limit)) c.team = s.team
    if (ok(s.foes, c.limit)) c.foes = s.foes
    if (s.pack !== undefined && data.rules.swarm.packs[s.pack]) c.pack = s.pack
    if (s.look && s.look in LOOKS) c.look = s.look
  } catch { /* 保存が使えない環境 */ }
  if (!c.foes.length) c.foes = roll(data, c.limit)
  return c
}

const seg = (set: string, items: [string, string][], now: string): string =>
  `<div class="seg">${items.map(([v, n]) => `<button data-set="${set}" data-value="${v}" class="${v === now ? 'on' : ''}" aria-pressed="${v === now}">${n}</button>`).join('')}</div>`

/** 選ぶ画面、ひと休み、結果 */
export class Menu {
  onCommand: (c: Command) => void = () => {}
  private el: HTMLElement
  private data: GameData
  choice: Choice

  constructor(el: HTMLElement, data: GameData) {
    this.el = el
    this.data = data
    this.choice = loadChoice(data)
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (!b) return
      const { set, value, add, drop, cmd } = b.dataset
      const c = this.choice
      if (set && value) {
        if (set === 'limit') {
          c.limit = Number(value)
          c.foes = roll(data, c.limit)
        } else if (set === 'pack') c.pack = Number(value)
        else (c as unknown as Record<string, string>)[set] = value
        if (set === 'look') this.onCommand('look')
        this.refresh()
      }
      if (add && canAdd(data, c.team, add, c.limit)) { c.team.push(add); this.refresh() }
      if (drop) { c.team.splice(Number(drop), 1); this.refresh() }
      if (b.dataset.do === 'roll') { this.reroll(); this.refresh() }
      if (cmd === 'sound') { c.sound = !c.sound; this.onCommand('sound'); this.refresh() }
      else if (cmd) this.onCommand(cmd as Command)
    })
  }

  save(): void { try { localStorage.setItem(KEY, JSON.stringify(this.choice)) } catch { /* 保存できなくても続ける */ } }
  hide(): void { this.el.hidden = true }
  private refresh(): void { this.save(); this.top() }

  private show(kind: string, html: string): void {
    this.el.hidden = false
    this.el.className = `panel menu ${kind}`
    this.el.innerHTML = html
  }

  /** 調整の画面でコストを変えると、選んであった編成が上限をこえることがある。入りきらない分を後ろから外す */
  fit(): void {
    const c = this.choice
    while (teamCost(this.data, c.team) > c.limit) c.team.pop()
    if (teamCost(this.data, c.foes) > c.limit) c.foes = roll(this.data, c.limit)
  }

  /** 相手を、いまとは違う顔ぶれに替える */
  private reroll(): void {
    const c = this.choice
    const old = c.foes
    const other = fullTeams(this.data, c.limit).some((t) => !same(t, old))
    do c.foes = roll(this.data, c.limit)
    while (other && same(c.foes, old))
  }

  private name(id: string): string { return this.data.forms[id].name }

  /** 編成を、重い順の印と合計で見せる。出る順は分からない */
  private crowd(team: string[]): string {
    const f = this.data.forms
    const kinds = [...new Set(team)].sort((a, b) => f[b].cost - f[a].cost)
    return kinds.map((id) => { const n = team.filter((v) => v === id).length; return `<span class="chip">${formMark(this.data, id)}${f[id].name}${n > 1 ? `<b>×${n}</b>` : ''}</span>` }).join('')
  }

  top(): void {
    this.fit()
    const t = text.menu
    const c = this.choice
    const d = this.data
    const pick = (label: string, body: string): string => `<div class="pick"><span>${label}</span>${body}</div>`
    const forms = Object.entries(d.forms).map(([id, f]): [string, string] => [id, f.name])
    const sum = (team: string[], over: boolean): string => `<span class="sum${over ? ' over' : ''}"><b>${teamCost(d, team)}</b>${over ? t.over : ` / ${c.limit}`}</span>`

    let body = ''
    if (c.mode === 'duel') body = pick(t.self, seg('self', forms, c.self)) + pick(t.foe, seg('foe', forms, c.foe))
    else {
      const mine = c.team.length
        ? c.team.map((id, i) => `<button class="slot" data-drop="${i}" aria-label="${this.name(id)}を外す"><small>${i + 1}</small>${formMark(d, id)}${c.team.length < TIGHT ? this.name(id) : ''}</button>`).join('')
        : `<p class="empty">${t.empty}</p>`
      const add = forms.map(([id, n]) => `<button data-add="${id}" ${canAdd(d, c.team, id, c.limit) ? '' : 'disabled'}>${formMark(d, id)}${n}<small>${d.forms[id].cost}</small></button>`).join('')
      const limit = `<div class="limit"><span class="sum"><b>${teamCost(d, c.team)}</b> / ${t.limit}</span>${seg('limit', d.rules.team.limits.map((v): [string, string] => [`${v}`, `${v}`]), `${c.limit}`)}</div>`
      body = pick(`${t.team}<small>${t.order}</small><small>${t.drop}</small>`, `<div class="slots${c.team.length < TIGHT ? '' : ' tight'}">${mine}</div>${limit}`)
        + pick(`${t.add}<small>${t.cost}</small>`, `<div class="seg add">${add}</div>`)
      if (c.mode === 'team') body += pick(t.foe, `<div class="slots">${this.crowd(c.foes)}<button data-do="roll">${t.roll}</button></div>${sum(c.foes, false)}`)
      else {
        const packs = d.rules.swarm.packs
        body += pick(t.pack, seg('pack', packs.map((p, i): [string, string] => [`${i}`, p.team.map((id) => formMark(d, id)).join('')]), `${c.pack}`))
          + pick('', `<div class="slots">${this.crowd(packs[c.pack].team)}</div><span class="num">${packs[c.pack].team.length}${t.bodies}</span>${sum(packs[c.pack].team, teamCost(d, packs[c.pack].team) > c.limit)}`)
      }
    }
    const level = seg('level', Object.entries(text.levels), c.level)
    const extra = `<button data-cmd="tune">${t.tune}</button><button data-cmd="sound">${t.sound}:${c.sound ? t.on : t.off}</button>`
    const start = `<button data-cmd="start" class="main" ${c.mode !== 'duel' && !c.team.length ? 'disabled' : ''}>${t.start}</button>`
    // 行が多いので、始めるボタンを強さの行の右に置く
    const looks = pick(t.look, seg('look', LOOK_IDS.map((v): [string, string] => [v, LOOKS[v].palette.name]), c.look))
    this.show(`top ${c.mode}`, `<header><h1>${text.title}</h1>${seg('mode', MODES.map((m): [string, string] => [m, text.modes[m]]), c.mode)}${extra}</header>
      ${c.mode === 'duel' ? `<p class="sub">${text.subtitle}</p>` : ''}${body}${c.mode === 'duel' ? looks : ''}
      ${pick(t.level, level + start)}`)
  }

  pause(fps: number): void {
    const t = text.pause
    this.show('pause', `<h2>${t.title}</h2><p class="sub">描画 毎秒${fps}回</p><div class="acts">
      <button data-cmd="menu">${t.menu}</button><button data-cmd="tune">${t.tune}</button><button data-cmd="restart">${t.restart}</button>
      <button data-cmd="resume" class="main">${t.resume}</button></div>`)
  }

  /** 何で負けたか(勝ったか)が分かるように、誰が誰に倒されたかと、技ごとの合計を出す */
  result(b: Battle, team: number): void {
    const t = text.result
    // 途中で決着がついて、出番のない控えが残っていても、編成どうしの結果として見せる
    const bodies = b.units.length + b.reserves[0].length + b.reserves[1].length
    const many = bodies > 2
    const ours = (id: number): boolean => b.units[id].team === team
    const sum = (mine: boolean): { id: string; n: number; dmg: number }[] => {
      const m = new Map<string, { id: string; n: number; dmg: number }>()
      // 受けた技は自分の側が受けた分、当てた技は自分の側が相手に当てた分。同士討ちは数えない
      for (const h of b.hits) {
        if (ours(h.to) !== mine || ours(h.from) === mine) continue
        const e = m.get(h.moveId) ?? { id: h.moveId, n: 0, dmg: 0 }
        e.n++
        e.dmg += h.damage
        m.set(h.moveId, e)
      }
      return [...m.values()].sort((x, y) => y.dmg - x.dmg).slice(0, bodies > 7 ? 2 : many ? 3 : 4)
    }
    const list = (title: string, rows: ReturnType<typeof sum>): string => {
      const max = Math.max(1, ...rows.map((r) => r.dmg))
      return `<div class="tally"><h3>${title}</h3>${rows.length ? rows.map((r) => {
        const m = b.move(r.id)
        return `<div class="bar ${m.kind}"><span>${m.name}<small>${r.n}${t.times}</small></span><i style="width:${Math.round((r.dmg / max) * 100)}%"></i><b>${Math.round(r.dmg)}</b></div>`
      }).join('') : `<p>${t.none}</p>`}</div>`
    }
    /** その個体を倒した一撃。最後に受けた技を見る */
    const last = (u: Unit): HitRecord | undefined => b.hits.filter((h) => h.to === u.id).at(-1)
    /** その個体が倒した相手。同士討ちは数えない */
    const downed = (u: Unit): Unit[] => b.units.filter((o) => o.hp <= 0 && o.team !== u.team && last(o)?.from === u.id)
    const roster = (side: number): string => b.units.filter((u) => u.team === side).map((u) => {
      const f = b.form(u)
      const n = downed(u).length
      const end = last(u)
      const fate = u.hp > 0 ? `${t.left}${Math.ceil((u.hp / u.maxHp) * 100)}%` : end ? `${b.form(b.units[end.from]).name}「${b.move(end.moveId).name}」` : ''
      return `<li class="${u.hp > 0 ? '' : 'gone'}">${formMark(this.data, u.formId)}<span>${f.name}</span><b>${n ? `${n}${t.beat}` : ''}</b><small>${fate}</small></li>`
    }).join('') + b.reserves[side].map((id) => `<li>${formMark(this.data, id)}<span>${this.name(id)}</span><b></b><small>${t.unused}</small></li>`).join('')

    const taken = sum(true)
    const won = b.winner === team
    const title = b.winner === null ? t.draw : won ? t.win : t.lose
    let why = ''
    const ace = b.units.filter((u) => u.team !== team).sort((x, y) => downed(y).length - downed(x).length)[0]
    const top = taken[0]
    const lost = downed(ace)
    if (!won && many && lost.length > 1) {
      // 出た順に途切れず倒されたときだけ「続けて」と言う
      const row = lost.at(-1)!.slot - lost[0].slot === lost.length - 1
      why = `<p class="why">相手の${b.form(ace).name}に、${lost.length}体${row ? '続けて' : ''}倒された</p>`
    }
    else if (!won && top) {
      const foe = b.units.find((u) => u.team !== team && BANDS.some((x) => b.form(u).moves[x].normal === top.id || b.form(u).moves[x].big === top.id))
      const band = foe && BANDS.find((x) => b.form(foe).moves[x].normal === top.id || b.form(foe).moves[x].big === top.id)
      const m = b.move(top.id)
      why = `<p class="why">いちばん痛かったのは、${many && foe ? b.form(foe).name : '相手'}の「${text.bands[band ?? 'near']}」の${m.kind === 'big' ? text.buttons.big : text.buttons.normal}「${m.name}」</p>`
    }
    this.show(`result${many ? ' many' : ''}`, `<h2>${title}<small>${(b.tick / 60).toFixed(0)}秒</small></h2>${why}
      ${many ? `<div class="tallies"><ul class="roster self">${roster(team)}</ul><ul class="roster foe">${roster(1 - team)}</ul></div>` : ''}
      <div class="tallies">${list(t.taken, taken)}${list(t.given, sum(false))}</div>
      <div class="acts"><button data-cmd="menu">${many ? t.rebuild : t.menu}</button>${this.choice.mode === 'duel' ? `<button data-cmd="swap">${t.swap}</button>` : ''}<button data-cmd="restart" class="main">${t.again}</button></div>`)
  }
}
