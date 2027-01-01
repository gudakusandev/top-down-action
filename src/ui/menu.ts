import type { Battle } from '../sim/battle.ts'
import type { GameData } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import text from '../../data/text.json' with { type: 'json' }

export interface Choice { self: string; foe: string; level: string; sound: boolean }
export type Command = 'start' | 'tune' | 'resume' | 'restart' | 'menu' | 'swap' | 'sound'

const KEY = 'yomori.choice.1'

export function loadChoice(data: GameData): Choice {
  const c: Choice = { self: 'test_near', foe: 'test_far', level: 'easy', sound: true }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Choice>
    if (s.self && data.forms[s.self]) c.self = s.self
    if (s.foe && data.forms[s.foe]) c.foe = s.foe
    if (s.level && s.level in text.levels) c.level = s.level
    if (typeof s.sound === 'boolean') c.sound = s.sound
  } catch { /* 保存が使えない環境 */ }
  return c
}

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
      const { set, value, cmd } = b.dataset
      if (set && value) {
        ;(this.choice as unknown as Record<string, string>)[set] = value
        this.save()
        this.top()
      }
      if (cmd === 'sound') { this.choice.sound = !this.choice.sound; this.save(); this.onCommand('sound'); this.top() }
      else if (cmd) this.onCommand(cmd as Command)
    })
  }

  save(): void { try { localStorage.setItem(KEY, JSON.stringify(this.choice)) } catch { /* 保存できなくても続ける */ } }
  hide(): void { this.el.hidden = true }

  private show(kind: string, html: string): void {
    this.el.hidden = false
    this.el.className = `panel menu ${kind}`
    this.el.innerHTML = html
  }

  top(): void {
    const t = text.menu
    const pick = (label: string, set: string, items: [string, string][], now: string): string =>
      `<div class="pick"><span>${label}</span><div class="seg">${items.map(([v, n]) => `<button data-set="${set}" data-value="${v}" class="${v === now ? 'on' : ''}" aria-pressed="${v === now}">${n}</button>`).join('')}</div></div>`
    const forms = Object.entries(this.data.forms).map(([id, f]): [string, string] => [id, f.name])
    this.show('top', `<h1>${text.title}</h1><p class="sub">${text.subtitle}</p>
      ${pick(t.self, 'self', forms, this.choice.self)}
      ${pick(t.foe, 'foe', forms, this.choice.foe)}
      ${pick(t.level, 'level', Object.entries(text.levels), this.choice.level)}
      <div class="acts"><button data-cmd="tune">${t.tune}</button><button data-cmd="sound">${t.sound}:${this.choice.sound ? t.on : t.off}</button>
        <button data-cmd="start" class="main">${t.start}</button></div>`)
  }

  pause(fps: number): void {
    const t = text.pause
    this.show('pause', `<h2>${t.title}</h2><p class="sub">描画 毎秒${fps}回</p><div class="acts">
      <button data-cmd="menu">${t.menu}</button><button data-cmd="tune">${t.tune}</button><button data-cmd="restart">${t.restart}</button>
      <button data-cmd="resume" class="main">${t.resume}</button></div>`)
  }

  /** 何で負けたか(勝ったか)が分かるように、技ごとの合計を多い順に出す */
  result(b: Battle, selfId: number): void {
    const t = text.result
    const me = b.units[selfId]
    const sum = (mine: boolean): { id: string; n: number; dmg: number }[] => {
      const m = new Map<string, { id: string; n: number; dmg: number }>()
      for (const h of b.hits) {
        if ((h.to === selfId) !== mine) continue
        const e = m.get(h.moveId) ?? { id: h.moveId, n: 0, dmg: 0 }
        e.n++
        e.dmg += h.damage
        m.set(h.moveId, e)
      }
      return [...m.values()].sort((x, y) => y.dmg - x.dmg).slice(0, 4)
    }
    const list = (title: string, rows: ReturnType<typeof sum>): string => {
      const max = Math.max(1, ...rows.map((r) => r.dmg))
      return `<div class="tally"><h3>${title}</h3>${rows.length ? rows.map((r) => {
        const m = b.move(r.id)
        return `<div class="bar ${m.kind}"><span>${m.name}<small>${r.n}${t.times}</small></span><i style="width:${Math.round((r.dmg / max) * 100)}%"></i><b>${Math.round(r.dmg)}</b></div>`
      }).join('') : `<p>${t.none}</p>`}</div>`
    }
    const taken = sum(true)
    const won = b.winner === me.team
    const title = b.winner === null ? t.draw : won ? t.win : t.lose
    let why = ''
    const top = taken[0]
    if (!won && top) {
      const foe = b.units.find((u) => u.team !== me.team)!
      const band = BANDS.find((x) => b.form(foe).moves[x].normal === top.id || b.form(foe).moves[x].big === top.id)
      const m = b.move(top.id)
      why = `<p class="why">いちばん痛かったのは、相手の「${text.bands[band ?? 'near']}」の${m.kind === 'big' ? text.buttons.big : text.buttons.normal}「${m.name}」</p>`
    }
    this.show('result', `<h2>${title}<small>${(b.tick / 60).toFixed(0)}秒</small></h2>${why}
      <div class="tallies">${list(t.taken, taken)}${list(t.given, sum(false))}</div>
      <div class="acts"><button data-cmd="menu">${t.menu}</button><button data-cmd="swap">${t.swap}</button><button data-cmd="restart" class="main">${t.again}</button></div>`)
  }
}
