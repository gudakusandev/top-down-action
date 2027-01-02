import palette from '../../../data/palette.json' with { type: 'json' }
import { LampSkin, SHADE } from './light.ts'
import { lampFigure } from './figure.ts'
import { lampGarden } from './garden.ts'
import { lampWorld } from './world.ts'
import type { Look, Palette } from './look.ts'

/** 画面で使う全32色。文字やボタンの側でも使う */
export const PALETTE: Palette = palette

/** 灯籠のあかり。灯籠の火だけで見せる。火の場所と強さ(lights.ts)を、地面、庭、体のすべてで共有する */
export function makeLook(): Look {
  return {
    palette: PALETTE,
    shadow: SHADE,
    skin: (ramp, holes) => new LampSkin(ramp, holes),
    figure: (form, kit, bare, worn) => lampFigure(PALETTE, form, kit, bare, worn),
    garden: (R) => lampGarden(PALETTE, R),
    world: (region, R) => lampWorld(PALETTE, region, R),
  }
}
