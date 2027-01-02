import type { Field, Preview, Spoils } from '../sim/field.ts'
import type { Battle } from '../sim/battle.ts'
import { emberMark, formMark } from './mark.ts'
import { tallies, why } from './parts.ts'
import text from '../../data/text.json' with { type: 'json' }

// 庭を歩いている間に開く、戦う前の確かめ、戦った後、ひと休み、はじめの画面。どれも中身の文字列を返すだけで、働きは src/journey.ts

/** 文の中の {} を、前から順に埋める */
export const fill = (line: string, ...v: (string | number)[]): string => v.reduce<string>((s, x) => s.replace('{}', `${x}`), line)

/** 灯火の種と数の並び。have を渡すと、足りない種に印を付ける */
export const embers = (n: Record<string, number>, sign = '', have: Record<string, number> | null = null): string =>
  `<span class="embers">${Object.entries(n).filter(([, v]) => v > 0).map(([s, v]) => `<span class="${have && (have[s] ?? 0) < v ? 'short' : ''}">${emberMark(s)}<b>${sign}${v}</b></span>`).join('')}</span>`

/** 戦う前。お互いのコストと、相手の動きの巧みさと、勝つと手に入る物が、ここで全部わかる */
export function meetSheet(f: Field, p: Preview): string {
  const t = text.meet
  const k = f.keeper
  const pack = p.foes.length > 1
  const form = (id: string): string => f.data.forms[id].name
  const chips = k.party.map((y) => `<button data-do="ride" data-id="${y.id}" class="pick ${y.id === k.roster.lead ? 'on' : ''}" aria-pressed="${y.id === k.roster.lead}">${formMark(f.data, y.id)}<span>${k.title(y)}<small>${k.base(y).cost}</small></span></button>`).join('')
  const kinds = [...new Set(p.foes)]
  const rows = kinds.map((id) => {
    const n = p.foes.filter((v) => v === id).length
    const moves = f.lessons(id)
    return `<div class="lesson"><span class="foe">${formMark(f.data, id)}<b>${form(id)}</b>${n > 1 ? `×${n}` : ''}<small>${text.menu.cost}${f.data.forms[id].cost}</small></span>
      <ul>${(['near', 'mid', 'far'] as const).map((band) => `<li><b>${text.bands[band]}</b>${moves.filter((m) => m.band === band).map((m) => {
        const d = f.data.moves[m.move]
        return `<span class="${m.known ? 'known' : ''} ${d.kind}">${d.kind === 'big' ? `<small>${text.buttons.big}</small>` : ''}${d.name}${m.known ? `<small>${t.known}</small>` : d.rare ? `<small class="rare">${t.only}</small>` : ''}</span>`
      }).join('') || '<span class="known">—</span>'}</li>`).join('')}</ul></div>`
  }).join('')
  return `<div class="versus">
      <section class="self"><h3><b>${t.self}</b>${text.menu.cost}<em>${p.mine}</em></h3><div class="picks">${chips}</div><p>${pack ? t.pack : t.single}</p>
        <div class="acts"><button data-do="close">${t.no}</button><button data-do="go" class="main">${t.go}</button></div></section>
      <section class="foe"><h3><b>${t.foe}</b>${text.menu.cost}<em>${p.cost}</em><span>${t.skill} <em>${(t.levels as Record<string, string>)[p.spot.level]}</em></span></h3>
        ${p.over ? `<p class="over">${fill(t.over, f.growth.limit)}</p>` : ''}
        <div class="lessons" data-scroll>${rows}</div>
        <p class="win"><b>${t.win}</b>${embers(p.embers, '+')}<small>${t.learn}</small></p></section>
    </div>`
}

/** 戦った後。勝てば手に入った物、負ければその理由 */
export function spoilsSheet(f: Field, b: Battle, s: Spoils): string {
  const t = text.spoils
  const secs = `<small>${(b.tick / 60).toFixed(0)}秒</small>`
  const head = `<h2>${s.won ? text.result.win : b.winner === null ? text.result.draw : text.result.lose}${secs}</h2>`
  if (!s.spot) return `${head}${why(b, 0)}${tallies(b, 0)}<div class="acts"><button data-do="post">${t.post}</button><button data-do="again" class="main">${t.repeat}</button></div>`
  if (!s.won) return `${head}${why(b, 0)}${tallies(b, 0)}<div class="acts"><button data-do="close">${t.back}</button><button data-do="again" class="main">${t.again}</button></div>`
  const band = s.band && text.bands[s.band]
  const able = new Set(Object.keys(f.base.forms).filter((id) => !f.keeper.short(id))).size
  const got = s.learned
    ? `<p class="got">${fill(t.learned, band!, text.buttons[f.data.moves[s.learned.move].kind], f.data.moves[s.learned.move].name)}</p><p class="sub">${t.how}</p>`
    : band ? `<p class="sub">${fill(t.dup, band)}</p>` : ''
  return `${head}<p class="gain">${embers(s.embers, '+')}</p>${got}${able ? `<p class="sub">${fill(t.able, able)}</p>` : ''}
    <div class="acts"><button data-do="close" class="main">${t.next}</button></div>`
}

const sound = (on: boolean): string => `<button data-do="sound">${text.home.sound}:${on ? text.menu.on : text.menu.off}</button>`

/** ひと休み。fight: 戦っている途中か */
export function restSheet(fight: boolean, on: boolean, fps: number): string {
  const t = text.rest
  return `<h2>${t.title}</h2><p class="sub">描画 毎秒${fps}回</p><div class="acts">
    ${fight ? `<button data-do="quit">${t.quit}</button><button data-do="again">${t.again}</button>` : `<button data-do="home">${t.home}</button>`}${sound(on)}
    <button data-do="close" class="main">${t.resume}</button></div>`
}

/** はじめの画面。sure: 続きを消してよいかを確かめているところ */
export function homeSheet(saved: boolean, on: boolean, sure: boolean): string {
  const t = text.home
  const title = `<h1>${text.title}</h1><p class="sub">${t.lead}</p>`
  if (sure) return `${title}<p>${t.sure.replace('。', '。<br>')}</p><div class="acts"><button data-do="fresh">${t.yes}</button><button data-do="no" class="main">${t.no}</button></div>`
  return `${title}<div class="start">${saved ? `<button data-do="resume" class="main">${t.resume}</button>` : `<button data-do="fresh" class="main">${t.first}</button>`}
    <div class="acts">${saved ? `<button data-do="sure">${t.fresh}</button>` : ''}<button data-do="duel">${t.duel}</button>${sound(on)}</div></div><p class="ver">${text.subtitle}</p>`
}
