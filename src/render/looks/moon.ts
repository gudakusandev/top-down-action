import type { Look, Palette } from './look.ts'
import { Clay, SLANT } from './moon/clay.ts'
import { figures } from './moon/figures.ts'
import { moonGarden } from './moon/garden.ts'

/** 月夜の模型。粘土と木の小さな庭に、月の光が左奥から1方向だけ差す */
export function makeMoon(palette: Palette): Look {
  return {
    palette,
    shadow: { slant: SLANT, cast: 0.62, contact: 0.5 },
    skin: (ramp, holes) => new Clay(ramp, holes),
    figure: figures(palette),
    garden: (R) => moonGarden(palette, R),
  }
}
