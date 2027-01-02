import * as THREE from 'three'
import type { Battle } from '../sim/battle.ts'
import type { Shot } from '../sim/types.ts'
import { clamp, lerp } from '../sim/math.ts'
import { overlay } from './materials.ts'
import type { Particles } from './particles.ts'
import type { Marks } from './look/look.ts'

/** 飛んでいる技の表示。殻の色で敵味方を分け、芯は白くして暗い庭でも追えるようにする */
export class Shots {
  private seen = new Map<number, THREE.Group>()
  private scene: THREE.Scene
  private marks: Marks
  private particles: Particles
  constructor(scene: THREE.Scene, marks: Marks, particles: Particles) { this.scene = scene; this.marks = marks; this.particles = particles }

  /** team: 自分の側 */
  update(b: Battle, team: number, alpha: number): void {
    const now = new Set<number>()
    for (const s of b.shots) {
      now.add(s.id)
      const { shape } = b.move(s.moveId)
      if (shape.type !== 'shot') continue
      const tone = s.team === team ? this.marks.ally : this.marks.enemy
      let g = this.seen.get(s.id)
      if (!g) { g = this.make(s, shape.radius, shape.speed, tone); this.seen.set(s.id, g); this.scene.add(g) }
      g.position.set(lerp(s.px, s.x, alpha), 0, lerp(s.pz, s.z, alpha))
      if (Math.random() < 0.5) this.particles.add(g.position.x, 11, g.position.z, 0, 0, 0, 0.16, shape.radius * 0.7, tone)
    }
    for (const [id, g] of this.seen) {
      if (now.has(id)) continue
      this.scene.remove(g)
      for (const o of g.children) if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose() }
      this.seen.delete(id)
    }
  }

  private make(s: Shot, r: number, speed: number, tone: THREE.Color): THREE.Group {
    const g = new THREE.Group()
    // 速い技ほど細長く描く。幅は当たる幅と同じ
    const long = clamp(speed / 110, 1, 3.4)
    const shell = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshBasicMaterial({ color: tone }))
    const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 8, 6), new THREE.MeshBasicMaterial({ color: this.marks.text }))
    shell.scale.x = core.scale.x = long
    shell.position.y = core.position.y = 11
    // 白い芯は、大きい弾でも殻の上へ出す
    core.position.y += r * 0.7
    const sh = new THREE.Mesh(new THREE.CircleGeometry(r, 12), overlay(this.marks.ink, 0.7))
    sh.rotation.x = -Math.PI / 2
    sh.scale.x = long
    sh.renderOrder = 10
    g.add(shell, core, sh)
    g.rotation.y = -Math.atan2(s.dz, s.dx)
    return g
  }
}
