import * as THREE from 'three'

const MAX = 220

/** 粒。命中の火花、土ぼこり、飛ぶ技の尾に使う */
export class Particles {
  points: THREE.Points
  private pos = new Float32Array(MAX * 3)
  private col = new Float32Array(MAX * 3)
  private size = new Float32Array(MAX)
  private vel = new Float32Array(MAX * 3)
  private life = new Float32Array(MAX)
  private full = new Float32Array(MAX)
  private base = new Float32Array(MAX)
  private gravity = new Float32Array(MAX)
  private next = 0
  constructor() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3))
    g.setAttribute('col', new THREE.BufferAttribute(this.col, 3))
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1))
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: `attribute vec3 col; attribute float size; varying vec3 vC;
        void main(){ vC = col; gl_PointSize = floor(size + 0.5); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); if (size < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: `varying vec3 vC; void main(){ gl_FragColor = vec4(vC, 1.0); }`,
    }))
    this.points.frustumCulled = false
  }
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, c: THREE.Color, gravity = 0): void {
    const i = this.next
    this.next = (i + 1) % MAX
    this.pos.set([x, y, z], i * 3)
    this.vel.set([vx, vy, vz], i * 3)
    this.col.set([c.r, c.g, c.b], i * 3)
    this.life[i] = this.full[i] = life
    this.base[i] = size
    this.gravity[i] = gravity
  }
  burst(x: number, y: number, z: number, dx: number, dz: number, n: number, speed: number, size: number, c: THREE.Color): void {
    for (let i = 0; i < n; i++) {
      const a = Math.atan2(dz, dx) + (Math.random() - 0.5) * 2.4
      const v = speed * (0.35 + Math.random() * 0.65)
      this.add(x, y, z, Math.cos(a) * v, 20 + Math.random() * speed * 0.5, Math.sin(a) * v, 0.16 + Math.random() * 0.2, size * (0.6 + Math.random() * 0.6), c, 260)
    }
  }
  clear(): void { this.life.fill(0); this.size.fill(0) }
  update(dt: number): void {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) { this.size[i] = 0; continue }
      this.life[i] -= dt
      const k = i * 3
      this.vel[k + 1] -= this.gravity[i] * dt
      for (let j = 0; j < 3; j++) this.pos[k + j] += this.vel[k + j] * dt
      if (this.pos[k + 1] < 0.5) this.pos[k + 1] = 0.5
      this.size[i] = this.life[i] > 0 ? Math.max(1, this.base[i] * (this.life[i] / this.full[i])) : 0
    }
    for (const n of ['position', 'col', 'size']) this.points.geometry.attributes[n].needsUpdate = true
  }
}
