import { describe, expect, it } from 'vitest'
import moon from '../data/looks/moon.json' with { type: 'json' }
import lamp from '../data/looks/lamp.json' with { type: 'json' }
import print from '../data/looks/print.json' with { type: 'json' }

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const lum = (hex: string): number => { const [r, g, b] = rgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string): number => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const chroma = (hex: string): number => { const c = rgb(hex); return Math.max(...c) - Math.min(...c) }

describe.each(Object.entries({ moon, lamp, print }))('画風 %s の色', (_, p) => {
  const all = [...p.ground, ...Object.values(p.species).flat(), p.ally, p.enemy, p.text, p.danger]
  it('32色で、重なりがない', () => {
    expect(all).toHaveLength(32)
    expect(new Set(all.map((c) => c.toLowerCase())).size).toBe(32)
    for (const c of all) expect(c).toMatch(/^#[0-9a-f]{6}$/i)
  })
  it('背景は暗い順に並び、ヨモリの中ほどの色より暗く、色みが弱い', () => {
    for (let i = 1; i < 8; i++) expect(lum(p.ground[i])).toBeGreaterThan(lum(p.ground[i - 1]))
    for (const s of Object.values(p.species)) expect(lum(s[2])).toBeGreaterThan(lum(p.ground[7]))
    for (const g of p.ground) expect(chroma(g)).toBeLessThan(0.2)
  })
  it('ヨモリの色は暗い順に並ぶ', () => {
    for (const s of Object.values(p.species)) for (let i = 1; i < 5; i++) expect(lum(s[i])).toBeGreaterThan(lum(s[i - 1]))
  })
  it('味方・敵・文字・危険は、戦場の地面の上で見分けられる', () => {
    for (const c of [p.ally, p.enemy, p.text, p.danger]) expect(contrast(c, p.ground[5])).toBeGreaterThan(3)
  })
})
