import type * as THREE from 'three'

/** 地域の絵に毎回渡す、いまの様子 */
export interface Scene {
  /** 秒 */
  time: number
  dt: number
  /** 宿っている体の場所。暗がりで、まわりが見える広さ */
  x: number
  z: number
  sight: number
  lit: readonly string[]
  gone: readonly string[]
  ripe(id: string): boolean
  /** 戦場の中心。戦っていなければ null */
  arena: { x: number; z: number } | null
  /** 渡っている途中のつる。k: どこまで渡ったか */
  vine: { from: { x: number; z: number }; to: { x: number; z: number }; k: number } | null
  /** 画面の中心が見ている地面 */
  cam: { x: number; z: number }
  /** 物の後ろから透かして見せる体。画面の画素x、画素y、半径、地面の奥行き */
  seen: readonly THREE.Vector4[]
}

/** 地域の絵。表示だけのもので、当たり判定は計算の側(sim/ground.ts)が持つ */
export interface World {
  group: THREE.Group
  update(s: Scene): void
}
