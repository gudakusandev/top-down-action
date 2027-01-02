import { Ai } from './sim/ai.ts'
import { Battle } from './sim/battle.ts'
import { type Field, type Progress, fresh } from './sim/field.ts'
import { loadRegion } from './sim/region.ts'
import { type Roster, loadGrowth } from './sim/roster.ts'
import { Crew } from './sim/squad.ts'
import { makeRng } from './sim/math.ts'
import { duel, randomTeam, shuffled, swarmBattle, teamBattle } from './sim/teams.ts'
import { loadData } from './sim/data.ts'
import type { Input, Unit } from './sim/types.ts'
import { NO_INPUT } from './sim/types.ts'
import { View } from './render/view.ts'
import { PALETTE, makeLook } from './render/look/index.ts'
import { Pad } from './input/pad.ts'
import { Sfx } from './audio/sfx.ts'
import { cue } from './audio/cues.ts'
import { Journey } from './journey.ts'
import { clearSave, loadSave } from './save.ts'
import { Buttons } from './ui/buttons.ts'
import { Hud } from './ui/hud.ts'
import { homeSheet } from './ui/field.ts'
import { Menu } from './ui/menu.ts'
import { Sheet } from './ui/sheet.ts'
import { Stage } from './ui/stage.ts'
import { Tuning } from './ui/tuning.ts'
import { WalkHud } from './ui/walk.ts'

const TICK = 1 / 60
/** 遊ぶ人の側 */
const MINE = 0
/** home: はじめの画面 / menu: 対戦を選ぶ画面 / over: 決着の後の、結果の画面 */
type State = 'home' | 'menu' | 'play' | 'paused' | 'over'
const el = (id: string): HTMLElement => document.getElementById(id)!

/** 全体の進行。計算(sim)を1/60秒ずつ進め、起きたことを表示と音に配る。庭を歩く間のことは Journey に任せる */
export class Game {
  data = loadData()
  growth = loadGrowth()
  region = loadRegion()
  stage = new Stage(el('stage'))
  pad = new Pad(this.stage, el('pad'), this.data.rules.view.pitchDeg)
  sfx = new Sfx()
  buttons = new Buttons(this.pad.buttons)
  hud = new Hud(el('hud'), this.buttons)
  walk = new WalkHud(el('walk'), this.buttons)
  sheet = new Sheet(el('sheet'))
  tuning = new Tuning(el('tuning'), this.data)
  menu = new Menu(el('menu'), this.data)
  view = new View(el('view') as HTMLCanvasElement, this.data, makeLook())
  battle!: Battle
  /** 庭を歩いている間の進行。対戦では null */
  journey: Journey | null = null
  state: State = 'home'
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
      if (c === 'home') this.toHome()
    }
    this.sheet.onTap = () => { this.sfx.unlock(); this.sfx.ui() }
    this.tuning.onClose = () => { if (this.state === 'menu') this.menu.top() }
    el('pause').addEventListener('click', () => this.pause())
    for (const t of ['pointerdown', 'pointerup', 'touchend']) addEventListener(t, () => this.sfx.unlock(), { capture: true })
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (this.state !== 'home') this.journey?.save(); this.pause() } })
    this.toHome()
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

  get field(): Field | null { return this.journey?.field ?? null }

  /** 遊んでいる間に重ねる物。walk: 歩いている間 / fight: 戦っている間 */
  show(mode: 'walk' | 'fight' | null): void {
    this.pad.enabled = mode !== null
    this.pad.release()
    el('hud').hidden = mode !== 'fight'
    el('walk').hidden = mode !== 'walk'
    for (const id of ['pad', 'pause']) el(id).hidden = mode === null
  }

  /** 音のあり・なしを切り替える */
  mute(): void {
    const c = this.menu.choice
    c.sound = this.sfx.enabled = !c.sound
    this.menu.save()
  }

  /** bare: 見分けの試験。型の名前と色と飾りを隠す */
  load(b: Battle, bare = false): void {
    this.journey = null
    this.battle = b
    this.view.bare = bare
    this.view.reset(b, MINE)
    this.hud.reset(bare)
    this.acc = 0
  }

  /** 決めた場所から歩き始める(場面の撮影用)。roster: 持ち物を書き換える */
  visit(at: { x: number; z: number; form?: string; lit: string[]; gone: string[] }, roster: (r: Roster) => void = () => {}): Field {
    const p = fresh(this.data, this.region)
    Object.assign(p, { x: at.x, z: at.z, lit: at.lit, gone: at.gone })
    if (at.form) p.roster.yomori[0].form = at.form
    roster(p.roster)
    this.roam(p)
    this.play()
    return this.field!
  }

  tickField(input: Input): void { this.journey!.tick(input) }

  /** 庭を組み立てる */
  private roam(p: Progress): void {
    const j = this.journey = new Journey(this, p)
    this.battle = j.field.battle
    this.view.bare = false
    this.view.roam(j.field)
    this.acc = this.endTimer = 0
  }

  /** はじめの画面。後ろには、続きの場所か、火のともった石灯籠を見せる */
  toHome(): void {
    const saved = loadSave(this.data, this.growth, this.region)
    const p = saved ?? fresh(this.data, this.region)
    if (!saved) p.lit.push(this.region.lanterns[0].id)
    this.state = 'home'
    this.menu.hide()
    this.show(null)
    this.roam(p)
    const open = (sure: boolean): void => this.sheet.open('home', homeSheet(saved !== null, this.menu.choice.sound, sure), (d) => {
      if (d.do === 'resume') this.play()
      if (d.do === 'fresh') { clearSave(); this.roam(fresh(this.data, this.region)); this.walk.hush(); this.play() }
      if (d.do === 'sure') open(true)
      if (d.do === 'no') open(false)
      if (d.do === 'sound') { this.mute(); open(false) }
      if (d.do === 'duel') this.toMenu()
    })
    open(false)
  }

  /** 対戦を選ぶ画面 */
  toMenu(): void {
    this.state = 'menu'
    this.journey = null
    this.sheet.close()
    this.show(null)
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

  /** 開いている画面を閉じて、遊びを続ける */
  play(): void {
    this.menu.hide()
    this.sheet.close()
    this.show(this.field && this.field.phase !== 'fight' ? 'walk' : 'fight')
    this.state = 'play'
  }

  /** 画面を開くので、場を止める */
  rest(): void {
    this.state = 'paused'
    this.show(null)
  }

  pause(): void {
    if (this.state !== 'play' || this.battle.over) return
    if (this.journey) { this.journey.pause(); return }
    this.rest()
    this.menu.pause(Math.round(this.fps))
  }

  /** 1ティック進める。inputs を渡すと、その入力で動かす(場面の撮影用) */
  tick(inputs?: Input[]): void {
    if (this.journey) {
      if (this.state === 'home') this.journey.idle()
      else this.journey.tick(this.pad.take())
      return
    }
    const b = this.battle
    b.step(inputs ?? this.inputs())
    this.view.onEvents(b, b.events)
    if (this.state !== 'play') return
    this.hud.onEvents(b, b.events, MINE)
    for (const e of b.events) cue(this.sfx, b, MINE, e)
  }

  private inputs(): Input[] {
    const b = this.battle
    const out: Input[] = b.units.map(() => NO_INPUT)
    for (const c of this.crews) c.think(b, out)
    if (this.state === 'play') out[b.lead(MINE).id] = this.pad.take()
    return out
  }

  draw(alpha: number, dt: number): void {
    this.view.render(this.battle, alpha, dt)
    if (this.journey) { if (this.state !== 'home') this.journey.draw(dt) }
    else if (this.state !== 'menu') this.hud.update(this.battle, MINE, dt, this.view.offscreen(this.battle))
  }

  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000))
    this.last = now
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05
    const running = el('tuning').hidden && this.state !== 'paused'
    if (running) {
      // 決着の瞬間だけ、ゆっくり見せる
      const slow = this.battle.over && this.endTimer < 0.45 ? 0.35 : 1
      this.acc += dt * slow
      let n = 0
      while (this.acc >= TICK && n++ < 6) { this.tick(); this.acc -= TICK }
      if (n > 6) this.acc = 0
      if (this.battle.over) {
        this.endTimer += dt
        if (this.state === 'play' && this.endTimer > 1.3) {
          if (this.journey) { this.endTimer = 0; this.journey.finish() }
          else { this.state = 'over'; this.show(null); this.menu.result(this.battle, MINE, this.view.bare) }
        }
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
