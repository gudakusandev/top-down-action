import type { ButtonName } from '../input/pad.ts'
import text from '../../data/text.json' with { type: 'json' }

/** none: 押しても何も起きない / low: まだ足りない / short: 届かない / alone: いまは相手が居ない / off: 隠す */
export type ButtonState = '' | 'none' | 'low' | 'short' | 'alone' | 'off'
const STATES: ButtonState[] = ['none', 'low', 'short', 'alone', 'off']

/** 右手の4つのボタンの文字と見え方。戦いの間と、歩いている間で、同じ物を使う */
export class Buttons {
  private el: Record<ButtonName, HTMLElement>
  private cache = new Map<ButtonName, string>()

  constructor(el: Record<ButtonName, HTMLElement>) { this.el = el }

  /** 変わったときだけ書き換える。charge: まわりの輪の満ち具合 / kind: 上の小さな文字。空なら、label だけを1行で書く */
  set(name: ButtonName, label: string, state: ButtonState, charge: number, kind: string = text.buttons[name]): void {
    const c = Math.round(Math.min(1, charge) * 40) / 40
    const key = `${label}|${state}|${c}|${kind}`
    if (this.cache.get(name) === key) return
    this.cache.set(name, key)
    const el = this.el[name]
    const move = el.querySelector<HTMLElement>('.move')!
    if (move.textContent !== label) {
      move.textContent = label
      move.classList.toggle('long', label.length > 5)
      this.play(el, 'swap')
    }
    const small = el.querySelector<HTMLElement>('.kind')
    if (small) small.textContent = kind
    // 技の名前を出さないときも、ボタンの種類だけを1行で書く
    el.classList.toggle('plain', !kind || label === kind)
    for (const s of STATES) el.classList.toggle(s, s === state)
    el.style.setProperty('--c', `${c * 360}deg`)
  }

  /** 押しても出なかった */
  deny(name: ButtonName): void { this.play(this.el[name], 'deny') }

  private play(el: HTMLElement, cls: string): void {
    el.classList.remove(cls)
    void el.offsetWidth
    el.classList.add(cls)
  }
}
