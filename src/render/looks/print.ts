import { color } from '../materials.ts'
import type { Look, Palette } from './look.ts'
import { Paper, SLANT } from './print/paper.ts'
import { makeFigure } from './print/figures.ts'
import { makeGarden } from './print/garden.ts'

/** 夜の版画。平らな色面と墨の線だけで刷った庭と、紙を折ったような体 */
export function makePrint(palette: Palette): Look {
  const ink = color(palette.ground[0])
  return {
    palette,
    shadow: { slant: SLANT, cast: 1, contact: 1 },
    skin: (ramp, holes) => new Paper(ramp, holes, ink),
    figure: (form, kit) => makeFigure(form, kit, palette),
    garden: (R) => makeGarden(palette, R),
  }
}
