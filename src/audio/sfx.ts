import type { Move, ThingSpec } from '../sim/types.ts'

/** 技が届く広さ。大きい技ほど、低く重く鳴らす */
const reach = (m: Move): number => ('radius' in m.shape ? m.shape.radius : 'outer' in m.shape ? m.shape.outer : 40)

/**
 * 仮の効果音。音のファイルは使わず、その場で合成する。
 * 大技の音は、型や技の名前ではなく、技の部品(体の動き、形、残す物)で決める
 */
export class Sfx {
  enabled = true
  private ctx: AudioContext | null = null
  private out: GainNode | null = null
  private noiseBuf: AudioBuffer | null = null
  private last = new Map<string, number>()

  /** iPhoneでは、指で触れた瞬間にしか音を始められない */
  unlock(): void {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext({ latencyHint: 'interactive' })
        const comp = this.ctx.createDynamicsCompressor()
        this.out = this.ctx.createGain()
        this.out.gain.value = 0.5
        this.out.connect(comp).connect(this.ctx.destination)
        this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate)
        const d = this.noiseBuf.getChannelData(0)
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
      }
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {})
    } catch { /* 音が使えなくても遊べる */ }
  }

  private ready(key: string, gap: number): AudioContext | null {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return null
    const now = this.ctx.currentTime
    if (now - (this.last.get(key) ?? -1) < gap) return null
    this.last.set(key, now)
    return this.ctx
  }

  private chain(gain: number, at: number, attack: number, dur: number, pan: number): GainNode {
    const c = this.ctx!
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, at)
    g.gain.linearRampToValueAtTime(gain, at + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    const p = c.createStereoPanner()
    p.pan.value = Math.max(-0.7, Math.min(0.7, pan))
    g.connect(p).connect(this.out!)
    return g
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, pan = 0, delay = 0, attack = 0.004): void {
    const c = this.ctx!
    const at = c.currentTime + delay
    const o = c.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, at)
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + dur)
    o.connect(this.chain(gain, at, attack, dur, pan))
    o.start(at)
    o.stop(at + dur + 0.02)
  }

  private noise(f0: number, f1: number, q: number, dur: number, gain: number, pan = 0, delay = 0, attack = 0.004): void {
    const c = this.ctx!
    const at = c.currentTime + delay
    const s = c.createBufferSource()
    s.buffer = this.noiseBuf
    s.loop = true
    const f = c.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = q
    f.frequency.setValueAtTime(f0, at)
    f.frequency.exponentialRampToValueAtTime(f1, at + dur)
    s.connect(f).connect(this.chain(gain, at, attack, dur, pan))
    s.start(at, Math.random() * 0.5)
    s.stop(at + dur + 0.02)
  }

  // faint: 気力が足りない技。どれも短く小さく、音の高さが上がらず、力の抜けた感じにする
  swing(pan: number, faint: boolean): void {
    if (!this.ready('swing', 0.03)) return
    if (faint) this.noise(900, 500, 1.2, 0.08, 0.12, pan)
    else this.noise(700, 2200, 1.2, 0.12, 0.35, pan)
  }
  shoot(pan: number, faint: boolean): void {
    if (!this.ready('shoot', 0.03)) return
    if (faint) return this.tone('triangle', 620, 260, 0.08, 0.1, pan)
    this.tone('triangle', 1250, 420, 0.13, 0.28, pan)
    this.noise(3000, 900, 1, 0.07, 0.12, pan)
  }
  /** 大技の溜め。予備動作の長さに合わせて音が上がり、固まる所で鳴り方が変わる。固まってから体が動く音も、ここで重ねる */
  charge(pan: number, m: Move): void {
    if (!this.ready('charge', 0.05)) return
    const dur = m.windup / 60
    const lock = m.aimLock / 60
    const aim = Math.max(0, dur - lock)
    this.tone('sawtooth', 70, 210, dur, 0.16, pan, 0, dur * 0.6)
    this.tone('square', 880, 880, 0.07, 0.12, pan, aim)
    this.tone('square', 1175, 1175, 0.07, 0.1, pan, aim + 0.07)
    if (m.dash) this.noise(500, 2000, 1, lock, 0.1 + m.dash.max / 1000, pan, aim, lock * 0.6)
    if (m.path === 'leap') this.noise(260, 1500, 0.8, lock * 0.6, 0.28, pan, aim, 0.06)
    if (m.path === 'loop' && !m.times) this.tone('triangle', 420, 900, lock, 0.12, pan, aim, lock * 0.7)
    if (m.slip) this.tone('sine', 1300, 480, 0.18, 0.18, pan, m.slip.at / 60)
  }
  /** 大技が出た瞬間 */
  release(pan: number, m: Move): void {
    if (!this.ready('release', 0.05)) return
    const dur = m.active / 60
    // 後から当たる技と、物を置く技は、手を離れる音だけ
    if (m.delay !== undefined || m.shape.type === 'none') this.noise(1800, 700, 1.5, 0.12, 0.2, pan)
    else if (m.path === 'roll') {
      this.noise(150, 260, 0.8, dur + 0.1, 0.8, pan, 0, 0.05)
      this.tone('triangle', 74, 52, dur, 0.45, pan, 0, 0.03)
    } else if (m.times) {
      for (let i = 0; i < m.times; i++) this.noise(1700, 3600, 1.6, 0.08, 0.5, pan, (i * dur) / m.times)
    } else if (m.path === 'loop') {
      this.tone('triangle', 760, 230, 0.16, 0.3, pan)
      this.noise(2600, 800, 2, 0.13, 0.25, pan)
    } else if (m.next) {
      this.noise(900, 3200, 2, 0.14, 0.35, pan)
      this.tone('triangle', 480, 1100, 0.1, 0.14, pan)
    } else if (m.grow) {
      for (let i = 0; i < 4; i++) this.noise(420 + i * 130, 190, 1, 0.1, 0.45, pan, (i * dur) / 4)
      this.tone('sine', 120, 50, dur, 0.4, pan)
    } else if (m.pull) {
      this.noise(240, 900, 0.9, 0.3, 0.5, pan, 0, 0.2)
      this.tone('sine', 58, 120, 0.3, 0.6, pan, 0, 0.16)
    } else if (m.shape.type === 'line' && !m.dash) {
      this.tone('sine', 760, 540, 0.34, 0.35, pan)
      this.tone('sawtooth', 1520, 1080, 0.3, 0.1, pan)
    } else {
      this.thump(pan, reach(m), 1)
      if (m.shape.type === 'line') this.tone('square', 180, 560, 0.16, 0.18, pan)
    }
  }
  private thump(pan: number, size: number, gain: number): void {
    const k = 1 / Math.sqrt(Math.min(2, Math.max(0.5, size / 50)))
    this.tone('sine', 160 * k, 38, 0.42 / k, 0.75 * gain, pan)
    this.noise(900 * k, 120, 0.7, 0.34, 0.5 * gain, pan)
  }
  /** 離れた所で、後から当たり始めた */
  burst(pan: number, m: Move): void {
    if (!this.ready('burst', 0.05)) return
    if (m.shape.type === 'ring') {
      const dur = m.active / 60
      this.tone('sine', 1180, 390, dur, 0.24, pan, 0, 0.06)
      this.tone('sine', 1770, 590, dur, 0.1, pan, 0, 0.06)
      return
    }
    for (let i = 0; i < 3; i++) this.noise(500, 1900, 1.2, 0.09, 0.35, pan, i * 0.035)
    this.thump(pan, reach(m), 0.6)
  }
  /** 特性で、遅れて出る続き */
  echo(pan: number, faint: boolean): void {
    if (!this.ready('echo', 0.05)) return
    this.noise(1600, 2700, 2, 0.1, faint ? 0.06 : 0.16, pan)
    if (faint) return
    this.tone('sine', 1050, 1250, 0.1, 0.08, pan)
  }
  /** 物が場に出た。茂みとつるはよく出るので、かすかに */
  place(pan: number, t: ThingSpec): void {
    if (t.solid) { if (this.ready('place', 0.05)) this.noise(1600, 380, 0.8, 0.3, 0.3, pan, 0.03) }
    else if (t.shoots) { if (this.ready('bloom', 0.05)) [660, 880, 1175].forEach((f, i) => this.tone('sine', f, f, 0.16, 0.14, pan, i * 0.05)) }
    else if (t.lure) { if (this.ready('lure', 0.05)) this.tone('sine', 1500, 1050, 0.2, 0.12, pan) }
    else if (this.ready('rustle', 0.25)) this.noise(2600, 1500, 1.2, 0.14, 0.07, pan)
  }
  /** 物が壊れた */
  crumble(pan: number, t: ThingSpec): void { if (this.ready('crumble', 0.05)) this.noise(t.tough ? 700 : 1500, 200, 0.8, 0.26, t.solid ? 0.4 : 0.14, pan) }
  /** 飛ぶ技が、物に止められた */
  block(pan: number): void {
    if (!this.ready('block', 0.05)) return
    this.tone('triangle', 420, 260, 0.06, 0.22, pan)
    this.noise(1800, 900, 2, 0.05, 0.2, pan)
  }
  /** 置いた物が撃った */
  petal(pan: number): void {
    if (!this.ready('petal', 0.03)) return
    this.tone('sine', 1500, 900, 0.14, 0.18, pan)
    this.tone('sine', 2250, 1350, 0.1, 0.07, pan)
  }
  /** 踏ん張って受けた。当たった音より、低く詰まった音 */
  brace(pan: number): void {
    if (!this.ready('brace', 0.05)) return
    this.tone('triangle', 150, 90, 0.14, 0.5, pan)
    this.noise(500, 240, 1, 0.09, 0.35, pan)
  }
  /** 縛られた。2回きしむ */
  hold(pan: number): void {
    if (!this.ready('hold', 0.08)) return
    this.tone('triangle', 300, 560, 0.11, 0.26, pan)
    this.tone('triangle', 380, 690, 0.13, 0.26, pan, 0.1)
  }
  hit(pan: number, big: boolean, faint: boolean): void {
    if (!this.ready('hit', 0.03)) return
    if (faint) return this.noise(700, 300, 0.8, 0.06, 0.16, pan)
    this.tone('square', big ? 210 : 330, big ? 50 : 120, big ? 0.24 : 0.09, big ? 0.34 : 0.22, pan)
    this.noise(big ? 1400 : 2400, 300, 0.8, big ? 0.3 : 0.1, big ? 0.6 : 0.4, pan)
  }
  dodge(pan: number): void { if (this.ready('dodge', 0.05)) this.noise(400, 1500, 0.9, 0.16, 0.26, pan, 0, 0.03) }
  evade(pan: number): void { if (this.ready('evade', 0.12)) this.tone('sine', 900, 1500, 0.12, 0.2, pan) }
  /** 見切り。ふつうの回避と聞き分けられるよう、高い音を2つ重ねて鳴らす */
  just(pan: number): void {
    if (!this.ready('just', 0.12)) return
    this.tone('triangle', 1320, 1320, 0.1, 0.3, pan)
    this.tone('triangle', 1980, 1980, 0.26, 0.3, pan, 0.06)
    this.noise(5200, 7000, 2, 0.08, 0.16, pan)
  }
  /** 次の1体が降りてくる。大きい体ほど、低く重い音 */
  enter(pan: number, size: number): void {
    if (!this.ready('enter', 0.1)) return
    const k = 1 / Math.sqrt(size)
    this.tone('sine', 900 * k, 260 * k, 0.3, 0.2, pan)
    this.tone('sine', 170 * k, 46 * k, 0.3, 0.6, pan, 0.31)
    this.noise(700 * k, 160 * k, 0.7, 0.22, 0.35, pan, 0.31)
  }
  denied(): void {
    if (!this.ready('denied', 0.08)) return
    this.tone('square', 150, 130, 0.06, 0.16)
    this.tone('square', 120, 105, 0.08, 0.16, 0, 0.07)
  }
  /** 縛られていて、出せない */
  tied(): void {
    if (!this.ready('tied', 0.08)) return
    this.tone('triangle', 260, 340, 0.06, 0.2)
    this.tone('triangle', 340, 250, 0.08, 0.2, 0, 0.06)
  }
  band(): void { if (this.ready('band', 0.06)) this.tone('sine', 620, 700, 0.05, 0.1) }
  lock(): void { if (this.ready('lock', 0.05)) this.tone('triangle', 760, 1020, 0.08, 0.2) }
  ui(): void { if (this.ready('ui', 0.03)) this.tone('triangle', 520, 660, 0.07, 0.2) }
  // 庭を歩いている間の音
  /** 灯火を1つ拾った */
  pick(): void {
    if (!this.ready('pick', 0.04)) return
    this.tone('sine', 990, 1180, 0.12, 0.2)
    this.tone('sine', 1480, 1560, 0.2, 0.14, 0, 0.07)
  }
  /** 灯籠に火がともる。first: 石灯籠 */
  light(first: boolean): void {
    if (!this.ready('light', 0.1)) return
    this.noise(300, 1400, 0.8, 0.4, 0.26, 0, 0, 0.16)
    const notes = first ? [294, 440, 587, 880] : [440, 587]
    notes.forEach((f, i) => this.tone('sine', f, f, 0.9, 0.16, 0, 0.14 + i * 0.1, 0.05))
  }
  /** 火種が、別の1体に移った */
  swap(): void {
    if (!this.ready('swap', 0.05)) return
    this.noise(700, 2200, 1, 0.16, 0.16, 0, 0, 0.05)
    this.tone('sine', 560, 840, 0.14, 0.2, 0, 0.04)
  }
  /** 道をふさぐ物がくだけた */
  smash(): void {
    if (!this.ready('smash', 0.1)) return
    this.thump(0, 70, 0.8)
    for (let i = 0; i < 4; i++) this.noise(1500 - i * 260, 260, 0.9, 0.16, 0.34, 0, 0.05 + i * 0.06)
  }
  /** つるがのびて、体を運ぶ */
  glide(): void {
    if (!this.ready('glide', 0.1)) return
    this.tone('triangle', 260, 620, 0.3, 0.2)
    this.noise(800, 2600, 1.2, 0.6, 0.16, 0, 0.1, 0.2)
  }
  /** 戦いを挑んだ */
  meet(): void {
    if (!this.ready('meet', 0.2)) return
    this.tone('sine', 110, 82, 0.5, 0.5)
    this.tone('triangle', 330, 330, 0.12, 0.2, 0, 0.1)
    this.tone('triangle', 494, 494, 0.3, 0.2, 0, 0.24)
  }
  /** 生み出した、技を付けた */
  gain(): void { if (this.ready('gain', 0.05)) [587, 784, 1175].forEach((f, i) => this.tone('sine', f, f, 0.3, 0.17, 0, i * 0.07)) }
  end(win: boolean): void {
    if (!this.ready('end', 0.5)) return
    const notes = win ? [392, 494, 587, 784] : [392, 349, 294, 220]
    notes.forEach((f, i) => this.tone('triangle', f, f, 0.34, 0.26, 0, 0.35 + i * 0.13))
  }
}
