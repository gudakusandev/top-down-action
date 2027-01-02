// 計算部分で使う型。単位と座標は docs/CONVENTIONS.md を参照。

export type Band = 'near' | 'mid' | 'far'
export const BANDS: readonly Band[] = ['near', 'mid', 'far']
export type Kind = 'normal' | 'big'

export interface ArcShape { type: 'arc'; inner: number; outer: number; halfAngle: number }
export interface LineShape { type: 'line'; inner: number; outer: number; halfWidth: number }
export interface CircleShape {
  type: 'circle'
  /** self: 自分の足元 / target: ロック中の相手の位置 */
  at: 'self' | 'target'
  minRange?: number
  range?: number
  radius: number
}
export interface ShotShape { type: 'shot'; speed: number; radius: number; range: number }
export type Shape = ArcShape | LineShape | CircleShape | ShotShape

export interface Move {
  name: string
  kind: Kind
  cost: number
  power: number
  windup: number
  active: number
  recovery: number
  /** active の何ティック前に、向きと狙う位置を固めるか */
  aimLock: number
  dash?: { max: number; stopGap: number }
  shape: Shape
  stun: number
  knock: number
  hitstop: number
  /** 技を出している間の移動の速さ(割合) */
  moveScale: number
}

export interface Form {
  name: string
  size: string
  radius: number
  cost: number
  /** turn: 向きを変える速さ(1秒あたりラジアン)。大きい型ほど遅く、背中に回られやすい */
  stats: { hp: number; speed: number; power: number; regen: number; turn: number }
  best: Band
  worst: Band
  bands: Record<Band, number>
  moves: Record<Band, { normal: string; big: string | null }>
  /** shape: 体の形 / main, sub: 体の色と、飾りの色に使う種 */
  look: { shape: string; main: string; sub: string }
}

/** 見切り:当たる寸前の回避で気力が戻る。ticks は、回避を始めてから何ティック以内に当たるはずだったか */
export interface JustDodge { on: boolean; ticks: number; energy: number }

export interface Rules {
  title: string
  view: { pitchDeg: number; baseWidth: number; baseHeight: number; minViewHeight: number; maxViewWidth: number }
  arenaRadius: number
  startGap: number
  bandMargin: number
  bufferTicks: number
  accel: number
  /** ロック中の相手から真っすぐ離れるときの速さ(割合)。横移動は1 */
  backpedal: number
  energy: { max: number; start: number; minMult: number; maxMult: number }
  /** size: 吹き飛ぶ距離に、撃つ側と受ける側の大きさの比の平方根を掛ける。その下限と上限 */
  stagger: { guardTicks: number; knockDecay: number; size: { min: number; max: number } }
  dodge: { cost: number; ticks: number; invuln: number; recovery: number; distance: number; just: JustDodge }
  /** 攻撃範囲を固める直前に、向き直れる量。型の向きを変える速さの、何ティック分か */
  aimTurnTicks: number
  /** ロック切り替えは、まず一番近い敵へ。この間にもう一度押すと、時計回りで次の敵へ移る */
  lockCycleTicks: number
  /** 重なった体が、1ティックに押し戻される長さの上限 */
  pushMax: number
  /** wait: 倒れてから次が出るまで / enter: 出てくる間。無敵で、何もできない */
  relief: { wait: number; enter: number }
  /** limits: 合計コストの上限(最初、終盤) / max: 編成の体数の上限 */
  team: { limits: number[]; max: number }
  /** 群れの動きの決まり。attackers: 同時に攻撃する数 / bigs: 同時に大技を構える数 / open: 必ず空けておく角度(度) / turn: 1体が前に居続ける長さ / packs: 選べる群れ */
  swarm: { attackers: number; bigs: number; open: number; turn: number; packs: { name: string; team: string[] }[] }
  /** 1対1の時間切れ。編成や群れでは、両方の合計の体数に応じて延ばす */
  maxTicks: number
}

export interface AiProfile {
  idle: boolean
  reaction: number
  /** 殴られてから、切り返しを押すまで(ティック)。身構えているので、見て反応するより短くてよい */
  reflex: number
  dodgeSkill: number
  interval: number[]
  normalEnergy: number
  /** 横へ歩いてよけ続ける相手に弾を撃つのに要る気力。normalEnergy の方が大きければ、そちらを使う */
  hold: number
  bigEnergy: number
  bigChance: number
  risk: number
  restBelow: number
  /** best: 当てやすく当たりにくい距離 / edge: 気力が回復する範囲でいちばん遠く */
  spacing: string
  strafe: number
  /** 遠いとき、回避で距離を詰める割合 */
  dashIn: number
  /** 苦手な距離まで近づかれたとき、回避で抜け出す割合(約0.3秒ごとに判断) */
  dashOut: number
  /** ひるみが解けた直後に切り返す割合。大技が届けば大技、届かなければ通常技 */
  counter: number
  /** 相手が攻め続けていない間は、切り返す割合にこれを掛ける。1なら、いつも同じ割合で返す */
  calm: number
  /** 自分の技が当たったとき、間を置かずに続ける割合 */
  follow: number
  /** 切り返しの出るタイミングの散らばり。0 はいつも最速 */
  vary: number
  /** 大技は、よける割合をこれだけ上乗せする */
  wary: number
  /** 相手が大技をくり返すたびに、よける割合へ足す量(15秒で忘れる) */
  habit: number
  /** 味方の大技の範囲に居るとき、歩いて離れる割合 */
  mind: number
}

export interface GameData {
  rules: Rules
  forms: Record<string, Form>
  moves: Record<string, Move>
  ai: Record<string, AiProfile>
}

/** 1ティック分の入力。プレイヤーもAIもこれだけで動かす。ボタンは押した瞬間だけ true */
export interface Input {
  mx: number
  mz: number
  normal: boolean
  big: boolean
  dodge: boolean
  lock: boolean
}
export const NO_INPUT: Input = { mx: 0, mz: 0, normal: false, big: false, dodge: false, lock: false }

export type Action =
  | { type: 'idle' }
  | {
      type: 'move'
      moveId: string
      t: number
      mult: number
      aimed: boolean
      aimX: number
      aimZ: number
      dashLeft: number
      dashPerTick: number
      hit: number[]
      serial: number
    }
  /** x0/z0: 回避を始めた場所。just: この回避で、もう見切ったか */
  | { type: 'dodge'; t: number; dx: number; dz: number; x0: number; z0: number; just: boolean }
  | { type: 'stun'; t: number; ticks: number }
  | { type: 'down'; t: number }
  /** 次の1体が出てくる間。無敵で、何もできない */
  | { type: 'enter'; t: number }

export type Buffered = { button: 'move'; moveId: string; age: number } | { button: 'dodge'; age: number }

export interface Unit {
  id: number
  team: number
  /** その側で何番目に出た個体か。0から */
  slot: number
  formId: string
  x: number
  z: number
  /** 1ティック前の位置。表示の補間用 */
  px: number
  pz: number
  vx: number
  vz: number
  kx: number
  kz: number
  facing: number
  pfacing: number
  hp: number
  /** 出たときの体力。途中で調整の値を変えても、この対戦の間は変わらない */
  maxHp: number
  energy: number
  targetId: number
  /** 最後にロック切り替えを押した時刻 */
  lockTick: number
  band: Band
  outOfRange: boolean
  action: Action
  freeze: number
  staggerGuard: number
  buffer: Buffered | null
  /** 気力の回復が続いているか(どちらかの技が届く距離か) */
  engaged: boolean
}

export interface Shot {
  id: number
  ownerId: number
  team: number
  moveId: string
  mult: number
  x: number
  z: number
  px: number
  pz: number
  dx: number
  dz: number
  left: number
  age: number
}

export type SimEvent =
  | { type: 'moveStart'; unit: number; moveId: string }
  | { type: 'active'; unit: number; moveId: string }
  | { type: 'hit'; from: number; to: number; moveId: string; damage: number; x: number; z: number; ko: boolean }
  | { type: 'evade'; unit: number; just: boolean }
  | { type: 'dodge'; unit: number }
  | { type: 'denied'; unit: number; reason: 'energy' | 'worstBand'; button: 'big' | 'dodge' }
  | { type: 'band'; unit: number; band: Band }
  | { type: 'lock'; unit: number; target: number }
  | { type: 'enter'; unit: number }
  | { type: 'end'; winner: number | null }

export interface HitRecord { tick: number; from: number; to: number; moveId: string; damage: number }
