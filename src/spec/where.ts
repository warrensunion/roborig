// Reads where a part goes. "Under the chassis, 70 mm back" is another part, a side of it, and a distance along that side.
import type { Quat, Vec3 } from '../core/format.ts'
import { rotate } from '../core/math.ts'
import { FILLER, NAMES } from './names.ts'
import { single, spell, tokens } from './words.ts'

/** Ahead is +x, left is +y, and up is +z, as a robot stands. */
const WAYS: Record<string, Vec3> = { ahead: [1, 0, 0], back: [-1, 0, 0], left: [0, 1, 0], right: [0, -1, 0], up: [0, 0, 1], down: [0, 0, -1] }
const AHEAD = 'forwards?|ahead|front|in front|nose', BACK = 'back(?:wards?)?|behind|rear|aft', UP = 'up(?:wards?)?|above|higher', DOWN = 'down(?:wards?)?|below|lower'
const wayOf = (word: string): keyof typeof WAYS => (new RegExp(`^(?:${AHEAD})$`).test(word) ? 'ahead' : new RegExp(`^(?:${BACK})$`).test(word) ? 'back' : new RegExp(`^(?:${UP})$`).test(word) ? 'up' : new RegExp(`^(?:${DOWN})$`).test(word) ? 'down' : word as 'left' | 'right')
const WAY = `(${AHEAD}|${BACK}|${UP}|${DOWN}|left|right)`
const UNIT = '(mm|cm|in|inch|inches|"|m)'
const METRES: Record<string, number> = { mm: 1e-3, cm: 1e-2, m: 1, in: 0.0254, inch: 0.0254, inches: 0.0254, '"': 0.0254 }
const N = '(?<![\\d.]|\\d-)(-?(?:\\d+(?:\\.\\d+)?|\\.\\d+))'
const CLOCK = '(anti-?clockwise|counter-?clockwise|ccw|clockwise|cw)'
const NEXT_TO = '(?:just\\s+)?(?:behind|in front of|ahead of|next to|beside|alongside|near|close to|between)'
const MIDDLE = '(?:\\s+(?:of|from|off))?(?:\\s+(?:the\\s+)?(?:middle|centre|center))?'

export interface Where {
  /** All of it, as written. */
  text: string
  /** Metres, in the robot's own directions. */
  moves: Vec3[]
  /** Metres along the place itself, as the Build tab shows them. */
  along: number | null
  across: number | null
  middle: boolean
  /** Anticlockwise, seen from above. */
  turn: number | null
  /** The way it should point. `of` is what's said just before, which may be only one side of it: "USB facing back". */
  facing: { way: Vec3; word: string; of: string[] } | null
  /** How it's said to stand, if that isn't flat: "on its side". */
  posed: string | null
  /** What it's said to be next to, such as "behind the battery". */
  by: { says: string; words: string[] }[]
  /** What had to be read into it. */
  guess: string | null
  /** What's left: the part it's on, and which side. */
  words: string[]
}

export function readWhere(says: string): Where {
  // "1½" is "1 1/2" by now, and half the world writes 3.5 as 3,5.
  let rest = ` ${spell(says).toLowerCase().normalize('NFKC').replace(/[−–]/g, '-').replace(/°/g, ' degrees ')} `
    .replace(/(?<![\d.])(?:(\d+)[\s-]+)?(\d+)[/⁄](\d+)(?=\s*(?:in|inch|inches|")(?![a-z]))/g, (_, whole: string | undefined, a: string, b: string) => `${+(Number(whole ?? 0) + Number(a) / Number(b)).toFixed(4)}`)
    .replace(/(\d),(\d{1,2})(?=\s*(?:mm|cm|in|m)\b)/g, '$1.$2')
  const out: Where = { text: says, moves: [], along: null, across: null, middle: false, turn: null, facing: null, posed: null, by: [], guess: null, words: [] }
  const guess = (what: string) => (out.guess = out.guess ? `${out.guess} ${what}` : what)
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
  take('\\b(?:back to front|reversed|the other way round)\\b', () => (out.turn = 180))
  take('\\b(?:turned\\s+|rotated\\s+)?(?:sideways|crossways|crosswise)\\b', () => {
    out.turn = 90
    guess('Took “sideways” to be a quarter turn.')
  })
  take('\\b(?:(?:that\\s+)?(?:pointing|sticks?|sticking|facing)\\s+)?(?:out\\s+)?away from (?:the )?(?:body|chassis|plate|frame|car|robot|middle)\\b', () => (outside = true))
  take('\\b(?:(?:standing|stood|lying|laid)\\s+(on\\s+(?:its|their)\\s+(?:side|edge|end|back|face))|(on\\s+(?:its|their)\\s+side))\\b', (m) => (out.posed = (m[1] ?? m[2])!))
  const turn = (n: string, clock: string | undefined, all: string) => {
    out.turn = /^c(?!cw|ounter)/.test(clock ?? '') ? -Number(n) : Number(n)
    if (!clock && out.turn % 180) guess(`Took “${all.replace(/\s*degrees/, '°').trim()}” to be anticlockwise, seen from above.`)
  }
  const TURNED = '\\b(?:turned|rotated|turn|rotate|rotation)'
  take(`${TURNED}\\s+${CLOCK}\\s+(?:by\\s+)?${N}(?:\\s*(?:degrees|deg)\\b)?`, (m) => turn(m[2]!, m[1], m[0]))
  take(`(?:${TURNED}|\\bat)?\\s*(?:by\\s+)?${N}\\s*(?:degrees|deg)\\b(?:\\s*${CLOCK}\\b)?`, (m) => turn(m[1]!, m[2], m[0]))
  take(`${TURNED}\\s+(?:by\\s+)?${N}(?![\\d.]|\\s*${UNIT}(?![a-z]))(?:\\s*${CLOCK}\\b)?`, (m) => turn(m[1]!, m[3], m[0]))
  take(`\\b(along|across)\\s*[:=]?\\s*${N}\\s*${UNIT}?(?![\\w])`, (m) => (out[m[1] as 'along' | 'across'] = Number(m[2]) * METRES[m[3] ?? 'mm']!))
  take(`\\b(?:facing|pointing|points|faces|looking|looks)\\s+(?:straight\\s+)?(?:to\\s+)?(?:the\\s+)?${WAY}\\b`, (m) => {
    out.facing = { way: WAYS[wayOf(m[1]!)]!, word: wayOf(m[1]!), of: tokens(rest.slice(0, m.index).split(/[,;.()]|\band\b|\bwith\b/).at(-1)!) }
  })
  const move = (n: string, unit: string, way: string) => {
    out.moves.push(WAYS[wayOf(way)]!.map((v) => v * Number(n) * METRES[unit]!) as Vec3)
    if (Number(n) < 0) guess(`Took “${n} ${unit} ${way}” to be ${n.slice(1)} ${unit} the other way.`)
  }
  take(`${N}\\s*${UNIT}\\s*(?:(?:to|towards?|further|on)\\s+)*(?:the\\s+)?${WAY}\\b${MIDDLE}`, (m) => move(m[1]!, m[2]!, m[3]!))
  take(`\\b${WAY}\\s+(?:by\\s+)?${N}\\s*${UNIT}(?![\\w])`, (m) => move(m[2]!, m[3]!, m[1]!))
  take(`(?<![\\w.])${N}\\s*(?:to\\s+)?(?:the\\s+)?${WAY}\\b${MIDDLE}`, (m) => {
    move(m[1]!, 'mm', m[2]!)
    guess(`Took ${m[1]} to be in millimetres.`)
  })
  take(`\\b${NEXT_TO}\\s+(?:the\\s+)?[^,;.()]+`, (m) => out.by.push({ says: m[0].trim(), words: tokens(m[0]) }))
  take('\\b(?:in|at|on)?\\s*(?:the\\s+)?(?:middle|centre|center|centered|centred)\\b(?:\\s+of\\b)?', () => (out.middle = true))
  out.words = outside ? [...tokens(rest), 'outside'] : tokens(rest)
  return out
}

/** A way of the robot's, in the directions of a place that faces this way. */
export const onto = (facing: Quat, way: Vec3): Vec3 => rotate([facing[0], -facing[1], -facing[2], -facing[3]], way)

/** The distance along a place that faces this way, with no turn, and how far off it. */
export function offsetOn(w: Where, facing: Quat): { offset: [number, number]; off: number } {
  const by = w.moves.map((m) => onto(facing, m)).reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as Vec3, [0, 0, 0] as Vec3)
  const [x, y, off] = [by[0] + (w.along ?? 0), by[1] + (w.across ?? 0), by[2]].map((v) => +(v + 0).toFixed(6) + 0) as [number, number, number]
  return { offset: [x, y], off }
}

/** Which way a word such as "rear" means, for a side of something, and null for any other word. */
export function sideOf(word: string): { way: Vec3; at: string } | null {
  const way = wayOf(word)
  return Object.hasOwn(AT, way) ? { way: WAYS[way]!, at: AT[way]! } : null
}
const AT: Record<string, string> = { ahead: 'at the front', back: 'at the back', left: 'on the left', right: 'on the right' }
/** Which of those a spot is, going by how far it is from the middle one way. */
export const placeAlong = (way: Vec3, far: number): string => (Math.abs(far) < 0.005 ? 'in the middle' : way[0] ? AT[far * way[0] > 0 ? 'ahead' : 'back']! : AT[far * way[1]! > 0 ? 'left' : 'right']!)
const OVER = ['deck', 'top', 'upper', 'above', 'over', 'topside'], UNDER = ['underside', 'under', 'underneath', 'below', 'beneath', 'bottom', 'hanging', 'hang']
/** 1 for on top, -1 for underneath, and 0 for a word that's neither. */
export const levelOf = (word: string): 1 | -1 | 0 => (OVER.includes(word) ? 1 : UNDER.includes(word) ? -1 : 0)

const SAID: Record<string, string[]> = {
  deck: OVER,
  underside: UNDER,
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
export const JOINING = new Set([...FILLER, 'on', 'onto', 'into', 'at', 'by', 'off', 'mounted', 'mount', 'mounts', 'fixed', 'bolted', 'screwed', 'glued', 'taped', 'attached', 'fastened', 'held', 'sits', 'sitting', 'goes', 'side', 'place', 'port', 'spot', 'slot', 'position', 'mounting', 'made', 'output', 'pushed', 'push', 'pressed', 'its', 'it', 'is', 'are', 'that', 'plate', 'part', 'towards', 'toward', 'also', 'just', 'surface', 'face', 'sides', 'has', 'then', 'shifted', 'offset', 'moved', 'placed', 'put', 'hung', 'middle', 'centre', 'center'])
/** Everything else sits on it. */
export const isBase = (says: string) => /^\W*(?:(?:it(?:'s|’s| is)?|this is)\s+)?(?:the\s+)?(base|frame|root|everything\b.*|nothing|bottom of everything|on the (floor|ground)|none|n\/a|-|–|—)\W*$/i.test(says.trim())

/** Whether this says anything about a place. "TBD" doesn't. */
export const saysAny = (w: Where): boolean => !!(w.moves.length || w.by.length || w.middle || w.facing || w.posed) || w.along !== null || w.across !== null || w.turn !== null || w.words.some((x) => !JOINING.has(x) && !OPEN.has(x))
const OPEN = new Set(['tbd', 'tbc', 'todo', 'unknown', 'undecided', 'unsure', 'anywhere', 'wherever', 'any', 'later', 'decide'])

/** What a title such as "Left side" or "Turned 180" says about everything under it, or null if it's about something else. */
function placeIn(title: string, known: ReadonlySet<string>): Where | null {
  const where = readWhere(title)
  // "On top of the frame" can name what they're on. "Left motor" is only its name.
  const on = /^\W*(?:on|under|underneath|beneath|below|above|atop|at|in|inside|behind)\b/i.test(title)
  const words = where.words.filter((w) => !JOINING.has(w) && !(on && !levelOf(w) && !sideOf(w) && known.has(w)))
  const ways = new Set<string | number | undefined>(words.map((w) => levelOf(w) || sideOf(w)?.at))
  const both = [[1, -1], [AT.left, AT.right], [AT.ahead, AT.back]].some(([a, b]) => ways.has(a!) && ways.has(b!))
  return saysAny(where) && !where.by.length && !both && !ways.has(undefined) ? where : null
}
export const saysWhere = (title: string, known: ReadonlySet<string>): boolean => !!placeIn(title, known)
/** What a line says about a place, with what the title over it adds. */
export function underTitle(title: string | null, says: string, known: ReadonlySet<string> = new Set()): string {
  const over = title ? placeIn(title, known) : null
  if (!over || isBase(says)) return says
  const own = readWhere(says).words
  // A line that says it's on another side of things isn't under that title any more.
  const level = (words: readonly string[]) => words.map(levelOf).find((l) => l)
  if (level(own) && level(over.words) && level(own) !== level(over.words)) return says
  const said = (w: string) => own.some((o) => o === w || (levelOf(w) ? levelOf(o) === levelOf(w) : !!sideOf(w) && sideOf(o)?.at === sideOf(w)!.at))
  const more = over.moves.length || over.turn !== null || over.facing || over.posed || over.along !== null || over.across !== null
  return more || !over.words.filter((w) => !JOINING.has(w)).every(said) ? [title, says].filter(Boolean).join(', ') : says
}
/** Whether a title only says what kind of things are under it. `known` has the words the spec calls its parts. */
export const onlyGroups = (title: string, known: ReadonlySet<string>): boolean =>
  single(tokens(title.replace(/\bsteps?\s+\d+\b/gi, ''))).every((w) => JOINING.has(w) || GROUPS.has(w) || CALLED.has(w) || known.has(w))
/** "Attach the motors" is only what to do next. */
const DOING = ['attach', 'fit', 'add', 'install', 'bolt', 'screw', 'glue', 'tape', 'fix', 'fasten', 'secure', 'connect', 'build', 'assemble', 'prepare', 'now']
const GROUPS = new Set(['power', 'electronic', 'electrical', 'electric', 'mechanical', 'hardware', 'drive', 'drivetrain', 'train', 'motion', 'logic', 'data', 'control', 'brain', 'sensing', 'structure', 'main', 'other', 'misc', 'everything', 'else', 'rest', 'thing', 'stuff', 'component', 'body', 'step', 'first', 'next', 'last', 'finally', 'where', ...DOING])
const CALLED = new Set(Object.values(NAMES).flatMap((n) => [...n.same, ...n.loose]).flatMap((n) => single(tokens(n))))
