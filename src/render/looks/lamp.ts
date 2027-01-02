import { Toon } from '../materials.ts'
import { plainFigure } from '../figure.ts'
import { FLAME, plainGarden } from '../garden.ts'
import type { Look, Palette } from './look.ts'

export function makeLamp(palette: Palette): Look {
  return {
    palette,
    shadow: { slant: { lamp: FLAME, max: 1.6 }, cast: 0.6, contact: 0.5 },
    skin: (ramp, holes) => new Toon(ramp, holes),
    figure: plainFigure,
    garden: (R) => plainGarden(palette, R),
  }
}
