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
/** count と fan(度)があれば、扇に分かれて飛ぶ */
export interface ShotShape { type: 'shot'; speed: number; radius: number; range: number; count?: number; fan?: number }
/** 狙った所に、向きと直角に横たわる帯 */
export interface BarShape { type: 'bar'; at: 'target'; minRange?: number; range: number; halfLength: number; halfWidth: number }
/** 狙った所のまわりに散らばる円。spots は[前, 横]のずれ */
export interface ClusterShape { type: 'cluster'; at: 'target'; minRange?: number; range: number; radius: number; spots: [number, number][] }
/** 狙った所を囲む輪。当たる間に、radius から真ん中まで縮む。open(度)は、撃った側に空いた切れ目の、半分の角度 */
export interface RingShape { type: 'ring'; at: 'target'; minRange?: number; range: number; radius: number; thick: number; open: number }
/** 当たる所がない。物を置くだけの技。range は、置いた物が届く目安 */
export interface NoShape { type: 'none'; range: number }
export type Shape = ArcShape | LineShape | CircleShape | ShotShape | BarShape | ClusterShape | RingShape | NoShape

/**
 * 体の動き。どれも範囲が固まってから動く。
 * roll: 範囲の直線を転がり抜ける / leap: 空中を通って、狙った所へ落ちる / loop: 狙った所のまわりを回る / behind: 消えて、狙った相手の背後へ
 */
export type Path = 'roll' | 'leap' | 'loop' | 'behind'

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
  /** 固有の大技。サブの特性は効かない。押す距離は、体の大きさによらない */
  unique?: boolean
  /** どの型も、初めからは持っていない。珍しい組み合わせの野生だけが持つ */
  rare?: boolean
  path?: Path
  /** 体ごと移る技(behind)が届く距離 */
  range?: number
  /** loop で回る回数 */
  turns?: number
  /** out: 直線が、active の間に根もとから先へ伸びる */
  grow?: 'out'
  /** active をこの数に分け、1つごとに1回当たる */
  times?: number
  /** behind: 構え始めて at ティック後に消え、ticks の後に相手の背後へ出る。そこから、固まるまでは向きを合わせる */
  slip?: { at: number; ticks: number }
  /** 当たり終えて wait ティック立ち止まった後、後ろへ跳ぶ。dist が負なら前へ。その間にひるむか、次の技へ続けば跳ばない */
  away?: { wait: number; dist: number; ticks: number }
  /** 体から離れ、撃ってからこの長さの後に当たる。撃った側は先に動ける。倒れても止まらない */
  delay?: number
  /** 引き寄せる長さの上限。押す代わりに引く */
  pull?: number
  /** 縛る長さ */
  hold?: number
  /** 当たったら続けて出る技 */
  next?: string
  /** 残す物(data/things.json) */
  leave?: string
}

/**
 * 回避。step: 動いてすり抜ける / blink: 消えて、離れた所に現れる / brace: 動かずに耐える。
 * どれも、始めてすぐに当たるはずだった攻撃は、見切りになる
 */
export interface DodgeSpec {
  kind: 'step' | 'blink' | 'brace'
  cost: number
  ticks: number
  invuln: number
  recovery: number
  distance: number
  /** brace: 耐えている間に受ける傷の割合 */
  guard?: number
  /** 続けて出せる回数。最後の1回の後は tired だけ隙ができる */
  chain?: number
  tired?: number
  /** 相手から離れる側の半分へだけ動ける */
  back?: boolean
  /** 元の場所に残す物 */
  leave?: string
}

/** サブで決まる特性。固有の大技のほかの技に効く */
export interface Trait {
  /** ひるませたときに、押し出す距離へ足す長さ。飛ぶ技(shot)は弱い */
  push?: { body: number; shot: number }
  /** 当てた相手の足元に残す物 */
  leave?: string
  /** 当てると、隙が recovery 倍に縮み、ticks の間だけ、相手へ寄る速さと横へ動く速さが speed 倍になる */
  quick?: { recovery: number; ticks: number; speed: number }
  /** delay だけ遅れて、同じ技の続きが step だけ遠くに出る */
  echo?: { delay: number; step: number; power: number }
}

export interface Species { name: string; size: string; radius: number; dodge: DodgeSpec; trait: Trait }

/** 場に残る物 */
export interface ThingSpec {
  name: string
  radius: number
  /** 壁の長さの半分。無ければ丸い */
  halfLength?: number
  life: number
  /** 同じ側が同時に置ける数。超えたら古い物から消える */
  max: number
  /** 体を通さない相手 */
  solid?: 'all' | 'foe'
  /** 飛ぶ技を止める相手 */
  stops?: 'all' | 'foe'
  /** 上に居る相手の側の、歩く速さの倍率。大きい体ほど効きが弱い */
  slow?: number
  /** 丈夫さ。相手の技が触れるたびに rules.wear だけ減る。無ければ壊れない */
  hp?: number
  /** 大技でしか傷つかない */
  tough?: boolean
  /** 置いた者をロックしている相手の、向きだけを引きつける */
  lure?: boolean
  /** 狙って撃つ。lock は、撃つ何ティック前に向きを固めるか */
  shoots?: { move: string; first: number; every: number; times: number; lock: number }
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
  /** メインとサブの種。体、回避、特性、色を決める */
  main: string
  sub: string
  /** 付け替えた技ごとの、威力の割合。書いていない技は1 */
  lent?: Record<string, number>
}

/** 見切り:当たる寸前の回避で、使った気力のうち refund の割合が戻る。ticks は、回避を始めてから何ティック以内に当たるはずだったか */
export interface JustDodge { on: boolean; ticks: number; refund: number }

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
  /** faint: 気力が足りない通常技の、威力の下限(割合) */
  energy: { max: number; start: number; minMult: number; maxMult: number; faint: number }
  /** size: 吹き飛ぶ距離に、撃つ側と受ける側の大きさの比の平方根を掛ける。その下限と上限 / normalKnock: 通常技で押せる距離の上限 */
  stagger: { guardTicks: number; knockDecay: number; size: { min: number; max: number }; normalKnock: number }
  /** 回避そのものは data/species.json。見切りの決まりは、どの回避でも同じ */
  just: JustDodge
  /** 縛りが解けてから、次に縛られるまでの長さ */
  holdGuard: number
  /** おとりに引きつけられてから、次に引きつけられるまでの長さ */
  lureGuard: number
  /** 場に残った物が、敵の技に触れて傷む量。弾は、1回に撃つ数で分ける */
  wear: { normal: number; shot: number; big: number }
  /** 相手が場に居なくなったとき、残した物が残れる長さの上限 */
  leftover: number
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
  /** 得意な距離に居たがる強さ。固有の大技を見せるため */
  home: number
  /** 得意な距離で、大技を出す割合に掛ける数 */
  show: number
  /** 大技は、よける割合をこれだけ上乗せする */
  wary: number
  /** 相手が大技をくり返すたびに、よける割合へ足す量(15秒で忘れる) */
  habit: number
  /** 味方の大技の範囲に居るとき、歩いて離れる割合 */
  mind: number
}

export interface GameData {
  rules: Rules
  species: Record<string, Species>
  things: Record<string, ThingSpec>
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
      /** 踏み込む向き。戦場の端では、体の向きとは違う */
      dashWay: number
      hit: number[]
      serial: number
      /** 範囲を固めた時の場所。体の動く技は、ここを起点にする */
      x0: number
      z0: number
      /** roll: 実際に転がる長さ */
      span: number
      /** 何回目の当たりか */
      part: number
      /** 特性で、隙が縮んだか */
      quick: boolean
      /** 当たったので、次の技へ続く */
      chain: boolean
      /** 続きの技が狙う相手。無ければ -1 で、ロック中の相手を狙う */
      focus: number
    }
  /** x0/z0: 回避を始めた場所。just: この回避で、もう見切ったか。n: 続けて何回目か */
  | { type: 'dodge'; t: number; dx: number; dz: number; x0: number; z0: number; just: boolean; n: number }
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
  /** 縛られている残り。解けた後、次に縛られるまでの残り */
  held: number
  holdGuard: number
  /** 次におとりに引きつけられるまでの残り */
  lureGuard: number
  /** 特性で、すばやく歩ける残り */
  rush: number
  /** 踏ん張って受けた技の番号。同じ技の残りの当たりも、踏ん張ったことになる */
  soaked: number
  /** いちばん最近ひるまされた技の番号 */
  reeled: number
}

/** 体から離れて、後から当たる攻撃。置いた個体が倒れても残る */
export interface Blow {
  id: number
  ownerId: number
  team: number
  moveId: string
  mult: number
  shape: Shape
  pose: Pose
  /** 出してからの長さ。wait を過ぎると当たり始める */
  t: number
  wait: number
  active: number
  hit: number[]
  /** 特性による、技の続き */
  echo: boolean
  /** 出した技の番号 */
  serial: number
}

/** 場に残っている物 */
export interface Thing {
  id: number
  kind: string
  ownerId: number
  team: number
  x: number
  z: number
  /** 壁の向き(長い方)。撃つ物は、狙った向き */
  angle: number
  t: number
  /** 消える時刻(t がここに来たら) */
  life: number
  hp: number
  /** 撃つ物の、威力の倍率 */
  mult: number
  /** この物を置いた技の番号。技で置いた物でなければ0 */
  serial: number
  /** 撃つ物が、次の相手が出てくるのを待っている残り */
  wait: number
  /** おとりに引きつけられた相手 */
  prey: number[]
  /** 相手の側が空の時に場にあった。残る時間が短くなっている */
  fading: boolean
  /** もとからある地形は、大きさが1つずつ違うので、自分の性質を持つ */
  spec?: ThingSpec
}

/** 技を出す位置と向き。aimX/aimZ は狙う位置(at: target の形で使う) */
export interface Pose { x: number; z: number; facing: number; radius: number; aimX: number; aimZ: number }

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
  /** 撃った体の芯 */
  ox: number
  oz: number
  dx: number
  dz: number
  left: number
  age: number
  /** 撃った技の番号。当たったときに、その技の隙を縮めるため */
  serial: number
}

export type SimEvent =
  | { type: 'moveStart'; unit: number; moveId: string }
  | { type: 'active'; unit: number; moveId: string; faint: boolean }
  | { type: 'hit'; from: number; to: number; moveId: string; damage: number; x: number; z: number; ko: boolean; faint: boolean }
  | { type: 'evade'; unit: number; just: boolean }
  /** 踏ん張って受けた */
  | { type: 'brace'; unit: number }
  | { type: 'hold'; unit: number }
  /** 離れた所で、後から当たる攻撃が当たり始めた */
  | { type: 'blow'; id: number; moveId: string; x: number; z: number }
  | { type: 'place'; id: number; kind: string; x: number; z: number }
  | { type: 'break'; id: number; kind: string; x: number; z: number }
  | { type: 'shoot'; id: number; kind: string; x: number; z: number }
  /** 飛ぶ技が、物に止められた */
  | { type: 'block'; id: number; kind: string; x: number; z: number }
  | { type: 'dodge'; unit: number }
  | { type: 'denied'; unit: number; reason: 'energy' | 'worstBand' | 'held'; button: 'big' | 'dodge' }
  | { type: 'band'; unit: number; band: Band }
  | { type: 'lock'; unit: number; target: number }
  | { type: 'enter'; unit: number }
  | { type: 'end'; winner: number | null }

export interface HitRecord { tick: number; from: number; to: number; moveId: string; damage: number }
