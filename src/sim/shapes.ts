import type { Move, Pose, Shape } from './types.ts'
import { angleDiff, lerp } from './math.ts'

export type { Pose } from './types.ts'

/** 点から線分までの距離 */
export function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const len = dx * dx + dz * dz
  const t = len === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / len))
  return Math.hypot(px - ax - dx * t, pz - az - dz * t)
}

/** 輪が縮みきったときに残る、真ん中の半径 */
export const CORE = 6

/** 狙う位置に出す形か */
export const atTarget = (s: Shape): s is Extract<Shape, { at: unknown }> => 'at' in s && s.at === 'target'

/**
 * 当たる範囲の図形から点までの距離。中なら0。
 * 表示(地面の危険色)も同じ図形を描くので、見た目と判定が一致する。
 */
export function distToShape(shape: Shape, pose: Pose, x: number, z: number): number {
  const rx = x - pose.x
  const rz = z - pose.z
  const c = Math.cos(pose.facing)
  const s = Math.sin(pose.facing)
  switch (shape.type) {
    case 'arc': {
      const r0 = pose.radius + shape.inner
      const r1 = pose.radius + shape.outer
      const half = (shape.halfAngle * Math.PI) / 180
      const d = Math.hypot(rx, rz)
      const a = angleDiff(pose.facing, Math.atan2(rz, rx))
      if (Math.abs(a) <= half) return Math.max(0, r0 - d, d - r1)
      const e = pose.facing + Math.sign(a) * half
      const ec = Math.cos(e)
      const es = Math.sin(e)
      return segDist(rx, rz, ec * r0, es * r0, ec * r1, es * r1)
    }
    case 'line': {
      const f = rx * c + rz * s
      const side = Math.abs(-rx * s + rz * c)
      const df = Math.max(0, pose.radius + shape.inner - f, f - pose.radius - shape.outer)
      return Math.hypot(df, Math.max(0, side - shape.halfWidth))
    }
    case 'circle': {
      const cx = shape.at === 'target' ? pose.aimX : pose.x
      const cz = shape.at === 'target' ? pose.aimZ : pose.z
      return Math.max(0, Math.hypot(x - cx, z - cz) - shape.radius)
    }
    case 'bar': {
      const ax = x - pose.aimX
      const az = z - pose.aimZ
      return Math.hypot(Math.max(0, Math.abs(ax * c + az * s) - shape.halfWidth), Math.max(0, Math.abs(-ax * s + az * c) - shape.halfLength))
    }
    case 'cluster': {
      let best = Infinity
      for (const [f, w] of shape.spots) best = Math.min(best, Math.hypot(x - pose.aimX - c * f + s * w, z - pose.aimZ - s * f - c * w))
      return Math.max(0, best - shape.radius)
    }
    case 'ring': {
      const ax = x - pose.aimX
      const az = z - pose.aimZ
      const half = ((180 - shape.open) * Math.PI) / 180
      const a = angleDiff(pose.facing, Math.atan2(az, ax))
      if (Math.abs(a) <= half) return Math.max(0, Math.abs(Math.hypot(ax, az) - shape.radius) - shape.thick / 2)
      // 切れ目の中では、近い方の端まで
      const e = pose.facing + Math.sign(a) * half
      return Math.max(0, Math.hypot(ax - Math.cos(e) * shape.radius, az - Math.sin(e) * shape.radius) - shape.thick / 2)
    }
    case 'shot': {
      // 飛ぶ技の通り道。AIの予測用
      const f = rx * c + rz * s
      const side = Math.abs(-rx * s + rz * c)
      const df = Math.max(0, pose.radius - f, f - pose.radius - shape.range)
      return Math.hypot(df, Math.max(0, side - shape.radius))
    }
    case 'none':
      return Infinity
  }
}

/** 当たり始めてから p(0〜1)の時点で、実際に当たる所。描いた範囲の一部 */
export function live(m: Move, shape: Shape, p: number, radius: number): Shape {
  if (shape.type === 'ring') return { ...shape, radius: lerp(shape.radius, CORE, p) }
  if (shape.type === 'line' && (m.grow || m.path === 'roll')) {
    const outer = lerp(shape.inner, shape.outer, p)
    // 転がる体は、通り過ぎた所には当たらない
    return { ...shape, outer, inner: m.path === 'roll' ? Math.max(shape.inner - radius, outer - radius * 2 - 8) : shape.inner }
  }
  return shape
}

/** その場所が、描いた範囲の全体からどれだけ離れているか。輪は、切れ目の側を除いて、中がすべて危ない */
export function distToWhole(shape: Shape, pose: Pose, x: number, z: number): number {
  if (shape.type !== 'ring') return distToShape(shape, pose, x, z)
  // 輪の端は、太さの半分だけ丸く張り出している
  const arc: Shape = { type: 'arc', inner: 0, outer: shape.radius, halfAngle: 180 - shape.open }
  return Math.max(0, distToShape(arc, { ...pose, x: pose.aimX, z: pose.aimZ, radius: 0 }, x, z) - shape.thick / 2)
}

/** 当たる所が、当たる間に動いていく技か */
export const sweeps = (m: Move, shape: Shape): boolean => shape.type === 'ring' || (shape.type === 'line' && (m.grow !== undefined || m.path === 'roll'))

/**
 * その場所に居続けると、当たり始めてから何ティック後に触れるか。触れなければ Infinity。
 * 危険色が塗り終わる時と、AIがよける時は、どちらもこれで決める
 */
export function contact(m: Move, shape: Shape, active: number, pose: Pose, x: number, z: number, radius: number): number {
  if (!sweeps(m, shape)) return distToShape(shape, pose, x, z) <= radius ? 0 : Infinity
  for (let i = 1; i <= active; i++) if (distToShape(live(m, shape, i / active, pose.radius), pose, x, z) <= radius) return i - 1
  return Infinity
}

/** 特性「伸ばす」で、少し遅れて出る続き。形を1段遠くへずらす */
export function farther(shape: Shape, pose: Pose, step: number): { shape: Shape; pose: Pose } {
  switch (shape.type) {
    case 'arc':
    case 'line':
      return { shape: { ...shape, inner: shape.outer, outer: shape.outer + step }, pose }
    case 'circle': {
      if (shape.at === 'self') return { shape: { type: 'arc', inner: shape.radius - pose.radius, outer: shape.radius - pose.radius + step, halfAngle: 180 }, pose }
      const d = shape.radius + step * 0.5
      return { shape, pose: { ...pose, aimX: pose.aimX + Math.cos(pose.facing) * d, aimZ: pose.aimZ + Math.sin(pose.facing) * d } }
    }
    case 'shot':
      return { shape: { ...shape, range: shape.range + step }, pose }
    default:
      return { shape, pose }
  }
}
