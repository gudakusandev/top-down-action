import type * as THREE from 'three'
import type { Form } from '../../sim/types.ts'
import type { Holes, Skin } from '../materials.ts'
import type { Figure, Kit } from '../figure.ts'
import type { Garden } from '../garden.ts'

export type Species = 'stone' | 'grass' | 'bug' | 'moon'

/** 画面で使う全32色。背景8、4種に各5、表示3、危険1。どれも暗い順 */
export interface Palette {
  name: string
  ground: string[]
  species: Record<Species, string[]>
  ally: string
  enemy: string
  text: string
  danger: string
}

/** 体の影。slant: 高さ1あたり、影が地面をずれる量 [x, z] / cast: 落ちる影の濃さ / contact: 足元の丸い影の濃さ */
export interface ShadowStyle { slant: [number, number]; cast: number; contact: number }

/**
 * 画風。色、材質、体の形、庭の見せ方だけを決める。
 * 動き、地面の印(輪、線、危険色)、当たり判定はどの画風でも同じ。
 */
export interface Look {
  palette: Palette
  shadow: ShadowStyle
  /** 体の材質。ramp は暗い順の5色 */
  skin(ramp: readonly string[], holes: Holes): Skin
  figure(form: Form, kit: Kit): Figure
  /** R: 戦場の半径 */
  garden(R: number): Garden
}

/** 地面の印に使う色。Three.js の色にしたもの */
export interface Marks { ally: THREE.Color; enemy: THREE.Color; text: THREE.Color; danger: THREE.Color; dust: THREE.Color; ink: THREE.Color }
