import { Toon } from '../materials.ts'
import { plainFigure } from '../figure.ts'
import { plainGarden } from '../garden.ts'
import type { Look, Palette } from './look.ts'

export function makePrint(palette: Palette): Look {
  return {
    palette,
    shadow: { slant: [0.55, 0.3], cast: 0.6, contact: 0.5 },
    skin: (ramp, holes) => new Toon(ramp, holes),
    figure: plainFigure,
    garden: (R) => plainGarden(palette, R),
  }
}
