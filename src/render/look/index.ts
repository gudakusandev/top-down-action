import * as THREE from 'three'
import palette from '../../../data/palette.json' with { type: 'json' }
import { FLAME } from '../garden.ts'
import { LampSkin, SHADE } from './light.ts'
import { lampFigure } from './figure.ts'
import { lampGarden } from './garden.ts'
import type { Look, Palette } from './look.ts'

/** 画面で使う全32色。文字やボタンの側でも使う */
export const PALETTE: Palette = palette

/** 灯籠のあかり。灯籠の火だけで見せる。火の場所と強さを、地面、庭、体のすべてで共有する */
export function makeLook(): Look {
  const flame = { value: new THREE.Vector4(FLAME.x, FLAME.y, FLAME.z, 1) }
  return {
    palette: PALETTE,
    shadow: SHADE,
    skin: (ramp, holes) => new LampSkin(ramp, holes, flame),
    figure: (form, kit, bare) => lampFigure(PALETTE, form, kit, bare),
    garden: (R) => lampGarden(PALETTE, R, flame),
  }
}
