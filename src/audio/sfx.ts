/** 仮の効果音。音のファイルは使わず、その場で合成する */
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

  swing(pan: number): void { if (this.ready('swing', 0.03)) this.noise(700, 2200, 1.2, 0.12, 0.35, pan) }
  shoot(pan: number): void {
    if (!this.ready('shoot', 0.03)) return
    this.tone('triangle', 1250, 420, 0.13, 0.28, pan)
    this.noise(3000, 900, 1, 0.07, 0.12, pan)
  }
  /** 大技の溜め。予備動作の長さに合わせて音が上がり、固まる所で鳴り方が変わる */
  charge(pan: number, dur: number, lock: number): void {
    if (!this.ready('charge', 0.05)) return
    this.tone('sawtooth', 70, 210, dur, 0.16, pan, 0, dur * 0.6)
    this.tone('square', 880, 880, 0.07, 0.12, pan, Math.max(0, dur - lock))
    this.tone('square', 1175, 1175, 0.07, 0.1, pan, Math.max(0, dur - lock) + 0.07)
  }
  release(pan: number): void {
    if (!this.ready('release', 0.05)) return
    this.tone('sine', 160, 38, 0.42, 0.75, pan)
    this.noise(900, 120, 0.7, 0.34, 0.5, pan)
  }
  hit(pan: number, big: boolean): void {
    if (!this.ready('hit', 0.03)) return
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
  band(): void { if (this.ready('band', 0.06)) this.tone('sine', 620, 700, 0.05, 0.1) }
  lock(): void { if (this.ready('lock', 0.05)) this.tone('triangle', 760, 1020, 0.08, 0.2) }
  ui(): void { if (this.ready('ui', 0.03)) this.tone('triangle', 520, 660, 0.07, 0.2) }
  end(win: boolean): void {
    if (!this.ready('end', 0.5)) return
    const notes = win ? [392, 494, 587, 784] : [392, 349, 294, 220]
    notes.forEach((f, i) => this.tone('triangle', f, f, 0.34, 0.26, 0, 0.35 + i * 0.13))
  }
}
