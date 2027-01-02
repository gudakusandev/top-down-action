import { type Progress, mend } from './sim/field.ts'
import type { Region } from './sim/region.ts'
import type { Growth } from './sim/roster.ts'
import type { GameData } from './sim/types.ts'

const KEY = 'yomori.save.1'
/** 保存が使えない環境でも、開いている間は続きから遊べるように、手元にも残す */
let kept: string | null = null

/** 前の続き。無ければ null。データを変えた後でも使えるように、合わない所は直す */
export function loadSave(data: GameData, growth: Growth, region: Region): Progress | null {
  let raw = kept
  try { raw = localStorage.getItem(KEY) ?? kept } catch { /* 保存が使えない環境 */ }
  try { return raw ? mend(data, growth, region, JSON.parse(raw)) : null } catch { return null }
}

export function writeSave(p: Progress): void {
  kept = JSON.stringify(p)
  try { localStorage.setItem(KEY, kept) } catch { /* 保存できなくても続ける */ }
}

export function clearSave(): void {
  kept = null
  try { localStorage.removeItem(KEY) } catch { /* 同上 */ }
}
