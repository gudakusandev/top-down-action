import type { Thing, ThingSpec } from './types.ts'
import { LAND } from './battle.ts'
import { segDist } from './shapes.ts'
import type { Patch, Region } from './region.ts'

/** 歩ける所を調べる升目の細かさ */
const CELL = 8

/** 地域の地形。通れるか、どこまで歩いて行けるかを答える */
export class Ground {
  readonly region: Region
  readonly things: Thing[]
  private solid: Thing[]

  /** gone: もう砕いた岩 */
  constructor(region: Region, gone: readonly string[]) {
    this.region = region
    const at = (p: Patch, i: number): Thing => {
      const k = region.kinds[p.kind]
      const spec: ThingSpec = { name: p.kind, radius: p.r, halfLength: p.half, life: Infinity, max: Infinity }
      if (k.solid) spec.solid = 'all'
      if (k.stops) spec.stops = 'all'
      if (k.slow) spec.slow = k.slow
      return { id: -1 - i, kind: k.like, ownerId: -1, team: LAND, serial: 0, x: p.x, z: p.z, angle: ((p.turn ?? 0) * Math.PI) / 180, t: 0, life: Infinity, hp: 1, mult: 1, wait: 0, prey: [], fading: false, spec }
    }
    const all: Patch[] = [
      ...region.land,
      ...region.gates.filter((g) => !gone.includes(g.id)),
      ...region.lanterns.map((l) => ({ kind: 'post', x: l.x, z: l.z, r: region.post })),
      ...region.lamps.map((l) => ({ kind: 'post', x: l.x, z: l.z, r: region.post * 0.7 })),
    ]
    this.things = all.map(at)
    this.solid = this.things.filter((w) => w.spec!.solid)
  }

  /** 中心から r 以内に掛かる地形 */
  near(x: number, z: number, r: number): Thing[] {
    return this.things.filter((w) => Math.hypot(w.x - x, w.z - z) < r + w.spec!.radius + (w.spec!.halfLength ?? 0))
  }

  /** いちばん近い通れない物までの、縁からの距離 */
  room(x: number, z: number): number {
    const { width, height } = this.region
    let least = Math.min(x, z, width - x, height - z)
    for (const w of this.solid) {
      const h = w.spec!.halfLength ?? 0
      const c = Math.cos(w.angle) * h
      const s = Math.sin(w.angle) * h
      const d = segDist(x, z, w.x - c, w.z - s, w.x + c, w.z + s) - w.spec!.radius
      if (d < least) least = d
    }
    return least
  }

  /** 半径 r の体が、真っすぐ歩いて行けるか */
  clear(x0: number, z0: number, x1: number, z1: number, r: number): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 5))
    for (let i = 0; i <= n; i++) if (this.room(x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n) < r) return false
    return true
  }

  /** 半径 r の体が、その場所から歩いて行ける升目。limit を渡せば、そこからその長さの中だけ */
  reach(x: number, z: number, r: number, limit = Infinity): Reach {
    const cols = Math.ceil(this.region.width / CELL)
    const rows = Math.ceil(this.region.height / CELL)
    const seen = new Uint8Array(cols * rows)
    const open: number[] = []
    const i0 = Math.round(x / CELL)
    const j0 = Math.round(z / CELL)
    const put = (i: number, j: number): void => {
      if (i < 0 || j < 0 || i >= cols || j >= rows || seen[j * cols + i]) return
      if (Math.hypot(i * CELL - x, j * CELL - z) > limit || this.room(i * CELL, j * CELL) < r) return
      seen[j * cols + i] = 1
      open.push(j * cols + i)
    }
    // 立っている所そのものが升目に乗らないことがあるので、まわりの升目から始める
    for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) if (this.clear(x, z, (i0 + di) * CELL, (j0 + dj) * CELL, Math.min(r, this.room(x, z)))) put(i0 + di, j0 + dj)
    while (open.length) {
      const k = open.pop()!
      const i = k % cols
      const j = (k - i) / cols
      put(i + 1, j); put(i - 1, j); put(i, j + 1); put(i, j - 1)
    }
    return {
      has: (px, pz) => seen[Math.round(pz / CELL) * cols + Math.round(px / CELL)] === 1,
      nearest: (px, pz) => {
        let best: { x: number; z: number } | null = null
        let least = Infinity
        for (let k = 0; k < seen.length; k++) {
          if (!seen[k]) continue
          const i = k % cols
          const d = Math.hypot(i * CELL - px, ((k - i) / cols) * CELL - pz)
          if (d < least) { least = d; best = { x: i * CELL, z: ((k - i) / cols) * CELL } }
        }
        return best
      },
    }
  }
}

export interface Reach {
  has(x: number, z: number): boolean
  nearest(x: number, z: number): { x: number; z: number } | null
}
