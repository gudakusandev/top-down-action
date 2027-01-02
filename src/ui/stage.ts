/** 画面の置き方。縦向きのときは、ゲーム側を90度回して横長にする */
export class Stage {
  root: HTMLElement
  width = 0
  height = 0
  rotated = false
  onResize: () => void = () => {}

  constructor(root: HTMLElement) {
    this.root = root
    const fit = (): void => { this.fit(); this.onResize() }
    addEventListener('resize', fit)
    addEventListener('orientationchange', () => setTimeout(fit, 250))
    this.fit()
  }

  fit(): void {
    const w = innerWidth
    const h = innerHeight
    this.rotated = h > w
    this.width = this.rotated ? h : w
    this.height = this.rotated ? w : h
    const s = this.root.style
    s.width = `${this.width}px`
    s.height = `${this.height}px`
    s.transform = this.rotated ? `translateX(${w}px) rotate(90deg)` : 'none'
    s.setProperty('--k', String(this.scale))
    // 画面の寸法の条件(@media)は、回した後の向きを見てくれないので、狭いときの詰め方は、この印で切り替える
    this.root.classList.toggle('narrow', this.width < 800)
    this.root.classList.toggle('low', this.height < 360)
  }

  /** ボタンや文字の大きさの倍率 */
  get scale(): number { return Math.min(1.35, Math.max(0.8, this.height / 350)) }

  /** 画面の座標を、回した後のゲーム側の座標に直す */
  toLocal(x: number, y: number): { x: number; y: number } {
    return this.rotated ? { x: y, y: innerWidth - x } : { x, y }
  }
}
