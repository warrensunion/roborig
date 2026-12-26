// Reads where a part goes. "Under the chassis, 70 mm back" is another part, a side of it, and a distance along that side.
import type { Quat, Vec3 } from '../core/format.ts'
import { rotate } from '../core/math.ts'
import { FILLER } from './names.ts'
import { spell, tokens } from './words.ts'

/** Ahead is +x, left is +y, and up is +z, as a robot stands. */
const WAYS: Record<string, Vec3> = { ahead: [1, 0, 0], back: [-1, 0, 0], left: [0, 1, 0], right: [0, -1, 0], up: [0, 0, 1], down: [0, 0, -1] }
const AHEAD = 'forwards?|ahead|front|in front|nose', BACK = 'back(?:wards?)?|behind|rear|aft', UP = 'up(?:wards?)?|above|higher', DOWN = 'down(?:wards?)?|below|lower'
const wayOf = (word: string): keyof typeof WAYS => (new RegExp(`^(?:${AHEAD})$`).test(word) ? 'ahead' : new RegExp(`^(?:${BACK})$`).test(word) ? 'back' : new RegExp(`^(?:${UP})$`).test(word) ? 'up' : new RegExp(`^(?:${DOWN})$`).test(word) ? 'down' : word as 'left' | 'right')
const WAY = `(${AHEAD}|${BACK}|${UP}|${DOWN}|left|right)`
const UNIT = '(mm|cm|in|inch|inches|"|m)'
const METRES: Record<string, number> = { mm: 1e-3, cm: 1e-2, m: 1, in: 0.0254, inch: 0.0254, inches: 0.0254, '"': 0.0254 }
const N = '(-?\\d+(?:\\.\\d+)?)'
const MIDDLE = '(?:\\s+(?:of|from|off))?(?:\\s+(?:the\\s+)?(?:middle|centre|center))?'

export interface Where {
  /** Metres, in the robot's own directions. */
  moves: Vec3[]
  /** Metres along the place itself, as the Build tab shows them. */
  along: number | null
  across: number | null
  middle: boolean
  turn: { degrees: number; /** Said as clockwise or not, seen from above. */ seen: boolean } | null
  /** The way it should point. */
  facing: Vec3 | null
  /** What had to be read into it. */
  guess: string | null
  /** What's left: the part it's on, and which side. */
  words: string[]
}

export function readWhere(says: string): Where {
  let rest = ` ${spell(says).toLowerCase().normalize('NFKC').replace(/[−–]/g, '-').replace(/°/g, ' degrees ')} `
  const out: Where = { moves: [], along: null, across: null, middle: false, turn: null, facing: null, guess: null, words: [] }
  let outside = false
  const take = (pattern: string, use: (m: RegExpExecArray) => void) => {
    const how = new RegExp(pattern)
    for (let m = how.exec(rest); m; m = how.exec(rest)) {
      use(m)
      rest = `${rest.slice(0, m.index)} , ${rest.slice(m.index + m[0].length)}`
    }
  }
  // Everything on the line down the middle is still somewhere along it.
  take('\\b(?:on|along)?\\s*(?:the\\s+)?(?:car\\s+|robot\\s+)?cent(?:re|er)[\\s-]*line\\b', () => undefined)
  take('\\b(?:back to front|reversed|the other way round)\\b', () => (out.turn = { degrees: 180, seen: false }))
  take('\\b(?:(?:that\\s+)?(?:pointing|sticks?|sticking|facing)\\s+)?(?:out\\s+)?away from (?:the )?(?:body|chassis|plate|frame|car|robot|middle)\\b', () => (outside = true))
  take(`\\b(?:turned|rotated|turn|rotate|rotation|at)?\\s*(?:by\\s+)?${N}\\s*(?:degrees|deg)\\b(?:\\s*(anti-?clockwise|counter-?clockwise|ccw|clockwise|cw))?`, (m) => {
    out.turn = { degrees: m[2] && /^(clockwise|cw)$/.test(m[2]) ? -Number(m[1]) : Number(m[1]), seen: !!m[2] }
  })
  take(`\\b(?:turned|rotated|turn|rotate)\\s+(?:by\\s+)?${N}(?![\\d.]|\\s*${UNIT}\\b)`, (m) => (out.turn = { degrees: Number(m[1]), seen: false }))
  take(`\\b(along|across)\\s*[:=]?\\s*${N}\\s*${UNIT}?(?![\\w])`, (m) => (out[m[1] as 'along' | 'across'] = Number(m[2]) * METRES[m[3] ?? 'mm']!))
  take(`\\b(?:facing|pointing|points|faces|looking|looks)\\s+(?:straight\\s+)?(?:to\\s+)?(?:the\\s+)?${WAY}\\b`, (m) => (out.facing = WAYS[wayOf(m[1]!)]!))
  const move = (n: string, unit: string, way: string) => out.moves.push(WAYS[wayOf(way)]!.map((v) => v * Number(n) * METRES[unit]!) as Vec3)
  take(`${N}\\s*${UNIT}\\s*(?:(?:to|towards?|further|on)\\s+)*(?:the\\s+)?${WAY}\\b${MIDDLE}`, (m) => move(m[1]!, m[2]!, m[3]!))
  take(`\\b${WAY}\\s+(?:by\\s+)?${N}\\s*${UNIT}(?![\\w])`, (m) => move(m[2]!, m[3]!, m[1]!))
  take(`(?<![\\w.])${N}\\s*(?:to\\s+)?(?:the\\s+)?${WAY}\\b${MIDDLE}`, (m) => {
    move(m[1]!, 'mm', m[2]!)
    out.guess = `Took ${m[1]} to be in millimetres.`
  })
  take('\\b(?:in|at|on)?\\s*(?:the\\s+)?(?:middle|centre|center|centered|centred)\\b(?:\\s+of\\b)?', () => (out.middle = true))
  out.words = outside ? [...tokens(rest), 'outside'] : tokens(rest)
  return out
}

/** Whether it says how far along. Without that, anywhere on that side would do. */
export const saysHowFar = (w: Where) => w.middle || w.along !== null || w.across !== null || w.moves.length > 0

/** The distance along a place that faces this way, with no turn. */
export function offsetOn(w: Where, facing: Quat): [number, number] {
  const back: Quat = [facing[0], -facing[1], -facing[2], -facing[3]]
  const by = w.moves.map((m) => rotate(back, m)).reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as Vec3, [0, 0, 0] as Vec3)
  return [by[0] + (w.along ?? 0), by[1] + (w.across ?? 0)].map((v) => +(v + 0).toFixed(6) + 0) as [number, number]
}

const SAID: Record<string, string[]> = {
  deck: ['deck', 'top', 'upper', 'above', 'over', 'topside'],
  underside: ['underside', 'under', 'underneath', 'below', 'beneath', 'bottom', 'hanging', 'hangs'],
  top: ['top', 'above', 'over', 'upper'],
  front: ['front', 'nose', 'forward', 'ahead', 'edge', 'sensor'],
  back: ['back', 'rear', 'behind'],
  shaft: ['shaft', 'axle'],
  horn: ['horn'],
  motor: ['motor', 'bracket'],
  tool: ['tool', 'end', 'tip', 'wrist'],
  turntable: ['turntable', 'turning', 'middle'],
}
/** Every word that could mean this place. "motorLeft" goes by motor and left. */
export const wordsFor = (port: string): string[] => port.replace(/([A-Z])/g, ' $1').toLowerCase().split(' ').flatMap((w) => (Object.hasOwn(SAID, w) ? SAID[w]! : [w]))
/** Words that only join the others up. */
export const JOINING = new Set([...FILLER, 'on', 'onto', 'into', 'at', 'by', 'off', 'mounted', 'mount', 'mounts', 'fixed', 'bolted', 'screwed', 'glued', 'taped', 'attached', 'fastened', 'held', 'sits', 'sitting', 'goes', 'side', 'place', 'port', 'spot', 'slot', 'position', 'mounting', 'made', 'output', 'pushed', 'push', 'pressed', 'its', 'it', 'is', 'are', 'that', 'plate', 'part', 'towards', 'toward', 'also', 'just', 'surface', 'face', 'each', 'both', 'sides', 'has', 'then'])
/** Everything else sits on it. */
export const isBase = (says: string) => /^\W*(?:(?:it(?:'s|’s| is)?|this is)\s+)?(?:the\s+)?(base|frame|root|everything\b.*|nothing|bottom of everything|on the (floor|ground)|none|n\/a|-|–|—)\W*$/i.test(says.trim())
