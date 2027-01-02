import type { Form, GameData, Move } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import { checkData, loadData } from '../sim/data.ts'
import text from '../../data/text.json' with { type: 'json' }

interface Row { path: string; label: string; step: number; min: number; max: number }
/** あり・なしで切り替える行 */
interface Toggle { path: string; label: string }
type Value = number | boolean
type Node = Record<string, unknown>

const KEY = 'yomori.tuning.2'

function at(data: GameData, path: string): { node: Node; key: string } {
  const p = path.split('.')
  let node = data as unknown as Node
  while (p.length > 1) node = node[p.shift()!] as Node
  return { node, key: p[0] }
}
const read = (d: GameData, path: string): Value => { const { node, key } = at(d, path); return node[key] as Value }

const COMMON: (Row | Toggle)[] = [
  { path: 'rules.just.on', label: '見切り(引きつけた回避で気力が戻る)' },
  { path: 'rules.just.ticks', label: '見切りになる長さ(1/60秒)', step: 1, min: 1, max: 10 },
  { path: 'rules.just.refund', label: '見切りで戻る気力(回避に使った分の倍)', step: 0.05, min: 0, max: 1.5 },
  { path: 'rules.backpedal', label: '後ろ歩きの速さ(倍)', step: 0.05, min: 0.2, max: 1 },
  { path: 'rules.accel', label: '動き出しの鋭さ', step: 100, min: 200, max: 3000 },
  { path: 'rules.bandMargin', label: '距離の境目の余裕', step: 1, min: 0, max: 20 },
  { path: 'rules.bufferTicks', label: '先行入力(1/60秒)', step: 1, min: 0, max: 20 },
  { path: 'rules.relief.wait', label: '倒れてから次が出るまで(1/60秒)', step: 10, min: 0, max: 240 },
  { path: 'rules.swarm.attackers', label: '群れで同時に攻めてくる数', step: 1, min: 1, max: 6 },
  { path: 'rules.swarm.bigs', label: '群れで同時に大技を構える数', step: 1, min: 1, max: 6 },
  { path: 'rules.swarm.open', label: '群れが空けておく角度(度)', step: 10, min: 0, max: 240 },
  { path: 'rules.energy.minMult', label: '気力0の威力(倍)', step: 0.05, min: 0.2, max: 1.5 },
  { path: 'rules.energy.maxMult', label: '気力満タンの威力(倍)', step: 0.05, min: 0.5, max: 2.5 },
]

/** 回避は種で決まる。同じ種の型すべてに効く */
function dodgeRows(d: GameData, species: string): Row[] {
  const p = `species.${species}.dodge`
  const s = d.species[species].dodge
  const rows: Row[] = [{ path: `${p}.cost`, label: '気力', step: 1, min: 0, max: 60 }, { path: `${p}.recovery`, label: '終わった後の隙', step: 1, min: 0, max: 60 }]
  if (s.distance) rows.push({ path: `${p}.distance`, label: '距離', step: 4, min: 8, max: 160 })
  if (s.invuln) rows.push({ path: `${p}.invuln`, label: '当たらない長さ', step: 1, min: 0, max: 30 })
  return rows
}

function formRows(id: string, f: Form): Row[] {
  const p = `forms.${id}`
  return [
    { path: `${p}.cost`, label: 'コスト', step: 5, min: 5, max: 60 },
    { path: `${p}.stats.hp`, label: '体力', step: 5, min: 20, max: 500 },
    { path: `${p}.stats.speed`, label: '移動の速さ', step: 4, min: 30, max: 260 },
    { path: `${p}.stats.turn`, label: '振り向く速さ', step: 0.5, min: 0.5, max: 24 },
    { path: `${p}.stats.regen`, label: '気力の回復(毎秒)', step: 1, min: 0, max: 60 },
    ...BANDS.filter((b) => b !== 'far').map((b) => ({ path: `${p}.bands.${b}`, label: `「${text.bands[b]}」の外側の端`, step: 2, min: 10, max: f.bands.far - 10 })),
  ]
}

function moveRows(id: string, m: Move): Row[] {
  const p = `moves.${id}`
  const s = m.shape
  const reach = 'range' in s ? 'range' : s.type === 'circle' ? 'radius' : 'outer'
  const rows: Row[] = [
    { path: `${p}.power`, label: '威力', step: 1, min: 0, max: 120 },
    { path: `${p}.cost`, label: '気力', step: 1, min: 0, max: 100 },
    { path: `${p}.windup`, label: '出るまで(1/60秒)', step: 1, min: m.aimLock, max: 120 },
    { path: `${p}.recovery`, label: '出した後の隙', step: 1, min: 0, max: 120 },
    { path: `${p}.shape.${reach}`, label: reach === 'radius' ? '範囲の広さ' : '射程', step: reach === 'radius' ? 2 : 4, min: 10, max: 480 },
    { path: `${p}.knock`, label: '押し返し', step: 4, min: 0, max: 240 },
  ]
  if (s.type === 'shot') rows.push({ path: `${p}.shape.speed`, label: '飛ぶ速さ', step: 10, min: 40, max: 900 })
  if (m.dash) rows.push({ path: `${p}.dash.max`, label: '踏み込み', step: 4, min: 0, max: 200 })
  return rows
}

/** 遊びながら値を変える画面。変えた値だけを書き出して、Claude に渡せる */
export class Tuning {
  changed: Record<string, Value> = {}
  onClose: () => void = () => {}
  private data: GameData
  private base = loadData()
  private el: HTMLElement
  private tab = 'common'

  constructor(el: HTMLElement, data: GameData) {
    this.el = el
    this.data = data
    try { this.changed = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Value> } catch { /* 保存が使えない環境 */ }
    for (const [path, v] of Object.entries(this.changed)) {
      try {
        const { node, key } = at(data, path)
        if (typeof node[key] === typeof v && (typeof v === 'boolean' || Number.isFinite(v))) node[key] = v
        else delete this.changed[path]
      } catch { delete this.changed[path] }
    }
    el.addEventListener('click', (e) => this.click(e))
  }

  private save(): void { try { localStorage.setItem(KEY, JSON.stringify(this.changed)) } catch { /* 保存できなくても続ける */ } }

  open(): void { this.el.hidden = false; this.draw() }

  private set(path: string, v: Value): void {
    const { node, key } = at(this.data, path)
    node[key] = v
    if (v === read(this.base, path)) delete this.changed[path]
    else this.changed[path] = v
    this.save()
  }

  /** 渡す文字。前の値と後の値を並べる */
  report(): string {
    return JSON.stringify(Object.fromEntries(Object.entries(this.changed).map(([p, v]) => [p, { 前: read(this.base, p), 後: v }])), null, 1)
  }

  private rows(): { title: string; rows: (Row | Toggle)[] }[] {
    if (this.tab === 'common') return [{ title: '', rows: COMMON }]
    const f = this.data.forms[this.tab]
    const kind = this.data.species[f.main]
    const out: { title: string; rows: (Row | Toggle)[] }[] = [{ title: '体', rows: formRows(this.tab, f) }, { title: `回避(種が${kind.name}の型すべて)`, rows: dodgeRows(this.data, f.main) }]
    for (const b of BANDS) {
      for (const id of [f.moves[b].normal, f.moves[b].big]) {
        if (!id) continue
        const m = this.data.moves[id]
        out.push({ title: `${text.bands[b]} ${m.kind === 'big' ? text.buttons.big : text.buttons.normal}「${m.name}」`, rows: moveRows(id, m) })
      }
    }
    return out
  }

  private draw(keep = false): void {
    const scroll = keep ? (this.el.querySelector('.rows')?.scrollTop ?? 0) : 0
    const t = text.tuning
    const { forms, species } = this.data
    // 16の型は1列に並ばないので、メインの種を選んでから、その種の4つの型を選ぶ
    const main = forms[this.tab]?.main
    const of = (s: string): string[] => Object.keys(forms).filter((id) => forms[id].main === s)
    const tab = (id: string, name: string, on: boolean): string => `<button data-tab="${id}" class="${on ? 'on' : ''}" aria-pressed="${on}">${name}</button>`
    const warn = checkData(this.data)
    const n = Object.keys(this.changed).length
    this.el.innerHTML = `
      <header><div class="tabs">${tab('common', '共通', !main)}${Object.keys(species).map((s) => tab(of(s)[0], species[s].name, s === main)).join('')}</div>
        <div class="tabs">${main ? of(main).map((id) => tab(id, forms[id].name, id === this.tab)).join('') : ''}</div>
        <button data-do="close" class="main">${t.close}</button></header>
      <div class="rows">${warn.length ? `<p class="warn">${warn.join('<br>')}</p>` : ''}${this.rows().map((g) => `
        <section>${g.title ? `<h3>${g.title}</h3>` : ''}${g.rows.map((r) => this.row(r)).join('')}</section>`).join('')}
        <p class="note">${t.restartNote}</p></div>
      <footer><span class="count">${n ? `${n}か所を変更中` : t.nothing}</span>
        <button data-do="reset" ${n ? '' : 'disabled'}>${t.reset}</button><button data-do="copy" ${n ? '' : 'disabled'}>${t.copy}</button></footer>`
    this.el.querySelector('.rows')!.scrollTop = scroll
  }

  private row(r: Row | Toggle): string {
    const v = read(this.data, r.path)
    const b = read(this.base, r.path)
    if (!('step' in r)) {
      return `<div class="row switch${v !== b ? ' changed' : ''}"><span>${r.label}</span>
        <button data-path="${r.path}" data-to="1" class="${v ? 'on' : ''}">${text.tuning.on}</button><button data-path="${r.path}" data-to="0" class="${v ? '' : 'on'}">${text.tuning.off}</button></div>`
    }
    return `<div class="row${v !== b ? ' changed' : ''}"><span>${r.label}</span>
      <button data-path="${r.path}" data-dir="-1" aria-label="${r.label}を減らす">−</button><output>${+Number(v).toFixed(2)}${v !== b ? `<small>元 ${b}</small>` : ''}</output>
      <button data-path="${r.path}" data-dir="1" aria-label="${r.label}を増やす">+</button></div>`
  }

  private click(e: Event): void {
    const el = (e.target as HTMLElement).closest('button')
    if (!el) return
    const d = el.dataset
    if (d.tab) { this.tab = d.tab; this.draw(); return }
    if (d.path) {
      const r = this.rows().flatMap((g) => g.rows).find((x) => x.path === d.path)!
      if ('step' in r) this.set(r.path, +Math.min(r.max, Math.max(r.min, Number(read(this.data, r.path)) + r.step * Number(d.dir))).toFixed(3))
      else this.set(r.path, d.to === '1')
      this.draw(true)
      return
    }
    if (d.do === 'close') { this.el.hidden = true; this.onClose() }
    if (d.do === 'reset') {
      for (const p of Object.keys(this.changed)) this.set(p, read(this.base, p))
      this.draw(true)
    }
    if (d.do === 'copy') void this.copy()
  }

  private async copy(): Promise<void> {
    const note = this.el.querySelector('.count')!
    try {
      await navigator.clipboard.writeText(this.report())
      note.textContent = text.tuning.copied
    } catch {
      note.textContent = text.tuning.copyFailed
      const box = document.createElement('textarea')
      box.readOnly = true
      box.value = this.report()
      const rows = this.el.querySelector('.rows')!
      rows.prepend(box)
      rows.scrollTop = 0
      box.select()
    }
  }
}
