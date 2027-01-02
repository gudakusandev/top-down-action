import type { Battle } from '../sim/battle.ts'
import type { GameData } from '../sim/types.ts'
import { canAdd, fullTeams, randomTeam, teamCost } from '../sim/teams.ts'
import { formMark } from './mark.ts'
import { about, bodies, crowd, formTable, kinds, rosters, seg, tallies, why } from './parts.ts'
import text from '../../data/text.json' with { type: 'json' }

export type Mode = 'duel' | 'team' | 'swarm'
/**
 * team: 自分の編成。並びがそのまま出る順 / foes: 相手の編成。順番は、始めるたびに決める / pack: 群れの番号
 * trial: 見分けの試験(1対1だけ) / kin: 試験に出る型のメインの種。any なら、どの型も出る
 */
export interface Choice { mode: Mode; self: string; foe: string; level: string; sound: boolean; limit: number; team: string[]; foes: string[]; pack: number; trial: boolean; kin: string }
export type Command = 'start' | 'tune' | 'resume' | 'restart' | 'menu' | 'swap' | 'sound' | 'home'
type Side = 'self' | 'foe'

const KEY = 'yomori.choice.4'
const MODES = Object.keys(text.modes) as Mode[]
const SIDES: Side[] = ['self', 'foe']
const ANY = 'any'
const roll = (data: GameData, limit: number): string[] => randomTeam(data, limit, Math.random)
const same = (a: string[], b: string[]): boolean => [...a].sort().join() === [...b].sort().join()
/** 名前を省いて、順番と印だけにする数 */
const TIGHT = 4

export function loadChoice(data: GameData): Choice {
  const { limits } = data.rules.team
  const c: Choice = { mode: 'duel', self: 'togegaki', foe: 'hagureboshi', level: 'easy', sound: true, limit: limits[0], team: ['shigeri', 'hagureboshi'], foes: [], pack: 1, trial: false, kin: ANY }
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
    if (typeof s.trial === 'boolean') c.trial = s.trial
    if (s.kin && data.species[s.kin]) c.kin = s.kin
  } catch { /* 保存が使えない環境 */ }
  if (!c.foes.length) c.foes = roll(data, c.limit)
  return c
}

/** 選ぶ画面、ひと休み、結果 */
export class Menu {
  onCommand: (c: Command) => void = () => {}
  private el: HTMLElement
  private data: GameData
  choice: Choice
  /** 1対1で、表を押すと替わる側 */
  private side: Side = 'self'
  /** 編成と群れで、説明を出している型 */
  private shown: string

  constructor(el: HTMLElement, data: GameData) {
    this.el = el
    this.data = data
    this.choice = loadChoice(data)
    this.shown = this.choice.team.at(-1) ?? this.choice.self
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (!b) return
      const { set, value, side, pick, add, drop, cmd } = b.dataset
      const c = this.choice
      if (set && value) {
        if (set === 'limit') {
          c.limit = Number(value)
          c.foes = roll(data, c.limit)
        } else if (set === 'pack') c.pack = Number(value)
        else (c as unknown as Record<string, string>)[set] = value
      }
      if (side) this.side = side as Side
      if (pick) c[this.side] = pick
      if (add && canAdd(data, c.team, add, c.limit)) { c.team.push(add); this.shown = add }
      if (drop) [this.shown] = c.team.splice(Number(drop), 1)
      if (b.dataset.do === 'roll') this.reroll()
      if (b.dataset.do === 'trial') c.trial = !c.trial
      if (cmd === 'sound') { c.sound = !c.sound; this.onCommand('sound') }
      else if (cmd) { this.onCommand(cmd as Command); return }
      this.save()
      this.top()
    })
  }

  save(): void { try { localStorage.setItem(KEY, JSON.stringify(this.choice)) } catch { /* 保存できなくても続ける */ } }
  hide(): void { this.el.hidden = true }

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

  /** 試験をするか。ほかの遊び方では、選んであっても効かない */
  get trial(): boolean { return this.choice.trial && this.choice.mode === 'duel' }

  /** 試験に出るかもしれない型 */
  private candidates(): string[] {
    const { kin } = this.choice
    return Object.keys(this.data.forms).filter((id) => kin === ANY || this.data.forms[id].main === kin)
  }

  /** 試験の2体を引く。1度に2つの型を比べられるように、同じ型どうしにはしない */
  draw(): [string, string] {
    const all = this.candidates()
    const take = (): string => all.splice(Math.floor(Math.random() * all.length), 1)[0]
    return [take(), take()]
  }

  private name(id: string): string { return this.data.forms[id].name }

  private sum(team: string[]): string {
    const n = teamCost(this.data, team)
    const over = n > this.choice.limit
    return `<span class="sum${over ? ' over' : ''}"><b>${n}</b>${over ? text.menu.over : ` / ${this.choice.limit}`}</span>`
  }

  /** 型の表。押したときの働きは、遊び方で変わる */
  private table(lit: string | null): string {
    const d = this.data
    const c = this.choice
    const may = new Set(this.candidates())
    return formTable(d, lit, (id) => {
      if (this.trial) return { attr: `disabled class="cell ${may.has(id) ? 'may' : ''}"`, tag: '' }
      if (c.mode === 'duel') {
        const by = SIDES.filter((s) => c[s] === id)
        return { attr: `data-pick="${id}" class="cell ${by.join(' ')}" aria-pressed="${c[this.side] === id}"`, tag: by.map((s) => `<b class="${s}">${text.menu[s]}</b>`).join('') }
      }
      const nth = c.team.flatMap((v, i) => (v === id ? [i + 1] : []))
      return {
        attr: `data-add="${id}" class="cell ${nth.length ? 'self' : ''}" ${canAdd(d, c.team, id, c.limit) ? '' : 'disabled'}`,
        tag: nth.length ? `<b class="self">${nth.length > 3 ? `×${nth.length}` : nth.join('・')}</b>` : '',
      }
    })
  }

  top(): void {
    this.fit()
    const t = text.menu
    const c = this.choice
    const d = this.data
    const many = c.team.length >= TIGHT
    const lit = this.trial ? null : c.mode === 'duel' ? c[this.side] : this.shown

    let picks: string
    let side: string
    if (c.mode === 'duel') {
      picks = `<div class="sides">${SIDES.map((s) => `<button data-side="${s}" class="tab ${s}${s === this.side && !this.trial ? ' on' : ''}" aria-pressed="${s === this.side}" ${this.trial ? 'disabled' : ''}><small>${t[s]}</small>${this.trial ? text.buttons.hidden : `${formMark(d, c[s])}${this.name(c[s])}`}</button>`).join('')}</div>
        <button data-do="trial" class="${c.trial ? 'on' : ''}" aria-pressed="${c.trial}">${t.trial}:${c.trial ? t.on : t.off}</button>`
      side = this.trial
        ? `<div class="about"><p>${t.trialAbout}</p></div><div class="foes"><p>${t.range}</p>${seg('kin', [[ANY, t.any], ...Object.entries(d.species).map(([id, s]): [string, string] => [id, s.name])], c.kin)}</div>`
        : about(d, lit!)
    } else {
      const mine = c.team.length
        ? c.team.map((id, i) => `<button class="slot" data-drop="${i}" aria-label="${this.name(id)}${t.drop}"><small>${i + 1}</small>${formMark(d, id)}${many ? '' : this.name(id)}</button>`).join('')
        : `<p>${t.empty}</p>`
      picks = `<span class="label">${t.team}<small>${t.order}</small></span><div class="slots">${mine}</div>
        <span class="sum"><b>${teamCost(d, c.team)}</b> / ${t.limit}</span>${seg('limit', d.rules.team.limits.map((v): [string, string] => [`${v}`, `${v}`]), `${c.limit}`)}`
      const pack = d.rules.swarm.packs[c.pack]
      side = about(d, lit!) + (c.mode === 'team'
        ? `<div class="foes"><div class="line"><span>${t.foe} ${this.sum(c.foes)}</span><button data-do="roll">${t.roll}</button></div>${crowd(d, c.foes)}</div>`
        : `<div class="foes">${seg('pack', d.rules.swarm.packs.map((_, i): [string, string] => [`${i}`, `${i + 1}`]), `${c.pack}`)}<div class="line"><b>${pack.name}</b>${this.sum(pack.team)}</div>${crowd(d, pack.team)}</div>`)
    }
    this.show(`top ${c.mode}`, `<header><h1>${text.title}<small>${text.subtitle}</small></h1>${seg('mode', MODES.map((m): [string, string] => [m, text.modes[m]]), c.mode)}
        <button data-cmd="home">${t.back}</button><button data-cmd="tune">${t.tune}</button><button data-cmd="sound">${t.sound}:${c.sound ? t.on : t.off}</button></header>
      <div class="picks">${picks}</div>
      <div class="board">${this.table(lit)}<div class="side">${side}</div></div>
      <footer><span class="label">${t.level}</span>${seg('level', Object.entries(text.levels), c.level)}<button data-cmd="start" class="main" ${c.mode !== 'duel' && !c.team.length ? 'disabled' : ''}>${t.start}</button></footer>`)
  }

  pause(fps: number): void {
    const t = text.pause
    this.show('pause', `<h2>${t.title}</h2><p class="sub">描画 毎秒${fps}回</p><div class="acts">
      <button data-cmd="menu">${t.menu}</button><button data-cmd="tune">${t.tune}</button><button data-cmd="restart">${t.restart}</button>
      <button data-cmd="resume" class="main">${t.resume}</button></div>`)
  }

  /** 何で負けたか(勝ったか)が分かるように、誰が誰に倒されたかと、技ごとの合計を出す。reveal: 試験の後に、何だったかを明かす */
  result(b: Battle, team: number, reveal: boolean): void {
    const t = text.result
    const many = bodies(b) > 2
    const title = b.winner === null ? t.draw : b.winner === team ? t.win : t.lose
    const was = reveal ? `<p class="was">${SIDES.map((s, i) => { const id = b.units[i].formId; return `<span class="${s}">${text.menu[s]}${t.was}${formMark(this.data, id)}<b>${this.name(id)}</b><small>${kinds(this.data, this.data.forms[id])}</small></span>` }).join('')}</p>` : ''
    this.show(`result${many ? ' many' : ''}`, `<h2>${title}<small>${(b.tick / 60).toFixed(0)}秒</small></h2>${was}${why(b, team)}
      ${many ? rosters(b, team) : ''}${tallies(b, team)}
      <div class="acts"><button data-cmd="menu">${many ? t.rebuild : t.menu}</button>${this.choice.mode === 'duel' && !reveal ? `<button data-cmd="swap">${t.swap}</button>` : ''}<button data-cmd="start" class="main">${reveal ? t.next : t.again}</button></div>`)
  }
}
