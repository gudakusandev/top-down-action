import './ui/style.css'
import { Game } from './game.ts'
import { runScene } from './dev/scenes.ts'

// Safari の拡大、選択、長押しの吹き出しを止める。調整画面の中だけは普通に動かす
const inPanel = (e: Event): boolean => e.target instanceof Element && e.target.closest('.panel, button') !== null
for (const t of ['touchstart', 'touchmove'] as const) document.addEventListener(t, (e) => { if (!inPanel(e) && e.cancelable) e.preventDefault() }, { passive: false })
for (const t of ['gesturestart', 'dblclick', 'contextmenu'] as const) document.addEventListener(t, (e) => e.preventDefault())

const game = new Game()
const q = new URLSearchParams(location.search)
const scene = q.get('scene')
const look = q.get('look')
if (look) game.setLook(look)
if (scene) runScene(game, scene)
else game.loop()
if (q.has('dev')) Object.assign(window, { game })
