import type { Battle } from '../sim/battle.ts'
import type { SimEvent, Unit } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import text from '../../data/text.json' with { type: 'json' }
import type { ButtonName } from '../input/pad.ts'

const $ = (root: ParentNode, sel: string): HTMLElement => root.querySelector(sel)!

interface Panel { name: HTMLElement; hp: HTMLElement; lag: HTMLElement; energy: HTMLElement; bands: HTMLElement[]; lagValue: number }

/** 体力の棒を、明るいままにしておく残り(割合) */
const LOW_HP = 0.3

/** 体力と気力の棒、ボタンの文字。いま出る技は、押すボタンそのものに書く */
export class Hud {
  private self: Panel
  private foe: Panel
  private buttons: Record<ButtonName, HTMLElement>
  private arrow: HTMLElement
  private cache = new Map<HTMLElement, string>()

  constructor(root: HTMLElement, buttons: Record<ButtonName, HTMLElement>) {
    this.buttons = buttons
    this.arrow = $(root, '.arrow')
    const panel = (sel: string): Panel => {
      const el = $(root, sel)
      return {
        name: $(el, '.name'), hp: $(el, '.hp i'), lag: $(el, '.hp b'), energy: $(el, '.en i'),
        bands: [...el.querySelectorAll<HTMLElement>('.bands span')], lagValue: 1,
      }
    }
    this.self = panel('.self')
    this.foe = panel('.foe')
    $(buttons.dodge, '.move').textContent = text.buttons.dodge
    $(buttons.lock, '.move').textContent = text.buttons.lock
  }

  reset(b: Battle, selfId: number): void {
    const u = b.units[selfId]
    const t = b.units.find((o) => o.team !== u.team)!
    for (const [p, x] of [[this.self, u], [this.foe, t]] as const) {
      p.name.textContent = b.form(x).name
      p.lagValue = 1
      p.bands.forEach((el, i) => {
        el.textContent = text.bands[BANDS[i]]
        el.classList.toggle('best', BANDS[i] === b.form(x).best)
        el.classList.toggle('worst', BANDS[i] === b.form(x).worst)
      })
    }
  }

  /** 変わったときだけ書き換える */
  private put(el: HTMLElement, v: string, apply: (v: string) => void): void {
    if (this.cache.get(el) === v) return
    this.cache.set(el, v)
    apply(v)
  }

  private panel(b: Battle, p: Panel, u: Unit, dt: number): void {
    const hp = u.hp / b.form(u).stats.hp
    p.lagValue = Math.max(hp, p.lagValue - dt * 0.55)
    this.put(p.hp, hp.toFixed(3), (v) => { p.hp.style.transform = `scaleX(${v})` })
    // ふだんは暗く、減っている間と残りが少ないときだけ元の明るさにする。見たいときに目に入るように
    this.put(p.hp.parentElement!, String(p.lagValue > hp + 0.004 || hp < LOW_HP), (v) => p.hp.parentElement!.classList.toggle('live', v === 'true'))
    this.put(p.lag, p.lagValue.toFixed(3), (v) => { p.lag.style.transform = `scaleX(${v})` })
    this.put(p.energy, (u.energy / b.data.rules.energy.max).toFixed(3), (v) => { p.energy.style.transform = `scaleX(${v})` })
    this.put(p.energy.parentElement!, String(u.engaged), (v) => p.energy.parentElement!.classList.toggle('stopped', v === 'false'))
    p.bands.forEach((el, i) => this.put(el, String(BANDS[i] === u.band), (v) => el.classList.toggle('now', v === 'true')))
  }

  update(b: Battle, selfId: number, dt: number, arrow: { x: number; y: number; angle: number } | null): void {
    const u = b.units[selfId]
    const t = b.units[u.targetId] ?? b.units.find((o) => o.team !== u.team)!
    this.panel(b, this.self, u, dt)
    this.panel(b, this.foe, t, dt)
    const now = b.currentMoves(u)
    this.button('normal', b.move(now.normal).name, '', 1)
    if (!now.big) this.button('big', text.buttons.noBig, 'none', 0)
    else {
      const m = b.move(now.big)
      this.button('big', m.name, u.energy < m.cost ? 'low' : b.bigReaches(u) ? '' : 'short', u.energy / m.cost)
    }
    const cost = b.data.rules.dodge.cost
    // 相手が1体のときは、狙いを替えても変わらないので薄くする。位置と意味は変えない
    const alone = b.enemies(u).length < 2
    this.put(this.buttons.lock, String(alone), () => this.buttons.lock.classList.toggle('alone', alone))
    this.button('dodge', text.buttons.dodge, u.energy >= cost ? '' : 'low', u.energy / cost)
    this.put(this.arrow, arrow ? `${arrow.x.toFixed(0)},${arrow.y.toFixed(0)},${arrow.angle.toFixed(2)}` : '', () => {
      this.arrow.style.display = arrow ? 'block' : 'none'
      if (arrow) this.arrow.style.transform = `translate(${arrow.x}px, ${arrow.y}px) rotate(${arrow.angle}rad)`
    })
  }

  private button(name: ButtonName, label: string, state: string, charge: number): void {
    const el = this.buttons[name]
    const c = Math.round(Math.min(1, charge) * 40) / 40
    this.put(el, `${label}|${state}|${c}`, () => {
      const move = $(el, '.move')
      if (move.textContent !== label) {
        move.textContent = label
        move.classList.toggle('long', label.length > 5)
        el.classList.remove('swap')
        void el.offsetWidth
        el.classList.add('swap')
      }
      el.classList.toggle('none', state === 'none')
      el.classList.toggle('low', state === 'low')
      el.classList.toggle('short', state === 'short')
      el.style.setProperty('--c', `${c * 360}deg`)
    })
  }

  onEvents(events: SimEvent[], selfId: number): void {
    for (const e of events) {
      if (e.type !== 'denied' || e.unit !== selfId) continue
      const el = this.buttons[e.button]
      el.classList.remove('deny')
      void el.offsetWidth
      el.classList.add('deny')
    }
  }
}
