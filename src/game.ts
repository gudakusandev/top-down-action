import { Ai } from './sim/ai.ts'
import { Battle, duel } from './sim/battle.ts'
import { loadData } from './sim/data.ts'
import type { Input, SimEvent } from './sim/types.ts'
import { NO_INPUT } from './sim/types.ts'
import { View } from './render/view.ts'
import { Pad } from './input/pad.ts'
import { Sfx } from './audio/sfx.ts'
import { Hud } from './ui/hud.ts'
import { Menu } from './ui/menu.ts'
import { Stage } from './ui/stage.ts'
import { Tuning } from './ui/tuning.ts'

const TICK = 1 / 60
type State = 'menu' | 'play' | 'paused' | 'over'
const el = (id: string): HTMLElement => document.getElementById(id)!

/** 対戦の進行。計算(sim)を1/60秒ずつ進め、起きたことを表示と音に配る */
export class Game {
  data = loadData()
  stage = new Stage(el('stage'))
  view = new View(el('view') as HTMLCanvasElement, this.data)
  pad = new Pad(this.stage, el('pad'), this.data.rules.view.pitchDeg)
  sfx = new Sfx()
  hud = new Hud(el('hud'), this.pad.buttons)
  tuning = new Tuning(el('tuning'), this.data)
  menu = new Menu(el('menu'), this.data)
  battle!: Battle
  state: State = 'menu'
  fps = 60
  private ais: (Ai | null)[] = []
  private acc = 0
  private last = 0
  private endTimer = 0
  private seed = 1

  constructor() {
    this.stage.onResize = () => this.resize()
    this.resize()
    this.sfx.enabled = this.menu.choice.sound
    this.menu.onCommand = (c) => {
      this.sfx.unlock()
      this.sfx.ui()
      if (c === 'start' || c === 'restart') this.start()
      if (c === 'swap') { const m = this.menu.choice; [m.self, m.foe] = [m.foe, m.self]; this.menu.save(); this.start() }
      if (c === 'resume') this.play()
      if (c === 'menu') this.toMenu()
      if (c === 'tune') this.tuning.open()
      if (c === 'sound') this.sfx.enabled = this.menu.choice.sound
    }
    el('pause').addEventListener('click', () => this.pause())
    for (const t of ['pointerdown', 'pointerup', 'touchend']) addEventListener(t, () => this.sfx.unlock(), { capture: true })
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause() })
    this.toMenu()
  }

  private resize(): void {
    this.view.resize(this.stage.width, this.stage.height, devicePixelRatio || 1)
    this.pad.layout()
  }

  private show(playing: boolean): void {
    this.pad.enabled = playing
    this.pad.release()
    for (const id of ['hud', 'pad', 'pause']) el(id).hidden = !playing
  }

  load(b: Battle): void {
    this.battle = b
    this.view.reset(b, 0)
    this.hud.reset(b, 0)
    this.acc = 0
  }

  toMenu(): void {
    this.state = 'menu'
    this.show(false)
    this.demo()
    this.menu.top()
  }

  /** 選ぶ画面の後ろで、AI同士を戦わせておく */
  private demo(): void {
    this.ais = [new Ai(this.data.ai.standard, this.seed++), new Ai(this.data.ai.standard, this.seed++)]
    this.load(duel(this.data, 'test_near', 'test_far'))
    this.endTimer = 0
  }

  start(): void {
    const c = this.menu.choice
    this.seed = (Date.now() % 1e6) + 1
    this.ais = [null, new Ai(this.data.ai[c.level], this.seed)]
    this.load(duel(this.data, c.self, c.foe))
    this.endTimer = 0
    this.play()
  }

  private play(): void {
    this.menu.hide()
    this.show(true)
    this.state = 'play'
  }

  pause(): void {
    if (this.state !== 'play' || this.battle.over) return
    this.state = 'paused'
    this.show(false)
    this.menu.pause(Math.round(this.fps))
  }

  /** 1ティック進める。inputs を渡すと、その入力で動かす(場面の撮影用) */
  tick(inputs?: Input[]): void {
    const b = this.battle
    b.step(inputs ?? b.units.map((u, i) => this.ais[i]?.think(b, u) ?? (this.state === 'play' ? this.pad.take() : NO_INPUT)))
    this.view.onEvents(b, b.events)
    if (this.state !== 'play') return
    this.hud.onEvents(b.events, 0)
    for (const e of b.events) this.sound(e)
  }

  private sound(e: SimEvent): void {
    const b = this.battle
    const me = b.units[0]
    const pan = (id: number): number => (id === 0 ? 0 : (b.units[id].x - me.x) / 260)
    switch (e.type) {
      case 'moveStart': {
        const m = b.move(e.moveId)
        if (m.kind === 'big') this.sfx.charge(pan(e.unit), m.windup / 60, m.aimLock / 60)
        else if (m.shape.type !== 'shot') this.sfx.swing(pan(e.unit))
        break
      }
      case 'active': {
        const m = b.move(e.moveId)
        if (m.kind === 'big') this.sfx.release(pan(e.unit))
        else if (m.shape.type === 'shot') this.sfx.shoot(pan(e.unit))
        break
      }
      case 'hit': this.sfx.hit(pan(e.to), b.move(e.moveId).kind === 'big'); break
      case 'dodge': this.sfx.dodge(pan(e.unit)); break
      case 'evade': if (e.just) this.sfx.just(pan(e.unit)); else this.sfx.evade(pan(e.unit)); break
      case 'denied': if (e.unit === 0) this.sfx.denied(); break
      case 'band': if (e.unit === 0) this.sfx.band(); break
      case 'lock': if (e.unit === 0) this.sfx.lock(); break
      case 'end': this.sfx.end(e.winner === me.team); break
    }
  }

  draw(alpha: number, dt: number): void {
    this.view.render(this.battle, alpha, dt)
    if (this.state !== 'menu') this.hud.update(this.battle, 0, dt, this.view.offscreen(this.battle))
  }

  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000))
    this.last = now
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05
    const running = el('tuning').hidden && (this.state === 'play' || this.state === 'menu' || this.state === 'over')
    if (running) {
      // 決着の瞬間だけ、ゆっくり見せる
      const slow = this.battle.over && this.endTimer < 0.45 ? 0.35 : 1
      this.acc += dt * slow
      let n = 0
      while (this.acc >= TICK && n++ < 6) { this.tick(); this.acc -= TICK }
      if (n > 6) this.acc = 0
      if (this.battle.over) {
        this.endTimer += dt
        if (this.state === 'play' && this.endTimer > 1.3) { this.state = 'over'; this.show(false); this.menu.result(this.battle, 0) }
        if (this.state === 'menu' && this.endTimer > 2) this.demo()
      }
    }
    this.draw(running ? Math.min(1, this.acc / TICK) : 1, running ? dt : 0)
  }

  loop(): void {
    const f = (t: number): void => { this.frame(t); requestAnimationFrame(f) }
    requestAnimationFrame((t) => { this.last = t; requestAnimationFrame(f) })
  }
}
