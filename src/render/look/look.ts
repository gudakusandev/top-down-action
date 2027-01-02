import type * as THREE from 'three'
import type { Form } from '../../sim/types.ts'
import type { Holes, Skin } from '../materials.ts'
import type { Figure, Kit } from '../figure.ts'
import type { Garden } from '../garden.ts'

export type Species = 'stone' | 'grass' | 'bug' | 'moon'

/** 画面で使う全32色。背景8、4種に各5、表示3、危険1。どれも暗い順 */
export interface Palette {
  ground: string[]
  species: Record<Species, string[]>
  ally: string
  enemy: string
  text: string
  danger: string
}

/** 体に使う色。bare なら、どの種も石の灰色にして、色で見分けられないようにする */
export const ramps = (p: Palette, form: Form, bare: boolean): [string[], string[]] => {
  const of = (s: string): string[] => p.species[bare ? 'stone' : s as Species]
  return [of(form.main), of(form.sub)]
}

/** 体の影。火の場所 lamp から外へ倒れる。max: 高さ1あたりのずれの上限 / cast: 落ちる影の濃さ / contact: 足元の丸い影の濃さ */
export interface ShadowStyle { lamp: THREE.Vector3; max: number; cast: number; contact: number }

/**
 * 画風。色、材質、体の形、庭の見せ方だけを決める。動き、地面の印(輪、線、危険色)、当たり判定は持たない。
 * 後からモデルのファイルに差し替えるときは、figure の中だけを替える。
 */
export interface Look {
  palette: Palette
  shadow: ShadowStyle
  /** 体の材質。ramp は暗い順の5色 */
  skin(ramp: readonly string[], holes: Holes): Skin
  /** bare: 見分けの試験。色と飾りを隠し、メインの種の輪郭だけにする */
  figure(form: Form, kit: Kit, bare: boolean): Figure
  /** R: 戦場の半径 */
  garden(R: number): Garden
}

/** 地面の印に使う色。Three.js の色にしたもの */
export interface Marks { ally: THREE.Color; enemy: THREE.Color; text: THREE.Color; danger: THREE.Color; dust: THREE.Color; ink: THREE.Color }
