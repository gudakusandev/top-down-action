import * as THREE from 'three'
import { FLAME } from '../garden.ts'
import type { Look, Palette } from './look.ts'
import { lampFigure } from './lamp/figure.ts'
import { lampGarden } from './lamp/garden.ts'
import { LampSkin } from './lamp/light.ts'

/** 灯籠の火だけで見せる画風。火の場所と強さを、地面、庭、体のすべてで共有する */
export function makeLamp(palette: Palette): Look {
  const flame = { value: new THREE.Vector4(FLAME.x, FLAME.y, FLAME.z, 1) }
  return {
    palette,
    shadow: { slant: { lamp: FLAME, max: 1.8 }, cast: 0.62, contact: 0.5 },
    skin: (ramp, holes) => new LampSkin(ramp, holes, flame),
    figure: (form, kit) => lampFigure(palette, form, kit),
    garden: (R) => lampGarden(palette, R, flame),
  }
}
