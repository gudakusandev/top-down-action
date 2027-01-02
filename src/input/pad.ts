import type { Input } from '../sim/types.ts'
import type { Stage } from '../ui/stage.ts'

export type ButtonName = 'normal' | 'big' | 'dodge' | 'lock'

/** ボタンの中心(右下の角から)と半径。親指の付け根を中心に弧に並べる */
export const BUTTONS: Record<ButtonName, { x: number; y: number; r: number }> = {
  normal: { x: 76, y: 80, r: 46 },
  big: { x: 66, y: 186, r: 42 },
  dodge: { x: 176, y: 58, r: 37 },
  lock: { x: 160, y: 150, r: 28 },
}
const STICK_RADIUS = 46
const DEAD = 0.16

/** 画面の左は触れた所が中心になるスティック、右は4つのボタン */
export class Pad {
  enabled = false
  onPress: (b: ButtonName) => void = () => {}
  private stage: Stage
  private el: HTMLElement
  private base: HTMLElement
  private knob: HTMLElement
  private foreshorten: number
  private stick: { id: number; x: number; y: number } | null = null
  private sx = 0
  private sy = 0
  private held = new Map<number, ButtonName>()
  private pressed: Record<ButtonName, boolean> = { normal: false, big: false, dodge: false, lock: false }
  private keys = new Set<string>()
  buttons = {} as Record<ButtonName, HTMLElement>

  constructor(stage: Stage, el: HTMLElement, pitchDeg: number) {
    this.stage = stage
    this.el = el
    this.foreshorten = Math.sin((pitchDeg * Math.PI) / 180)
    this.base = el.querySelector('.stick')!
    this.knob = el.querySelector('.knob')!
    for (const name of Object.keys(BUTTONS) as ButtonName[]) this.buttons[name] = el.querySelector(`.btn-${name}`)!
    el.addEventListener('pointerdown', (e) => this.down(e))
    el.addEventListener('pointermove', (e) => this.move(e))
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(t, (e) => this.up(e))
    addEventListener('keydown', (e) => this.key(e, true))
    addEventListener('keyup', (e) => this.key(e, false))
    addEventListener('blur', () => this.release())
    this.layout()
  }

  layout(): void {
    const k = this.stage.scale
    for (const [name, b] of Object.entries(BUTTONS)) {
      const s = this.buttons[name as ButtonName].style
      s.width = s.height = `${b.r * 2 * k}px`
      s.right = `${(b.x - b.r) * k}px`
      s.bottom = `${(b.y - b.r) * k}px`
    }
    this.release()
  }

  release(): void {
    this.stick = null
    this.sx = this.sy = 0
    this.held.clear()
    this.keys.clear()
    for (const n of Object.keys(BUTTONS) as ButtonName[]) { this.pressed[n] = false; this.buttons[n].classList.remove('down') }
    this.drawStick()
  }

  private hitButton(x: number, y: number): ButtonName | null {
    const k = this.stage.scale
    let best: ButtonName | null = null
    let top = 1.4
    for (const [name, b] of Object.entries(BUTTONS)) {
      const d = Math.hypot(x - (this.stage.width - b.x * k), y - (this.stage.height - b.y * k)) / (b.r * k)
      if (d < top) { top = d; best = name as ButtonName }
    }
    return best
  }

  private press(b: ButtonName): void {
    this.pressed[b] = true
    this.onPress(b)
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return
    e.preventDefault()
    try { this.el.setPointerCapture(e.pointerId) } catch { /* 離した直後など。無視してよい */ }
    const p = this.stage.toLocal(e.clientX, e.clientY)
    const b = this.hitButton(p.x, p.y)
    if (b) {
      this.held.set(e.pointerId, b)
      this.buttons[b].classList.add('down')
      this.press(b)
    } else if (!this.stick && p.x < this.stage.width * 0.5) {
      this.stick = { id: e.pointerId, x: p.x, y: p.y }
      this.drawStick()
    }
  }

  private move(e: PointerEvent): void {
    if (this.stick?.id !== e.pointerId) return
    const p = this.stage.toLocal(e.clientX, e.clientY)
    const r = STICK_RADIUS * this.stage.scale
    let dx = p.x - this.stick.x
    let dy = p.y - this.stick.y
    const d = Math.hypot(dx, dy)
    // 行き過ぎた分だけ中心がついてくる。切り返しが遅れないように
    if (d > r) {
      this.stick.x += dx * (1 - r / d)
      this.stick.y += dy * (1 - r / d)
      dx *= r / d
      dy *= r / d
    }
    this.sx = dx / r
    this.sy = dy / r
    this.drawStick()
  }

  private up(e: PointerEvent): void {
    if (this.stick?.id === e.pointerId) { this.stick = null; this.sx = this.sy = 0; this.drawStick() }
    const b = this.held.get(e.pointerId)
    if (!b) return
    this.held.delete(e.pointerId)
    if (![...this.held.values()].includes(b)) this.buttons[b].classList.remove('down')
  }

  private drawStick(): void {
    const on = this.stick !== null
    this.base.classList.toggle('on', on)
    const k = this.stage.scale
    const x = this.stick?.x ?? 104 * k
    const y = this.stick?.y ?? this.stage.height - 92 * k
    const r = STICK_RADIUS * k
    this.base.style.transform = `translate(${x}px, ${y}px)`
    this.knob.style.transform = `translate(${this.sx * r}px, ${this.sy * r}px)`
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.enabled || e.repeat || ['TEXTAREA', 'INPUT'].includes((e.target as HTMLElement).tagName)) return
    const map: Record<string, ButtonName> = { KeyJ: 'normal', KeyK: 'big', KeyL: 'dodge', KeyI: 'lock' }
    const b = map[e.code]
    if (b) { if (down) this.press(b); this.buttons[b].classList.toggle('down', down); return }
    if (down) this.keys.add(e.code)
    else this.keys.delete(e.code)
  }

  /** 1ティック分の入力を取り出す。押した印はここで消える */
  take(): Input {
    const has = (a: string, b: string): number => (this.keys.has(a) || this.keys.has(b) ? 1 : 0)
    let x = this.sx + has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft')
    let y = this.sy + has('KeyS', 'ArrowDown') - has('KeyW', 'ArrowUp')
    const mag = Math.min(1, Math.hypot(x, y))
    if (mag < DEAD) x = y = 0
    // 画面では奥行きが縮んで見えるので、指の向きと体の進む向きが画面上で一致するように直す
    y /= this.foreshorten
    const len = Math.hypot(x, y)
    const s = len > 0 ? Math.min(1, (mag - DEAD) / (0.8 - DEAD)) / len : 0
    const out: Input = { mx: x * s, mz: y * s, ...this.pressed }
    this.pressed = { normal: false, big: false, dodge: false, lock: false }
    return out
  }
}
