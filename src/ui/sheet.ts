/** 押された物に付いていた印(data-…)を受け取る。input: 文字を入れる欄なら、その中身 */
export type OnPress = (d: DOMStringMap, input: string) => void

/** 庭を歩いている間に開く画面の土台。1度に1枚だけ開く */
export class Sheet {
  private el: HTMLElement
  private on: OnPress = () => {}
  /** 画面のどこかを押すたびに呼ぶ。音に使う */
  onTap: () => void = () => {}

  constructor(el: HTMLElement) {
    this.el = el
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (!b) return
      this.onTap()
      this.on(b.dataset, '')
    })
    // 1文字ごとに受け取る。欄を離れるまで待つと、離れるために押したボタンが効かなくなる
    el.addEventListener('input', (e) => { const i = e.target as HTMLInputElement; if (i.dataset.act) this.on(i.dataset, i.value) })
    // 文字盤を出したときにずれた画面を戻す
    el.addEventListener('focusout', () => scrollTo(0, 0))
  }

  /** kind: 見た目の分け方(style.css) */
  open(kind: string, html: string, on: OnPress): void {
    // 同じ画面を描き直すときは、送った位置を保つ
    const at = this.el.className === `panel menu ${kind}` ? [...this.el.querySelectorAll('[data-scroll]')].map((o) => o.scrollTop) : []
    this.el.className = `panel menu ${kind}`
    this.el.innerHTML = html
    this.on = on
    this.el.hidden = false
    this.el.querySelectorAll('[data-scroll]').forEach((o, i) => { o.scrollTop = at[i] ?? 0 })
  }

  close(): void { this.el.hidden = true; this.el.innerHTML = ''; this.on = () => {} }
}
