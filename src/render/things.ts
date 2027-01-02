import * as THREE from 'three'
import type { Battle } from '../sim/battle.ts'
import type { SimEvent, Thing } from '../sim/types.ts'
import { overlay } from './materials.ts'
import type { Particles } from './particles.ts'
import type { Look, Marks } from './look/look.ts'

/** 場に残る物(岩、いばら、茂み、つる、花、おとり)の表示 */
export class Things {
  private seen = new Map<number, THREE.Group>()
  private scene: THREE.Scene
  private marks: Marks
  constructor(scene: THREE.Scene, _look: Look, marks: Marks, _particles: Particles) { this.scene = scene; this.marks = marks }

  /** 置かれた、壊れた、撃った、弾を止めた、の知らせ。View が受け取った順に渡す */
  event(_b: Battle, _e: SimEvent): void {}

  /** team: 自分の側。だれが置いた物かを、縁の色で分ける */
  update(b: Battle, team: number, _dt: number): void {
    const now = new Set<number>()
    for (const w of b.things) {
      now.add(w.id)
      let g = this.seen.get(w.id)
      if (!g) { g = this.make(b, w, team); this.seen.set(w.id, g); this.scene.add(g) }
      g.position.set(w.x, 0, w.z)
      g.rotation.y = -w.angle
    }
    for (const [id, g] of this.seen) {
      if (now.has(id)) continue
      this.scene.remove(g)
      g.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose() } })
      this.seen.delete(id)
    }
  }

  private make(b: Battle, w: Thing, team: number): THREE.Group {
    const s = b.spec(w)
    const g = new THREE.Group()
    const shape = s.halfLength ? new THREE.BoxGeometry(s.halfLength * 2, 1, s.radius * 2) : new THREE.CylinderGeometry(s.radius, s.radius, 1, 20)
    const m = new THREE.Mesh(shape, overlay(w.team === team ? this.marks.ally : this.marks.enemy, 0.5))
    m.renderOrder = 3
    g.add(m)
    return g
  }
}
