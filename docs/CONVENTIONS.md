# 決まりごと

コードを書く前に読む。設計の意図は `GAME_DESIGN.md`、決めた経緯は `DECISIONS.md`。

## 座標

- 計算は平面だけ。`x` は画面の右、`z` は画面の手前(下)。高さ `y` は表示専用で、当たり判定に使わない
- 表示(Three.js)でも同じ軸をそのまま使う。変換はしない
- 角度はラジアン。`0` が右(+x)、増えると画面上で時計回り(+x → +z)

## 単位

- 長さ:1単位 = 基準の描画の横1画素。中型の体は約32単位 = 庭の実寸で約10cm
- 奥行きは斜めに見るので縮む。地面の1単位は、画面の縦では sin(55度) = 約0.82画素
- 時間:1ティック = 1/60秒。データの `windup` などはすべてティック数
- 速さ:1秒あたりの単位数。計算の中で60で割る
- 気力:0〜100。割合で書くときは 0〜1

## 距離

- 「距離」は必ず**体の縁から縁まで**(`gap`)。中心間の距離から、両者の半径を引いた値
- 技の射程 `inner` / `outer` / `range` も、撃つ側の体の縁から測る
- 地面に描く線は `半径 + 距離帯の端`。通常技は、相手の足元の輪が線に触れたら届く。大技の届く印は `trueReach`

## 距離帯

- `near` / `mid` / `far`。型ごとの `bands` は、それぞれの外側の端
- 境目を `bandMargin` だけ行き過ぎるまで、前の距離帯を保つ
- 一番外の端を越えても `far` のまま。届かない印(`outOfRange`)だけを付ける
- 通常技は、その距離帯の外側の端 + `bandMargin` まで届くこと(テストで確認)

## 技の流れ

`windup`(予備動作)→ `active`(当たる)→ `recovery`(隙)。

- どの技が出るかは、ボタンを押した瞬間の距離帯で確定する。先行入力も同じ
- 向きと狙う位置は、`active` の `aimLock` ティック前に固まる。その瞬間だけ、`aimTurnTicks` 分まとめて向き直る。危険色の範囲はその後動かない
- 威力は、撃つ直前の気力で決まる

## 場と控え

- `units` は出た順に増えるだけで、倒れても消さない。番号(`id`)は変わらない
- `inputs[i]` は `units[i]` の入力。足りない分は何も押していない扱い
- 「いまの自分」は `lead(team)` で取る。`units[0]` と決めつけない
- 控えは `reserves[team]` に、出る順で型の名前だけを持つ。AIはこれを見ない
- AIに動かしてもらうときは `Crew` を1つの側に1つ作る。途中から出た個体の頭も、ここで作られる

## 計算と表示の分け方

- `src/sim` は Three.js、DOM、`Math.random`、時刻を使わない。同じ種(seed)なら同じ結果になる
- 計算は1ティックずつ進み、起きたことを `events` に積む。表示と音はそれを読むだけ
- プレイヤーもAIも、同じ `Input` だけで動かす。AIは型の名前を見て分岐しない
- AIが相手について見てよいのは、今の位置と、反応の遅れの分だけ前の様子(`Seen`)だけ
- 連打への強さは `bots.ts` の `Tapper` で確かめる。1つの打ち方だけで判断せず、`npm run hunt` で勝てる打ち方を探す
- 強さを変えたら、人の代役(`rookie` / `learner` / `player`)が勝てる割合も必ず測る。AI同士の勝率だけでは、人が勝てない相手になる。範囲は `tests/levels.test.ts`
- 表示は、1つ前と今の状態の間をつないで描く

## 歩く場

- `Field` が1つの地域を受け持つ。歩く間も戦う間も、体を動かすのは `Battle` で、`field.battle` がいまの場
- `phase` は `walk` / `meet`(間合いを取る)/ `fight` / `cross`(水を渡る)。決着したら `settle()`、途中でやめるなら `quit()`
- 歩いている間に起きたことは `notes` に積む。画面を開く、音を鳴らすは `src/journey.ts` が `notes` を読んで行う
- 持ち物と個体は `Keeper`(`roster.ts`)だけが書き換える。できないときは理由の文を返し、何も変えない
- 手元の個体は、`data.forms` に個体の番号(`y1` など)で足した「その1体だけの型」として扱う。戦いの計算は、調整された個体かどうかを知らない
- 保存するのは `field.progress` だけ。形を変えたら、`mend` で古い物を読めるようにする
- 画面は `src/ui/sheet.ts` の1枚に出す。押した物は `data-do`、選んだ物は `data-value` で受ける

## 確かめ方

| 命令 | 中身 |
|---|---|
| `npm test` | 計算部分の試験 |
| `npm run autobattle -- 20 --only=1対1` | AI同士の自動対戦。16×16の勝率表。1組あたりの回数を渡す。`--only` は題の一部で、付けないと全部(十数分)。`--moves` で技ごとの削った量、`--set=forms.iwakura.stats.hp=230` で、ファイルを書き換えずに値を試せる |
| `npm run autobattle -- --only=編成60` | 編成同士。上限まで詰めた編成を無作為な相手と戦わせ、合格の4条件を判定する。`--only=編成90` は約5分。`--ai=strong` で強さを変える。`--ai` が無ければ、ふつう同士と手強い同士を半分ずつ |
| `npm run autobattle -- 10 --only=群れ` | 1体や編成で群れに挑む。全方向をふさがれた場面を、種と時刻つきで出す |
| `npm run region -- 24 --only=場所` | 地域の野生に、人の代役(`rookie` / `learner` / `player`)を挑ませる。`--only=群れ` は上限いっぱいの編成すべて、`--only=調整` は付け替えと配分でどれだけ強くなるか(約10分)。`--level=boulder:easy` `--team=pack:mochizuki+hanekake` で、ファイルを書き換えずに試せる |
| `npm run hunt -- 200` | 相手を見ない連打で、どれだけ勝てるかを探す。1組あたりの秒数を渡す。`--ai=strong` で相手の強さ、`--pairs=iwakura:ochizuki,…`(自分:相手)で組を絞る |
| `npm run build` | 1つのHTML(`dist/index.html`)にまとめる |
| `npm run shots` | 場面ごとのスクリーンショット(先に build)。`-- 出力先 場面名` で絞る |
| `npm run pair -- 前のhtml` | 直す前と後を、6つの場面で左右に並べる(先に build)。前の分は、直す前の `dist/index.html` を写しておく。`-- 前のhtml 出力先 場面名` で絞る |
| `npm run bodies` | 体を大きく、8方向と技の動きで見る(先に build)。`-- 出力先 iwakura hanekake` のように型を並べる、`--energy=0.2` `--speed=1` `--at=x,z` `--face=度` |
| `npm run readable` | 体、輪、線、危険色が地面から見分けられるかを数値で出す(先に build) |
| `npm run touch` | 指の操作を流して確認(先に build)。`-- garden` のように、部分だけを流せる |

画面の命令は、環境変数 `DIST` で、読む先のフォルダーを替えられる(ふだんは `dist`)。

## データ

| ファイル | 中身 |
|---|---|
| `data/rules.json` | 全体の決まり(気力、ひるみ、見切り、距離帯の余裕、戦場の広さ、編成の上限、群れ) |
| `data/species.json` | 種(体の大きさ、回避、特性) |
| `data/forms.json` | 型(メインとサブ、コスト、能力値、距離帯、得意と苦手、技の枠) |
| `data/moves.json` | 技 |
| `data/things.json` | 場に残る物 |
| `data/ai.json` | AIの性格。能力値には触れない |
| `data/palette.json` | 画面で使う32色(背景8、4種に各5、表示3、危険1) |
| `data/garden.json` | 対戦で使う庭の、飾りと道具の置き場所 |
| `data/region.json` | 歩く地域。地形、石灯籠、障害、灯火、野生の居場所と強さ |
| `data/growth.json` | 灯火の要る数と得る数、付け替えと配分の上限、編成の上限、戻ってくる時間 |
| `data/text.json` | 文章と表示名 |

値を変えたら `TUNING_LOG.md` に前後の値と理由を書く。

## 名前

ヨモリ yomori / 種 species / 型 form / 個体 unit / 火種 spark / 灯火 ember / 気力 energy。
大きさは size。編成は team、控えは reserves、交代は relief、群れは swarm。技は move、通常技は normal、大技は big、回避は dodge、ロックは lock。
地域は region、石灯籠は lantern、置き灯籠は lamp、障害は gate、水を渡る所は crossing、野生の居場所は spot。持ち物は roster、編成(手元の個体)は party、宿っている1体は lead、付け替えは swap、配分は shift、歩く場は field。
