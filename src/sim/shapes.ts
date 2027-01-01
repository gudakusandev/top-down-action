import type { Move, Shape } from './types.ts'
import { angleDiff } from './math.ts'

/** 技を出す位置と向き。aimX/aimZ は狙う位置(at: target の円で使う) */
export interface Pose { x: number; z: number; facing: number; radius: number; aimX: number; aimZ: number }

/** 点から線分までの距離 */
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const len = dx * dx + dz * dz
  const t = len === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / len))
  return Math.hypot(px - ax - dx * t, pz - az - dz * t)
}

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
    case 'shot': {
      // 飛ぶ技の通り道。AIの予測用
      const f = rx * c + rz * s
      const side = Math.abs(-rx * s + rz * c)
      const df = Math.max(0, pose.radius - f, f - pose.radius - shape.range)
      return Math.hypot(df, Math.max(0, side - shape.radius))
    }
  }
}

export function shapeHits(move: Move, pose: Pose, x: number, z: number, radius: number): boolean {
  return distToShape(move.shape, pose, x, z) <= radius
}
