import regionJson from '../../data/region.json' with { type: 'json' }
import type { Swap } from './roster.ts'

/** 動かない地形の1つ。half があれば、turn(度)の向きに長い。look は見た目だけ */
export interface Patch { kind: string; x: number; z: number; r: number; half?: number; turn?: number; look?: string }
/** 石灯籠。yard は、練習で戦う場所の中心 */
export interface Lantern { id: string; name: string; x: number; z: number; yard: { x: number; z: number }; lines: string[] }
/** 暗がりに置かれた小さな灯り。灯すと、その暗がりはずっと明るくなる */
export interface Lamp { id: string; x: number; z: number }
/** 道をふさぐ物。need の種なら取り除ける。hint: ほかの種で近づいたときに出す言葉 */
export interface Gate extends Patch { id: string; need: string; name: string; hint: string }
/** 水を越えて渡れる所。need の種なら渡れる */
export interface Crossing { id: string; need: string; name: string; hint: string; a: { x: number; z: number }; b: { x: number; z: number } }
/** 月の光が届かない所。lamp を灯せば明るくなる。sight: 宿る体のメインの種ごとの、まわりが見える広さ */
export interface Dark { id: string; x0: number; z0: number; x1: number; z1: number; lamp: string; sight: Record<string, number>; hint: string }
/** 近づくと出す言葉。体の半径が over より大きいときだけ */
export interface Hint { x: number; z: number; r: number; over: number; text: string }
export interface Pickup { id: string; x: number; z: number; species: string }
/** 野生の居る所。x, z は居場所で、戦場の中心でもある。level は動きの巧みさ(data/ai.json) */
export interface Spot { id: string; x: number; z: number; level: string; team: { form: string; swaps?: Swap[] }[]; rare?: boolean }

/** 1つの地域(data/region.json)。単位は画面の画素 */
export interface Region {
  name: string
  width: number
  height: number
  start: { x: number; z: number; form: string }
  /** 灯籠の足元の半径 */
  post: number
  /** 地形の性質。solid: 通れない / stops: 弾を止める / slow: 中を歩く速さの倍率 / like: 音と粒を借りる物(data/things.json) */
  kinds: Record<string, { like: string; solid?: boolean; stops?: boolean; slow?: number }>
  lanterns: Lantern[]
  lamps: Lamp[]
  land: Patch[]
  /** 飛び石。見た目だけ */
  steps: { x: number; z: number; r: number }[]
  /** 飛び石の道の折れ線。見た目だけ */
  paths: [number, number][][]
  gates: Gate[]
  crossings: Crossing[]
  darks: Dark[]
  hints: Hint[]
  pickups: Pickup[]
  spots: Spot[]
}

export const loadRegion = (): Region => structuredClone(regionJson) as unknown as Region
