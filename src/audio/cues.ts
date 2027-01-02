import type { Battle } from '../sim/battle.ts'
import type { SimEvent } from '../sim/types.ts'
import type { Sfx } from './sfx.ts'

/** 戦いで起きたことを、音に直す。team: 遊ぶ人の側 */
export function cue(sfx: Sfx, b: Battle, team: number, e: SimEvent): void {
  const me = b.lead(team)
  const at = (x: number): number => (x - me.x) / 260
  const pan = (id: number): number => (id === me.id ? 0 : at(b.units[id].x))
  switch (e.type) {
    case 'moveStart': {
      const m = b.move(e.moveId)
      if (m.kind === 'big') sfx.charge(pan(e.unit), m)
      else if (m.shape.type !== 'shot') {
        const a = b.units[e.unit].action
        sfx.swing(pan(e.unit), a.type === 'move' && b.isFaint(a.serial))
      }
      break
    }
    case 'active': {
      const m = b.move(e.moveId)
      if (m.kind === 'big') sfx.release(pan(e.unit), m)
      else if (m.shape.type === 'shot') sfx.shoot(pan(e.unit), e.faint)
      break
    }
    case 'blow': {
      const w = b.blows.find((o) => o.id === e.id)
      if (w?.echo) sfx.echo(at(e.x), b.isFaint(w.serial))
      else sfx.burst(at(e.x), b.move(e.moveId))
      break
    }
    case 'hit': sfx.hit(pan(e.to), b.move(e.moveId).kind === 'big', e.faint); break
    case 'brace': sfx.brace(pan(e.unit)); break
    case 'hold': sfx.hold(pan(e.unit)); break
    case 'place': sfx.place(at(e.x), b.data.things[e.kind]); break
    case 'break': sfx.crumble(at(e.x), b.data.things[e.kind]); break
    case 'shoot': sfx.petal(at(e.x)); break
    case 'block': sfx.block(at(e.x)); break
    case 'dodge': sfx.dodge(pan(e.unit)); break
    case 'evade': if (e.just) sfx.just(pan(e.unit)); else sfx.evade(pan(e.unit)); break
    case 'denied': if (e.unit === me.id) { if (e.reason === 'held') sfx.tied(); else sfx.denied() } break
    case 'band': if (e.unit === me.id) sfx.band(); break
    case 'lock': if (e.unit === me.id) sfx.lock(); break
    case 'enter': sfx.enter(pan(e.unit), b.form(b.units[e.unit]).radius / 14); break
    case 'end': sfx.end(e.winner === me.team); break
  }
}
