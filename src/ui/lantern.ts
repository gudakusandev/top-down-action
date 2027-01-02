import type { Field } from '../sim/field.ts'
import type { Lantern } from '../sim/region.ts'
import { type Stat, type Yomori, STATS, derive, price, spareBand } from '../sim/roster.ts'
import type { Band, Kind } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import { gapRange, might } from '../sim/data.ts'
import { embers, fill } from './field.ts'
import { formMark } from './mark.ts'
import { about, formTable, seg } from './parts.ts'
import type { Sheet } from './sheet.ts'
import text from '../../data/text.json' with { type: 'json' }

const t = text.lantern
const names = text.stats as Record<Stat, string>
type Tab = keyof typeof t.tabs

/** 画面を閉じた後にすること */
export interface LanternHooks {
  close(): void
  practice(form: string, level: string): void
  travel(id: string): void
  /** 手元の個体や編成が変わった。made: 新しく生み出した、技を付けた */
  changed(made: boolean): void
}

/** 石灯籠を使う画面。編成、生み出す、調整、練習、移動 */
export class LanternSheet {
  private sheet: Sheet
  private f: Field
  private at: Lantern
  private hooks: LanternHooks
  private tab: Tab = 'party'
  /** 編成と調整で選んでいる個体 */
  private id: string
  /** 生み出す型 */
  private form: string
  foe: string
  level = 'easy'
  /** 付け替える枠。null なら、能力の配分 */
  private slot: [Band, Kind] | null = ['near', 'normal']
  private from: Stat = 'hp'
  private to: Stat = 'power'
  /** 灯火に戻してよいかを確かめているところ */
  private sure = false
  /** できなかった理由や、できたこと */
  private note = ''
  private renamed = false

  constructor(sheet: Sheet, f: Field, hooks: LanternHooks, at: Lantern) {
    this.sheet = sheet
    this.f = f
    this.hooks = hooks
    this.at = at
    this.id = f.keeper.roster.lead
    this.form = this.foe = f.keeper.lead.form
  }

  open(at: Lantern, tab: Tab = this.tab): void {
    this.at = at
    this.tab = tab
    this.id = this.f.keeper.roster.lead
    this.note = ''
    this.sure = false
    this.draw()
  }

  private press(d: DOMStringMap, input: string): void {
    const { f } = this
    const k = f.keeper
    // 書いている途中で描き直すと、文字を入れる欄が閉じてしまう。名前は、次に何かを押したときに反映する
    if (d.act === 'name') { k.rename(this.id, input); this.renamed = true; return }
    if (this.renamed) { this.renamed = false; f.rebuild(this.at.id); this.hooks.changed(false) }
    const wasSure = this.sure
    this.sure = false
    this.note = ''
    /** できなければ理由を出す。できたら、歩く場の体も合わせる */
    const done = (no: string | null, made = false): void => {
      if (no) { this.note = no; return }
      f.rebuild(this.at.id)
      this.hooks.changed(made)
    }
    if (d.set && d.value) {
      if (d.set === 'tab') this.tab = d.value as Tab
      if (d.set === 'level') this.level = d.value
      if (d.set === 'from') { if (this.to === d.value) this.to = this.from; this.from = d.value as Stat }
      if (d.set === 'to') { if (this.from === d.value) this.from = this.to; this.to = d.value as Stat }
    }
    if (d.pick) this.id = d.pick
    if (d.form) { if (this.tab === 'make') this.form = d.form; else this.foe = d.form }
    if (d.slot) this.slot = d.slot === 'share' ? null : d.slot.split(':') as [Band, Kind]
    if (d.move !== undefined && this.slot) done(k.equip(this.id, ...this.slot, d.move || null), d.move !== '')
    switch (d.do) {
      case 'close': this.hooks.close(); return
      case 'join': done(k.join(this.id)); break
      case 'leave': done(k.leave(this.id)); break
      case 'raise': k.raise(this.id); done(null); break
      case 'ride': k.roster.lead = this.id; done(null); break
      case 'melt': {
        if (!wasSure) { this.sure = true; break }
        const no = k.melt(this.id)
        if (!no) this.id = k.roster.lead
        done(no)
        break
      }
      case 'make': {
        const no = k.short(this.form)
        const y = no ? null : k.make(this.form)
        done(no, true)
        if (y) {
          this.id = y.id
          this.note = fill(t.made, k.title(y)) + (k.roster.party.includes(y.id) ? t.joined : t.apart)
        }
        break
      }
      case 'shift': done(k.shift(this.id, this.from, this.to)); break
      case 'unshift': k.unshift(this.id); done(null); break
      case 'practice': this.hooks.practice(this.foe, this.level); return
      case 'travel': this.hooks.travel(d.id!); return
    }
    this.draw()
  }

  private draw(): void {
    const body = { party: () => this.party(), make: () => this.make(), tune: () => this.tune(), practice: () => this.practice(), travel: () => this.travel() }[this.tab]()
    this.sheet.open(`top post ${this.tab}`, `<header><h2>${this.at.name}</h2>${seg('tab', Object.entries(t.tabs), this.tab)}${embers(this.f.keeper.roster.embers)}<button data-do="close">${t.close}</button></header>${body}`, (d, input) => this.press(d, input))
  }

  private title(y: Yomori): string { return this.f.keeper.title(y) }
  /** 1体のボタン */
  private chip(y: Yomori, more = ''): string {
    const k = this.f.keeper
    return `<button data-pick="${y.id}" class="pick ${y.id === this.id ? 'on' : ''}" aria-pressed="${y.id === this.id}">${formMark(this.f.data, y.id)}<span>${this.title(y)}<small>${k.base(y).cost}${more}${y.id === k.roster.lead ? ` ${t.riding}` : ''}</small></span></button>`
  }
  private about(y: Yomori): string { return about(this.f.base, y.form, this.f.keeper.form(y), y.name) }
  private notice(more = ''): string { const s = this.note || more; return s ? `<p class="note">${s}</p>` : '' }

  private party(): string {
    const k = this.f.keeper
    const y = k.get(this.id)
    const inside = k.roster.party.includes(y.id)
    const rest = k.roster.yomori.filter((o) => !k.roster.party.includes(o.id))
    const no = inside ? null : k.cannotJoin(y.id)
    return `<div class="board"><div class="left">
        <div class="line"><span class="label"><b>${t.party}</b> ${t.order}</span><span class="sum"><b>${k.weight}</b> / ${this.f.growth.limit}</span></div>
        <div class="herds">${k.party.map((o) => this.chip(o)).join('')}</div>
        ${rest.length ? `<span class="label">${t.herd}</span><div class="herds herd" data-scroll>${rest.map((o) => this.chip(o)).join('')}</div>` : ''}</div>
      <div class="side">${this.about(y)}<p class="count">${t.fights} ${y.fights}</p>${this.notice(no ?? '')}
        <div class="acts">${inside
      ? `${k.roster.party[0] !== y.id ? `<button data-do="raise">${t.raise}</button>` : ''}${k.roster.lead !== y.id ? `<button data-do="ride">${t.ride}</button>` : ''}<button data-do="leave" ${k.roster.party.length < 2 ? 'disabled' : ''}>${t.leave}</button>`
      : `<button data-do="join" class="main" ${no ? 'disabled' : ''}>${t.join}</button>`}
          <button data-do="melt" class="${this.sure ? 'sure' : ''}" ${k.roster.yomori.length < 2 || (inside && k.roster.party.length < 2) ? 'disabled' : ''}>${this.sure ? t.really : t.melt}</button></div></div></div>`
  }

  private make(): string {
    const { base, growth, keeper: k } = this.f
    const no = k.short(this.form)
    return `<div class="board">${formTable(base, this.form, (id) => {
      const own = k.roster.yomori.filter((y) => y.form === id).length
      return { attr: `data-form="${id}" class="cell ${id === this.form ? 'self' : ''} ${k.short(id) ? 'dim' : ''}" aria-pressed="${id === this.form}"`, tag: own ? `<b class="own">${own}${text.menu.bodies}</b>` : '' }
    })}<div class="side">${about(base, this.form)}${this.notice(no ?? '')}
      <div class="acts"><span class="label">${t.price}</span>${embers(price(growth, base.forms[this.form]), '', k.roster.embers)}<button data-do="make" class="main" ${no ? 'disabled' : ''}>${t.make}</button></div></div></div>`
  }

  private tune(): string {
    const k = this.f.keeper
    const y = k.get(this.id)
    const f = k.form(y)
    const base = k.base(y)
    const { moves } = this.f.data
    const cell = (band: Band, kind: Kind): string => {
      const own = f.moves[band][kind]
      const fixed = kind === 'big' && band !== spareBand(base)
      const now = this.slot?.[0] === band && this.slot[1] === kind
      const changed = own !== base.moves[band][kind]
      return `<button data-slot="${band}:${kind}" class="${now ? 'on' : ''} ${changed ? 'changed' : ''}" ${fixed ? 'disabled' : ''} aria-pressed="${now}">${own ? moves[own].name : text.menu.noBig}${fixed && own ? `<small>${t.fixed}</small>` : ''}</button>`
    }
    const share = STATS.filter((s) => y.shift[s]).map((s) => `${names[s]}${y.shift[s] > 0 ? '+' : '−'}${Math.abs(y.shift[s])}%`).join(' ')
    return `<div class="herds yomori" data-scroll>${k.roster.yomori.map((o) => this.chip(o)).join('')}</div>
      <div class="board"><div class="left">
        <label class="line"><span class="label">${t.name}</span><input data-act="name" value="${y.name}" maxlength="${this.f.growth.nameLength}" placeholder="${base.name}" autocomplete="off" enterkeyhint="done"></label>
        <div class="line"><span class="label">${t.swaps}</span><span class="sum"><b>${y.swaps.length}</b> / ${this.f.growth.swaps}</span></div>
        <div class="slotgrid">${BANDS.map((b) => `<i>${text.bands[b]}</i>${cell(b, 'normal')}${cell(b, 'big')}`).join('')}</div>
        <button data-slot="share" class="share ${this.slot ? '' : 'on'}" aria-pressed="${!this.slot}">${t.share}<small>${share || t.bare}</small></button></div>
      <div class="side">${this.slot ? this.choose(y, ...this.slot) : this.balance(y)}</div></div>`
  }

  /** その枠に付けられる技の一覧 */
  private choose(y: Yomori, band: Band, kind: Kind): string {
    const k = this.f.keeper
    const { moves } = this.f.data
    const base = k.base(y)
    const own = base.moves[band][kind]
    const now = k.form(y).moves[band][kind]
    const line = (id: string | null, back: boolean): string => {
      const m = id ? moves[id] : null
      // この体が出したときの威力。付け替えた技には、型の威力の高さが乗らない
      const hits = m ? m.power * (m.times ?? 1) * might(derive(this.f.data, base, back ? [] : [{ band, kind, move: id! }], y.shift), id!) : 0
      const facts = m ? `${m.power ? `${t.power}${Math.round(hits)} ` : ''}${t.reach}${Math.round(gapRange(m, base.radius).max)}${m.cost ? ` ${t.cost}${m.cost}` : ''}` : ''
      return `<button data-move="${back ? '' : id}" class="${now === id ? 'on' : ''}" aria-pressed="${now === id}"><b>${m ? m.name : text.menu.noBig}</b><small>${back ? `${t.origin} ` : ''}${facts}</small></button>`
    }
    const list = k.choices(y, band, kind)
    return `<p class="label">${text.bands[band]}・${text.buttons[kind]}</p><div class="list" data-scroll>${line(own, true)}${list.map((id) => line(id, false)).join('')}</div>${this.notice(list.length ? '' : t.none)}`
  }

  private balance(y: Yomori): string {
    const k = this.f.keeper
    const f = k.form(y)
    const opts = STATS.map((s): [string, string] => [s, names[s]])
    const show: Record<Stat, string> = { hp: f.stats.hp.toFixed(0), speed: f.stats.speed.toFixed(0), power: f.stats.power.toFixed(2), regen: f.stats.regen.toFixed(1) }
    return `<ul class="stats">${STATS.map((s) => `<li class="${y.shift[s] ? 'changed' : ''}">${names[s]}<b>${show[s]}</b><small>${y.shift[s] ? `${y.shift[s] > 0 ? '+' : '−'}${Math.abs(y.shift[s])}%` : ''}</small></li>`).join('')}</ul>
      <p class="label">${t.less}</p>${seg('from', opts, this.from)}<p class="label">${t.more}</p>${seg('to', opts, this.to)}
      ${this.notice()}<div class="acts"><button data-do="unshift">${t.reset}</button><button data-do="shift" class="main">${t.move}</button></div>`
  }

  private practice(): string {
    const { base } = this.f
    return `<div class="board">${formTable(base, this.foe, (id) => ({ attr: `data-form="${id}" class="cell ${id === this.foe ? 'foe' : ''}" aria-pressed="${id === this.foe}"`, tag: '' }))}
      <div class="side">${about(base, this.foe)}<div class="drill"><p class="label">${t.level}</p>${seg('level', Object.entries(t.levels), this.level)}<div class="acts"><small>${t.practiceNote}</small><button data-do="practice" class="main">${t.practice}</button></div></div></div></div>`
  }

  private travel(): string {
    const { lit } = this.f.progress
    return `<div class="ways"><p class="label">${t.travel}</p>${this.f.region.lanterns.map((l) => {
      const here = l.id === this.at.id
      const on = lit.includes(l.id)
      return `<button data-do="travel" data-id="${l.id}" ${here || !on ? 'disabled' : ''}>${on ? l.name : '？'}<small>${here ? t.here : on ? '' : t.dark}</small></button>`
    }).join('')}</div>`
  }
}
