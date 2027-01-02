import type { Battle } from '../sim/battle.ts'
import type { GameData, SimEvent, Unit } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import text from '../../data/text.json' with { type: 'json' }
import type { ButtonName } from '../input/pad.ts'
import type { Arrow } from '../render/view.ts'
import { formMark } from './mark.ts'

const $ = (root: ParentNode, sel: string): HTMLElement => root.querySelector(sel)!

interface Panel { name: HTMLElement; hp: HTMLElement; lag: HTMLElement; energy: HTMLElement; bands: HTMLElement[]; rest: HTMLElement; lagValue: number; unit: number }

/** 体力の棒を、明るいままにしておく残り(割合) */
const LOW_HP = 0.3
/** 次の1体の名前を出しておく時間(秒) */
const CALL_TIME = 1.5

const cost = (data: GameData, id: string): number => data.forms[id].cost

/** 体力と気力の棒、ボタンの文字。いま出る技は、押すボタンそのものに書く */
export class Hud {
  private self: Panel
  private foe: Panel
  private buttons: Record<ButtonName, HTMLElement>
  private arrows: HTMLElement[]
  private call: HTMLElement
  private callLeft = 0
  private cache = new Map<HTMLElement, string>()
  /** 見分けの試験。型の名前と、技の名前を出さない */
  private bare = false

  constructor(root: HTMLElement, buttons: Record<ButtonName, HTMLElement>) {
    this.buttons = buttons
    this.arrows = [...root.querySelectorAll<HTMLElement>('.arrow')]
    this.call = $(root, '.call')
    const panel = (sel: string): Panel => {
      const el = $(root, sel)
      return {
        name: $(el, '.name'), hp: $(el, '.hp i'), lag: $(el, '.hp b'), energy: $(el, '.en i'),
        bands: [...el.querySelectorAll<HTMLElement>('.bands span')], rest: $(el, '.rest'), lagValue: 1, unit: -1,
      }
    }
    this.self = panel('.self')
    this.foe = panel('.foe')
    $(buttons.dodge, '.move').textContent = text.buttons.dodge
    $(buttons.lock, '.move').textContent = text.buttons.lock
  }

  reset(bare: boolean): void {
    this.bare = bare
    this.self.unit = this.foe.unit = -1
    this.callLeft = 0
    this.call.hidden = true
  }

  /** 棒が表す個体が替わったとき。減り方の跡は引き継がない */
  private assign(b: Battle, p: Panel, x: Unit): void {
    p.unit = x.id
    p.name.textContent = this.bare ? text.buttons.hidden : b.form(x).name
    p.lagValue = x.hp / x.maxHp
    p.bands.forEach((el, i) => {
      el.textContent = text.bands[BANDS[i]]
      el.classList.toggle('best', BANDS[i] === b.form(x).best)
      el.classList.toggle('worst', BANDS[i] === b.form(x).worst)
    })
  }

  /** 残りの個体の印。自分の控えは出る順、相手の控えは順番が分からないように重い順 */
  private rest(b: Battle, p: Panel, shown: Unit, ours: boolean): void {
    const field = b.units.filter((u) => u.team === shown.team && u !== shown && u.hp > 0).map((u) => u.formId)
    const back = [...b.reserves[shown.team]]
    if (!ours) back.sort((x, y) => cost(b.data, y) - cost(b.data, x) || x.localeCompare(y))
    this.put(p.rest, `${field.join()}|${back.join()}`, () => {
      p.rest.innerHTML = [...field.map((id) => formMark(b.data, id, 'out')), ...back.map((id) => formMark(b.data, id))].join('')
    })
  }

  /** 変わったときだけ書き換える */
  private put(el: HTMLElement, v: string, apply: (v: string) => void): void {
    if (this.cache.get(el) === v) return
    this.cache.set(el, v)
    apply(v)
  }

  private panel(b: Battle, p: Panel, u: Unit, dt: number): void {
    if (p.unit !== u.id) this.assign(b, p, u)
    const hp = u.hp / u.maxHp
    p.lagValue = Math.max(hp, p.lagValue - dt * 0.55)
    this.put(p.hp, hp.toFixed(3), (v) => { p.hp.style.transform = `scaleX(${v})` })
    // ふだんは暗く、減っている間と残りが少ないときだけ元の明るさにする。見たいときに目に入るように
    this.put(p.hp.parentElement!, String(p.lagValue > hp + 0.004 || hp < LOW_HP), (v) => p.hp.parentElement!.classList.toggle('live', v === 'true'))
    this.put(p.lag, p.lagValue.toFixed(3), (v) => { p.lag.style.transform = `scaleX(${v})` })
    this.put(p.energy, (u.energy / b.data.rules.energy.max).toFixed(3), (v) => { p.energy.style.transform = `scaleX(${v})` })
    this.put(p.energy.parentElement!, String(u.engaged), (v) => p.energy.parentElement!.classList.toggle('stopped', v === 'false'))
    p.bands.forEach((el, i) => this.put(el, String(BANDS[i] === u.band), (v) => el.classList.toggle('now', v === 'true')))
  }

  update(b: Battle, team: number, dt: number, arrows: Arrow[]): void {
    const u = b.lead(team)
    // 自分が倒れて次が出るまでは、倒れる前に狙っていた相手を映し続ける
    const t = (u.hp > 0 ? b.target(u) : b.units[u.targetId]) ?? b.lead(1 - team)
    this.panel(b, this.self, u, dt)
    this.panel(b, this.foe, t, dt)
    this.rest(b, this.self, u, true)
    this.rest(b, this.foe, t, false)
    if (this.callLeft > 0 && (this.callLeft -= dt) <= 0) this.call.hidden = true
    const now = b.currentMoves(u)
    const name = (kind: 'normal' | 'big', id: string): string => (this.bare ? text.buttons[kind] : b.move(id).name)
    this.button('normal', name('normal', now.normal), '', 1)
    if (!now.big) this.button('big', text.buttons.noBig, 'none', 0)
    else {
      const m = b.move(now.big)
      // 縛られている間は、体ごと動く大技も出せない
      if (b.rooted(u, m)) this.button('big', text.buttons.held, 'none', 0)
      else this.button('big', name('big', now.big), u.energy < m.cost ? 'low' : b.bigReaches(u) ? '' : 'short', u.energy / m.cost)
    }
    const cost = b.dodgeOf(u).cost
    // 相手が1体のときは、狙いを替えても変わらないので薄くする。位置と意味は変えない
    const alone = b.enemies(u).length < 2
    this.put(this.buttons.lock, String(alone), () => this.buttons.lock.classList.toggle('alone', alone))
    // 縛られると、歩くことも避けることもできない。押す前に、いちばん先に頼るボタンで分かるようにする
    if (u.held > 0) this.button('dodge', text.buttons.held, 'none', 0)
    else this.button('dodge', text.buttons.dodge, u.energy >= cost ? '' : 'low', u.energy / cost)
    this.arrows.forEach((el, i) => {
      const a = arrows[i]
      this.put(el, a ? `${a.x.toFixed(0)},${a.y.toFixed(0)},${a.angle.toFixed(2)},${a.danger}` : '', () => {
        el.style.display = a ? 'block' : 'none'
        if (!a) return
        // 上の端では、体力の棒と一時停止ボタンの下に出す
        el.style.transform = `translate(${a.x}px, max(${a.y}px, calc(68px * var(--k)))) rotate(${a.angle}rad)`
        el.classList.toggle('danger', a.danger)
      })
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
      // 技の名前を出さないときは、ボタンの種類だけを1行で書く
      el.classList.toggle('plain', label === text.buttons[name])
      el.classList.toggle('none', state === 'none')
      el.classList.toggle('low', state === 'low')
      el.classList.toggle('short', state === 'short')
      el.style.setProperty('--c', `${c * 360}deg`)
    })
  }

  onEvents(b: Battle, events: SimEvent[], team: number): void {
    for (const e of events) {
      if (e.type === 'enter') {
        const u = b.units[e.unit]
        const ours = u.team === team
        // 同時に出たときは、相手の方を見せる
        if (ours && this.callLeft >= CALL_TIME) continue
        this.call.textContent = `${ours ? text.call.self : text.call.foe} ${b.form(u).name}`
        this.call.className = `call ${ours ? 'self' : 'foe'}`
        this.call.hidden = false
        this.callLeft = CALL_TIME
      }
      if (e.type !== 'denied' || e.unit !== b.lead(team).id) continue
      const el = this.buttons[e.button]
      el.classList.remove('deny')
      void el.offsetWidth
      el.classList.add('deny')
    }
  }
}
