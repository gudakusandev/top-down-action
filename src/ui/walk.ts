import type { Act, Field } from '../sim/field.ts'
import type { Buttons } from './buttons.ts'
import { emberMark, formMark } from './mark.ts'
import text from '../../data/text.json' with { type: 'json' }

const t = text.walk
/** 通常技のボタンに書く、その場でできること */
const label = (a: Act): string => (a.type === 'lantern' ? (a.lit ? t.open : t.light) : a.type === 'lamp' ? t.light : t[a.type])

/** 庭を歩いている間の画面。いまの体、集めた灯火、手の届く物の名前、短い言葉 */
export class WalkHud {
  private el: HTMLElement
  private buttons: Buttons
  private cache = new Map<HTMLElement, string>()
  private talk: { text: string; cls: string; left: number }[] = []
  private part: Record<'me' | 'purse' | 'spot' | 'say', HTMLElement>

  constructor(el: HTMLElement, buttons: Buttons) {
    this.el = el
    this.buttons = buttons
    const of = (c: string): HTMLElement => el.querySelector(`.${c}`)!
    this.part = { me: of('me'), purse: of('purse'), spot: of('spot'), say: of('say') }
    // 触れると、次の言葉へ送る
    this.part.say.addEventListener('pointerdown', (e) => { e.preventDefault(); this.next() })
  }

  /** 言葉を出す。歩くのは止めない。cls: soft なら、物語ではなく操作の知らせ */
  say(lines: string[], cls = ''): void {
    if (cls) this.talk = this.talk.filter((o) => !o.cls)
    this.talk.push(...lines.map((s) => ({ text: s, cls, left: 1.6 + s.length * 0.11 })))
    this.write()
  }

  hush(): void { this.talk = []; this.write() }

  private next(): void { this.talk.shift(); this.write() }

  private write(): void {
    const now = this.talk[0]
    const { say } = this.part
    say.hidden = !now
    if (!now || say.textContent === now.text) return
    say.className = `say ${now.cls}`
    say.textContent = now.text
    say.classList.remove('rise')
    void say.offsetWidth
    say.classList.add('rise')
  }

  private put(el: HTMLElement, html: string): void {
    if (this.cache.get(el) === html) return
    this.cache.set(el, html)
    el.innerHTML = html
  }

  update(f: Field, dt: number): void {
    const k = this.keeper(f)
    this.put(this.part.me, k)
    this.put(this.part.purse, Object.entries(f.keeper.roster.embers).map(([s, n]) => `<span class="${n ? '' : 'zero'}">${emberMark(s)}<b>${n}</b></span>`).join(''))
    const now = this.talk[0]
    if (now && (now.left -= dt) <= 0) this.next()
    const a = f.phase === 'walk' ? f.act : null
    this.put(this.part.spot, f.phase === 'walk' ? this.name(f, a) : '')
    const need = a && !a.ok && 'need' in a ? `${f.data.species[a.need].name}${t.need}` : ''
    this.buttons.set('normal', a ? label(a) : t.idle, a ? (a.ok ? '' : 'low') : 'none', 1, need)
    this.buttons.set('big', text.buttons.noBig, 'off', 0)
    this.buttons.set('dodge', text.buttons.dodge, '', 1)
    this.buttons.set('lock', t.swap, k.includes('<i') ? '' : 'alone', 1)
  }

  /** 宿っている1体と、乗り換えられる仲間。次に替わる順に並べる */
  private keeper(f: Field): string {
    const { roster } = f.keeper
    const at = roster.party.indexOf(roster.lead)
    const rest = [...roster.party.slice(at + 1), ...roster.party.slice(0, at)]
    return `${formMark(f.data, roster.lead)}<b>${f.data.forms[roster.lead].name}</b>${rest.length ? `<i>${rest.map((id) => formMark(f.data, id)).join('')}</i>` : ''}`
  }

  /** 手の届く物の名前と、越え方のてがかり。何もなければ、始めの案内 */
  private name(f: Field, a: Act | null): string {
    const line = (name: string, more = ''): string => `<b>${name}</b>${more ? `<small>${more.replace(/。(?!$)/g, '。<br>')}</small>` : ''}`
    switch (a?.type) {
      case 'fight': {
        const p = f.preview(a.spot)
        const names = p.foes.length > 1 ? `${t.pack} ${p.foes.length}${text.menu.bodies}` : f.data.forms[p.foes[0]].name
        return `<span class="foe">${p.foes.map((id) => formMark(f.data, id)).join('')}<b>${names}</b></span><small>${text.menu.cost}${p.cost}${p.over ? ` <em>${t.over}</em>` : ''}</small>`
      }
      case 'lantern': return line(a.lantern.name)
      case 'lamp': return line(t.lamp)
      case 'break': return line(a.gate.name, a.ok ? '' : a.gate.hint)
      case 'cross': return line(a.crossing.name, a.ok ? '' : a.crossing.hint)
    }
    const { x, z, lit } = f.progress
    const r = f.form.radius
    const near = f.region.hints.find((h) => r > h.over && Math.hypot(h.x - x, h.z - z) < h.r)
    const dark = f.region.darks.find((d) => x > d.x0 && x < d.x1 && z > d.z0 && z < d.z1 && f.form.main !== 'moon')
    return near ? line('', near.text) : dark?.hint ? line('', dark.hint) : lit.length ? '' : line('', t.first)
  }

  show(on: boolean): void { this.el.hidden = !on }
}
