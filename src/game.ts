import { Ai } from './sim/ai.ts'
import { Battle } from './sim/battle.ts'
import { Field, fresh } from './sim/field.ts'
import { loadRegion } from './sim/region.ts'
import { loadGrowth } from './sim/roster.ts'
import { Crew } from './sim/squad.ts'
import { makeRng } from './sim/math.ts'
import { duel, randomTeam, shuffled, swarmBattle, teamBattle } from './sim/teams.ts'
import { loadData } from './sim/data.ts'
import type { Input, SimEvent, Unit } from './sim/types.ts'
import { NO_INPUT } from './sim/types.ts'
import { View } from './render/view.ts'
import { PALETTE, makeLook } from './render/look/index.ts'
import { Pad } from './input/pad.ts'
import { Sfx } from './audio/sfx.ts'
import { Hud } from './ui/hud.ts'
import { Menu } from './ui/menu.ts'
import { Stage } from './ui/stage.ts'
import { Tuning } from './ui/tuning.ts'

const TICK = 1 / 60
/** 遊ぶ人の側 */
const MINE = 0
type State = 'menu' | 'play' | 'paused' | 'over'
const el = (id: string): HTMLElement => document.getElementById(id)!

/** 対戦の進行。計算(sim)を1/60秒ずつ進め、起きたことを表示と音に配る */
export class Game {
  data = loadData()
  stage = new Stage(el('stage'))
  pad = new Pad(this.stage, el('pad'), this.data.rules.view.pitchDeg)
  sfx = new Sfx()
  hud = new Hud(el('hud'), this.pad.buttons)
  tuning = new Tuning(el('tuning'), this.data)
  menu = new Menu(el('menu'), this.data)
  view = new View(el('view') as HTMLCanvasElement, this.data, makeLook())
  battle!: Battle
  field: Field | null = null
  state: State = 'menu'
  fps = 60
  /** AIが動かす側。遊ぶ人の側は入れない */
  private crews: Crew[] = []
  private acc = 0
  private last = 0
  private endTimer = 0
  private seed = 1
  /** 見分けの試験で、いま戦っている2体 */
  private pair: [string, string] | null = null

  constructor() {
    this.paint()
    this.stage.onResize = () => this.resize()
    this.resize()
    this.sfx.enabled = this.menu.choice.sound
    this.menu.onCommand = (c) => {
      this.sfx.unlock()
      this.sfx.ui()
      if (c === 'start') { this.pair = null; this.start() }
      // 試験の途中で「はじめから」なら、同じ2体でやり直す
      if (c === 'restart') this.start()
      if (c === 'swap') { const m = this.menu.choice; [m.self, m.foe] = [m.foe, m.self]; this.menu.save(); this.start() }
      if (c === 'resume') this.play()
      if (c === 'menu') this.toMenu()
      if (c === 'tune') this.tuning.open()
      if (c === 'sound') this.sfx.enabled = this.menu.choice.sound
    }
    this.tuning.onClose = () => { if (this.state === 'menu') this.menu.top() }
    el('pause').addEventListener('click', () => this.pause())
    for (const t of ['pointerdown', 'pointerup', 'touchend']) addEventListener(t, () => this.sfx.unlock(), { capture: true })
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause() })
    this.toMenu()
  }

  private resize(): void {
    this.view.resize(this.stage.width, this.stage.height, devicePixelRatio || 1)
    this.pad.layout()
  }

  /** 文字やボタンの色を、戦場の色に合わせる */
  private paint(): void {
    const p = PALETTE
    const s = this.stage.root.style
    const rgb = (hex: string): string => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ')
    for (const [k, v] of Object.entries({ ink: p.ground[0], panel: p.ground[1], button: p.ground[3], line: p.ground[5], text: p.text, soft: p.species.stone[3], ally: p.ally, enemy: p.enemy, danger: p.danger, 'ink-rgb': rgb(p.ground[0]), 'panel-rgb': rgb(p.ground[1]), 'text-rgb': rgb(p.text) })) s.setProperty(`--${k}`, v)
  }

  private show(playing: boolean): void {
    this.pad.enabled = playing
    this.pad.release()
    for (const id of ['hud', 'pad', 'pause']) el(id).hidden = !playing
  }

  /** bare: 見分けの試験。型の名前と色と飾りを隠す */
  load(b: Battle, bare = false): void {
    this.battle = b
    this.view.bare = bare
    this.view.reset(b, MINE)
    this.hud.reset(bare)
    this.acc = 0
  }

  /** 決めた場所から歩き始める(場面の撮影用) */
  visit(at: { x: number; z: number; form?: string; lit: string[]; gone: string[] }): Field {
    const region = loadRegion()
    const p = fresh(this.data, region)
    Object.assign(p, { x: at.x, z: at.z, lit: at.lit, gone: at.gone })
    if (at.form) p.roster.yomori[0].form = at.form
    const f = this.field = new Field(this.data, loadGrowth(), region, p)
    this.battle = f.battle
    this.view.roam(f)
    this.state = 'play'
    this.menu.hide()
    return f
  }

  tickField(input: Input): void {
    const f = this.field!
    f.step(input)
    this.battle = f.battle
    this.view.onEvents(f.battle, f.battle.events)
  }

  toMenu(): void {
    this.state = 'menu'
    this.show(false)
    this.demo()
    this.menu.top()
  }

  /** 選ぶ画面の後ろで、AI同士を戦わせておく */
  private demo(): void {
    const rng = makeRng((Date.now() % 1e6) + this.seed++)
    const limit = this.data.rules.team.limits[0]
    this.crews = [this.crew(0, 'standard'), this.crew(1, 'standard')]
    this.load(teamBattle(this.data, randomTeam(this.data, limit, rng), randomTeam(this.data, limit, rng)))
    this.endTimer = 0
  }

  private crew(team: number, level: string): Crew {
    const seed = this.seed
    return new Crew(team, (u: Unit) => new Ai(this.data.ai[level], seed * 2 + team + u.slot * 1_000_003))
  }

  start(): void {
    this.menu.fit()
    const c = this.menu.choice
    if (c.mode !== 'duel' && !c.team.length) { this.toMenu(); return }
    const d = this.data
    this.seed = (Date.now() % 1e6) + 1
    this.crews = [this.crew(1 - MINE, c.level)]
    const { trial } = this.menu
    const [self, foe] = trial ? this.pair ??= this.menu.draw() : [c.self, c.foe]
    // 相手が出す順は、始めるたびに決める。選ぶ画面では分からない
    this.load(c.mode === 'duel' ? duel(d, self, foe)
      : c.mode === 'team' ? teamBattle(d, c.team, shuffled(c.foes, makeRng(this.seed)))
        : swarmBattle(d, c.team, d.rules.swarm.packs[c.pack].team), trial)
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
    b.step(inputs ?? this.inputs())
    this.view.onEvents(b, b.events)
    if (this.state !== 'play') return
    this.hud.onEvents(b, b.events, MINE)
    for (const e of b.events) this.sound(e)
  }

  private inputs(): Input[] {
    const b = this.battle
    const out: Input[] = b.units.map(() => NO_INPUT)
    for (const c of this.crews) c.think(b, out)
    if (this.state === 'play') out[b.lead(MINE).id] = this.pad.take()
    return out
  }

  private sound(e: SimEvent): void {
    const b = this.battle
    const me = b.lead(MINE)
    const at = (x: number): number => (x - me.x) / 260
    const pan = (id: number): number => (id === me.id ? 0 : at(b.units[id].x))
    switch (e.type) {
      case 'moveStart': {
        const m = b.move(e.moveId)
        if (m.kind === 'big') this.sfx.charge(pan(e.unit), m)
        else if (m.shape.type !== 'shot') {
          const a = b.units[e.unit].action
          this.sfx.swing(pan(e.unit), a.type === 'move' && b.isFaint(a.serial))
        }
        break
      }
      case 'active': {
        const m = b.move(e.moveId)
        if (m.kind === 'big') this.sfx.release(pan(e.unit), m)
        else if (m.shape.type === 'shot') this.sfx.shoot(pan(e.unit), e.faint)
        break
      }
      case 'blow': {
        const w = b.blows.find((o) => o.id === e.id)
        if (w?.echo) this.sfx.echo(at(e.x), b.isFaint(w.serial))
        else this.sfx.burst(at(e.x), b.move(e.moveId))
        break
      }
      case 'hit': this.sfx.hit(pan(e.to), b.move(e.moveId).kind === 'big', e.faint); break
      case 'brace': this.sfx.brace(pan(e.unit)); break
      case 'hold': this.sfx.hold(pan(e.unit)); break
      case 'place': this.sfx.place(at(e.x), b.data.things[e.kind]); break
      case 'break': this.sfx.crumble(at(e.x), b.data.things[e.kind]); break
      case 'shoot': this.sfx.petal(at(e.x)); break
      case 'block': this.sfx.block(at(e.x)); break
      case 'dodge': this.sfx.dodge(pan(e.unit)); break
      case 'evade': if (e.just) this.sfx.just(pan(e.unit)); else this.sfx.evade(pan(e.unit)); break
      case 'denied': if (e.unit === me.id) { if (e.reason === 'held') this.sfx.tied(); else this.sfx.denied() } break
      case 'band': if (e.unit === me.id) this.sfx.band(); break
      case 'lock': if (e.unit === me.id) this.sfx.lock(); break
      case 'enter': this.sfx.enter(pan(e.unit), b.form(b.units[e.unit]).radius / 14); break
      case 'end': this.sfx.end(e.winner === me.team); break
    }
  }

  draw(alpha: number, dt: number): void {
    this.view.render(this.battle, alpha, dt)
    if (this.state !== 'menu') this.hud.update(this.battle, MINE, dt, this.view.offscreen(this.battle))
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
        if (this.state === 'play' && this.endTimer > 1.3) { this.state = 'over'; this.show(false); this.menu.result(this.battle, MINE, this.view.bare) }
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
