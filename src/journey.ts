import type { Game } from './game.ts'
import { Field, type Note, type Progress } from './sim/field.ts'
import type { Lantern, Spot } from './sim/region.ts'
import type { Input } from './sim/types.ts'
import { NO_INPUT } from './sim/types.ts'
import { writeSave } from './save.ts'
import { cue } from './audio/cues.ts'
import { meetSheet, restSheet, spoilsSheet } from './ui/field.ts'
import { LanternSheet } from './ui/lantern.ts'
import text from '../data/text.json' with { type: 'json' }

/** 何秒ごとに保存するか。灯したとき、戦いの後、石灯籠を離れるときは、すぐに保存する */
const KEEP = 10
const t = text.walk

/** 庭を歩く遊びの進行。Field に入力を渡し、起きたことを画面と音に配り、開く画面を決める */
export class Journey {
  readonly field: Field
  private game: Game
  private post: LanternSheet
  /** いまの練習の相手。野生と戦っているときは null */
  private drill: { lantern: Lantern; form: string; level: string } | null = null
  private since = 0

  constructor(game: Game, progress: Progress) {
    this.game = game
    this.field = new Field(game.data, game.growth, game.region, progress)
    const here = (): Lantern => this.at!
    this.post = new LanternSheet(game.sheet, this.field, {
      close: () => this.walkOn(),
      practice: (form, level) => this.practice({ lantern: here(), form, level }),
      travel: (id) => { this.field.travel(id); this.heed(); game.sfx.light(false); this.walkOn() },
      changed: (made) => { game.battle = this.field.battle; if (made) game.sfx.gain(); this.save() },
    }, game.region.lanterns[0])
  }

  /** 開いている石灯籠 */
  private at: Lantern | null = null

  save(): void { this.since = 0; writeSave(this.field.progress) }

  /** はじめの画面の後ろで、そのまま庭を見せておく */
  idle(): void {
    this.field.step(NO_INPUT)
    this.game.battle = this.field.battle
  }

  tick(input: Input): void {
    const { field: f, game: g } = this
    f.step(input)
    g.battle = f.battle
    g.view.onEvents(f.battle, f.events)
    const mute = f.phase !== 'fight'
    if (!mute) g.hud.onEvents(f.battle, f.events, 0)
    // 歩いている間は、距離の段の知らせは要らない
    for (const e of f.events) if (!mute || e.type !== 'band') cue(g.sfx, f.battle, 0, e)
    this.heed()
    if (++this.since > KEEP * 60) this.save()
  }

  /** 庭で起きたことを受け取る */
  private heed(): void {
    const { field: f, game: g } = this
    const notes = f.notes
    f.notes = []
    if (!notes.length) return
    g.battle = f.battle
    g.view.onNotes(f, notes)
    for (const n of notes) this.hear(n)
  }

  private hear(n: Note): void {
    const { field: f, game: g } = this
    switch (n.type) {
      case 'pick': g.sfx.pick(); break
      case 'light': {
        g.sfx.light(n.first)
        const l = f.region.lanterns.find((o) => o.id === n.id)
        if (l) g.walk.say(l.lines)
        if (l && f.progress.lit.length === 1) g.walk.say([t.lit], 'soft')
        this.save()
        break
      }
      case 'open': this.visit(n.lantern); break
      case 'call': this.meet(n.spot); break
      case 'gone': g.sfx.smash(); this.save(); break
      case 'cross': g.sfx.glide(); break
      case 'swap': g.sfx.swap(); break
      case 'narrow': g.sfx.denied(); g.walk.say([t.narrow], 'soft'); break
      case 'alone': g.sfx.denied(); g.walk.say([t.alone], 'soft'); break
      case 'denied': g.sfx.denied(); g.buttons.deny('normal'); break
      case 'meet': g.sfx.meet(); g.walk.hush(); break
      case 'fight': g.hud.reset(false); g.show('fight'); break
    }
  }

  private visit(l: Lantern): void {
    this.at = l
    this.game.rest()
    this.post.open(l)
  }

  private walkOn(): void { this.at = null; this.save(); this.game.play() }

  private meet(spot: Spot): void {
    const { field: f, game: g } = this
    g.rest()
    g.sheet.open('meet', meetSheet(f, f.preview(spot)), (d) => {
      if (d.do === 'ride' && d.id) { f.ride(d.id); this.heed(); this.meet(spot) }
      if (d.do === 'close') g.play()
      if (d.do === 'go') this.challenge(spot)
    })
  }

  private challenge(spot: Spot): void {
    this.drill = null
    this.field.challenge(spot.id)
    this.begin()
  }

  private practice(drill: { lantern: Lantern; form: string; level: string }): void {
    this.drill = drill
    this.field.practice(drill.lantern.id, drill.form, drill.level)
    this.begin()
  }

  private begin(): void { this.game.play(); this.heed() }

  /** 決着の後。手に入った物や、負けた理由を見せる */
  finish(): void {
    const { field: f, game: g } = this
    const b = f.fight!
    const { drill } = this
    const s = f.settle()
    g.rest()
    g.battle = f.battle
    this.save()
    g.sheet.open(`result ${s.won && s.spot ? 'won' : ''}`, spoilsSheet(f, b, s), (d) => {
      if (d.do === 'close') g.play()
      if (d.do === 'post') this.visit(drill!.lantern)
      if (d.do === 'again') { if (drill) this.practice(drill); else this.challenge(s.spot!) }
    })
  }

  pause(): void {
    const { field: f, game: g } = this
    const fight = f.phase === 'fight' || f.phase === 'meet'
    g.rest()
    g.sheet.open('pause', restSheet(fight, g.menu.choice.sound, Math.round(g.fps)), (d) => {
      const spot = f.spotNow
      if (d.do === 'close') g.play()
      if (d.do === 'sound') { g.mute(); this.pause() }
      if (d.do === 'home') { this.save(); g.toHome() }
      if (d.do === 'quit') { f.quit(); this.save(); g.play() }
      if (d.do === 'again') { f.quit(); if (spot) this.challenge(spot); else this.practice(this.drill!) }
    })
  }

  draw(dt: number): void {
    const { field: f, game: g } = this
    if (f.phase === 'fight') g.hud.update(f.battle, 0, dt, g.view.offscreen(f.battle))
    else g.walk.update(f, dt)
  }
}
