// Works out how a CAD assembly goes together. The file only says where each piece is, so every way the model could be
// facing is tried, and the one kept is where the pieces land on places the real parts have.
import { posesOf } from '../cad/import/mount.ts'
import { emptyRobot, instanceOf, portOf } from '../app/build/robot.ts'
import { placeOf, seatsFor, withFaces } from '../app/build/seats.ts'
import type { PartLibrary } from '../core/assembly.ts'
import { boundsOf } from '../core/bounds.ts'
import { PartFile, type RobotFile, type Vec3 } from '../core/format.ts'
import { compose, mountPose, rotate, type Pose } from '../core/math.ts'
import { Problem } from '../cad/problem.ts'
import { draftOf, MOST, type Draft, type NewRow } from './draft.ts'
import { matchPart } from './match.ts'
import type { Answers } from './settle.ts'
import { capital, listOf, tokens } from './words.ts'

/** Metres, in the file's own directions. */
export interface Piece { id: number; name: string; /** This one of them, if the file tells them apart. */ called: string; min: Vec3; max: Vec3; children: Piece[] }

export type Axis = '+x' | '-x' | '+y' | '-y' | '+z' | '-z'
/** Which of the file's directions is the robot's front, and which is up. */
export interface Stand { front: Axis; up: Axis }

const AXES: readonly Axis[] = ['+x', '-x', '+y', '-y', '+z', '-z']
const along = (a: Axis): Vec3 => [0, 1, 2].map((i) => ('xyz'[i] === a[1] ? (a[0] === '+' ? 1 : -1) : 0)) as Vec3
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
/** The file's directions for ahead, left and up. */
export const ACROSS = ({ front, up }: Stand): [Vec3, Vec3, Vec3] => [along(front), cross(along(up), along(front)), along(up)]
const STANDS: readonly Stand[] = AXES.flatMap((up) => AXES.filter((front) => front[1] !== up[1]).map((front) => ({ front, up })))

interface Box { mid: Vec3; size: Vec3 }
function turned(p: Piece, stand: Stand): Box {
  const axes = ACROSS(stand)
  const across = (v: Vec3) => axes.map((a) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2]) as Vec3
  return { mid: across(p.min.map((v, i) => (v + p.max[i]!) / 2) as Vec3), size: across(p.min.map((v, i) => p.max[i]! - v) as Vec3).map(Math.abs) as Vec3 }
}

/** Screws and the like hold parts where they are already. */
const FASTENER = /^(screws?|nuts?|bolts?|washers?|stand-?offs?|spacers?|rivets?|inserts?|m[2-8]|din|iso)$/i
/** What else is in the name of a screw. With any other word in it, "bolt-on sensor bracket" is a part. */
const OF_FASTENERS = /^(\d.*|x|mm|in|inch|m\d.*|din.*|iso.*|a[24]|head|cap|hex|hexagon|flat|pan|button|socket|round|countersunk|machine|self|tapping|threading|lock|locking|nyloc|nylon|brass|steel|stainless|zinc|black|plated|spring|star|heat|heatset|set|threaded|thread|male|female|long|short|wood|plastic|phillips|torx|allen|grub|t|with|and|for|the|of|x\d+)$/i
export const isFastener = (name: string): boolean => {
  const words = name.split(/[^a-z0-9.]+/i).filter(Boolean)
  const size = /^m[2-8](x\d+(\.\d+)?)?$/i
  return words.some((w) => FASTENER.test(w) || size.test(w)) && words.every((w) => FASTENER.test(w) || OF_FASTENERS.test(w))
}
/** "TT Motor v3:1" is the first TT Motor. */
const tidy = (name: string) => name.replace(/:\d+$/, '').replace(/<\d+>$/, '').replace(/(?<=[\s_-])v\d+$/i, '').replace(/[_\s]+/g, ' ').replace(/[\s-]+$/, '').trim()

export interface Item { ref: string; says: string; piece: Piece; known: boolean }

/** The pieces that matter. A bought part is often an assembly of its own, so once a name is one of ours, what's inside is left alone. */
export function itemsIn(pieces: readonly Piece[], library: PartLibrary): { items: Item[]; fasteners: Piece[] } {
  const items: Item[] = []
  const fasteners: Piece[] = []
  const known = new Map<Piece, string | null>()
  const found = (p: Piece): string | null => {
    if (!known.has(p)) known.set(p, [p.name, p.called].map(tidy).find((n) => matchPart(n, library).state !== 'ask') ?? null)
    return known.get(p)!
  }
  const holds = (p: Piece): boolean => found(p) !== null || p.children.some(holds)
  const visit = (p: Piece) => {
    const says = found(p)
    if (says === null && p.children.some(holds)) return p.children.forEach(visit)
    if (says === null && isFastener(tidy(p.name))) return void fasteners.push(p)
    const plain = tidy(p.called) || tidy(p.name)
    const same = items.filter((i) => i.ref === plain || i.ref.startsWith(`${plain} `)).length
    items.push({ ref: same ? `${plain} ${same + 1}` : plain, says: says ?? tidy(p.name), piece: p, known: says !== null })
  }
  pieces.forEach(visit)
  return { items, fasteners }
}

const NOWHERE: Pose = { pos: [0, 0, 0], quat: [1, 0, 0, 0] }
/** The box round a part standing on its own. */
function boxOf(part: PartFile): Box {
  const poses = posesOf({ ...emptyRobot('x'), parts: { it: { part: part.id } }, root: 'it' }, new Map([[part.id, part]]))
  const [low, high]: [Vec3, Vec3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (const b of part.bodies) {
    const [first, ...more] = b.shapes
    if (!first) continue
    const [lo, hi] = boundsOf({ id: b.id, shape: first, more, ...(poses.get(`it.${b.id}`) ?? NOWHERE) })
    for (const i of [0, 1, 2] as const) {
      low[i] = Math.min(low[i], lo[i])
      high[i] = Math.max(high[i], hi[i])
    }
  }
  return { mid: low.map((v, i) => (v + high[i]!) / 2) as Vec3, size: low.map((v, i) => high[i]! - v) as Vec3 }
}

const boxes = new WeakMap<PartFile, Box>()
const boxFor = (p: PartFile): Box => {
  const box = boxes.get(p) ?? boxOf(p)
  boxes.set(p, box)
  return box
}

/** A plain box where a part of the person's own will go, so things can be put on it before it's made. */
function standIn(id: string, { size }: Box): PartFile {
  return withFaces(PartFile.parse({
    format: 'roborig.part/1', id, name: id, category: 'custom', summary: 'Stand-in', sources: {},
    bodies: [{ id: 'body', mass: { value: 0.01, source: 'estimate', note: 'Never simulated' }, com: [0, 0, 0], inertia: [1e-6, 1e-6, 1e-6, 0, 0, 0], material: 'pla', shapes: [{ type: 'box', size: size.map((v) => Math.max(v, 1e-4)) }] }],
    ports: [],
  }))
}

interface Put { ref: string; on: string; port: string; offset: [number, number]; turn: number; /** Metres from where the file has it. */ off: number; /** Whether another turn fits as well. */ either: boolean; /** Whether it faces another way in the file. */ askew: boolean }
export interface Fit { stand: Stand; root: string | null; puts: Put[]; cost: number }

/** Further than this from anywhere it could go, a piece isn't on anything. */
const TOO_FAR = 0.03
/** What a piece that lands nowhere costs, in metres. */
const LOST = 0.08

interface Known { ref: string; part: PartFile; own: Box; piece: Piece }

function fitOne(things: readonly Known[], root: Known, stand: Stand, library: PartLibrary, best: number): Fit | null {
  const seen = new Map(things.map((t) => [t, turned(t.piece, stand)]))
  const at = seen.get(root)!
  const wrong = at.size.reduce((sum, v, i) => sum + Math.abs(v - root.own.size[i]!), 0)
  if (wrong > 0.35 * root.own.size.reduce((a, b) => a + b, 0)) return null
  const ids = new Map(things.map((t, i) => [t, `p${i}`]))
  const byId = new Map(things.map((t, i) => [`p${i}`, t]))
  let robot: RobotFile = { ...emptyRobot('fit'), parts: { [ids.get(root)!]: { part: root.part.id } }, root: ids.get(root)! }
  /** Where a piece should be, from the root's own middle. */
  const target = (t: Known) => seen.get(t)!.mid.map((v, i) => v - at.mid[i]! + root.own.mid[i]!) as Vec3
  const puts: Put[] = []
  let cost = wrong / 2
  const left = new Set(things.filter((t) => t !== root))
  while (left.size) {
    const poses = posesOf(robot, library)
    const tries = [...left].flatMap((t) => {
      const want = target(t)
      const { size } = seen.get(t)!
      const [mine, theirs] = [t.own.size, size].map((s) => [...s].sort((a, b) => a - b))
      /** How far out the sizes are whichever way it faces, because no two models of a part are quite the same. */
      const least = mine!.reduce((sum, v, i) => sum + Math.abs(v - theirs![i]!), 0)
      let [first, second]: [Try | null, number] = [null, Infinity]
      interface Try { t: Known; to: string; port: string; offset: [number, number]; turn: number; off: number; cost: number; askew: boolean }
      for (const seat of seatsFor(robot, library, t.part, null)) {
        const holder = byId.get(instanceOf(seat.to))!
        const place = placeOf(poses, instanceOf(seat.to), holder.part.ports.find((p) => p.id === portOf(seat.to))!)
        const port = t.part.ports.find((p) => p.id === seat.port)!
        const open = seat.room[0] > 0 || seat.room[1] > 0
        for (const turn of open ? [0, 90, 180, 270] : [0]) {
          const pose = mountPose(place, port, [0, 0], turn)
          const extent = [0, 1, 2].map((i) => Math.abs(rotate(pose.quat, [t.own.size[0], 0, 0])[i]!) + Math.abs(rotate(pose.quat, [0, t.own.size[1], 0])[i]!) + Math.abs(rotate(pose.quat, [0, 0, t.own.size[2]])[i]!))
          const misfit = extent.reduce((sum, v, i) => sum + Math.abs(v - size[i]!), 0)
          const mid = compose(pose, { pos: t.own.mid, quat: [1, 0, 0, 0] }).pos
          const back = rotate([place.quat[0], -place.quat[1], -place.quat[2], -place.quat[3]], want.map((v, i) => v - mid[i]!) as Vec3)
          const offset = [0, 1].map((i) => Math.max(-seat.room[i]!, Math.min(seat.room[i]!, back[i]!))) as [number, number]
          const off = Math.hypot(back[0] - offset[0], back[1] - offset[1], back[2])
          // The right way up wins when a box can't tell.
          const lean = 0.001 * (1 - rotate(pose.quat, [0, 0, 1])[2]) + 0.0005 * (1 - rotate(pose.quat, [1, 0, 0])[0])
          // A sensor a little out of place still works, and one facing the ceiling doesn't.
          const askew = misfit - least
          const c = off + misfit / 2 + askew + lean
          if (off > TOO_FAR || misfit > 0.6 * (size[0] + size[1] + size[2])) continue
          if (!first || c < first.cost) {
            if (first && open && first.to === seat.to) second = first.cost
            else second = Infinity
            first = { t, to: seat.to, port: seat.port, offset, turn, off, cost: c, askew: askew > 0.004 }
          } else if (first.to === seat.to) second = Math.min(second, c)
        }
      }
      return first ? [{ ...first, either: second - first.cost < 0.004 }] : []
    }).sort((a, b) => a.cost - b.cost)
    if (!tries.length) break
    // Everything that fits well goes on at once. If nothing does, only the nearest, in case more turns up for the rest.
    const good = tries.filter((t, i) => i === 0 || t.cost < 0.006)
    const used = new Set<string>()
    for (const t of good) {
      const single = !byId.get(instanceOf(t.to))!.part.ports.find((p) => p.id === portOf(t.to))!.area
      if (single && used.has(t.to)) continue
      used.add(t.to)
      const id = ids.get(t.t)!
      robot = { ...robot, parts: { ...robot.parts, [id]: { part: t.t.part.id } }, mounts: [...robot.mounts, { port: `${id}.${t.port}`, to: t.to, offset: t.offset, turn: t.turn }] }
      puts.push({ ref: t.t.ref, on: byId.get(instanceOf(t.to))!.ref, port: portOf(t.to), offset: t.offset.map((v) => +(Math.round(v * 1e4) / 1e4).toFixed(4) + 0) as [number, number], turn: t.turn, off: t.off, either: t.either, askew: t.askew })
      cost += t.cost
      left.delete(t.t)
    }
    if (cost > best) return null
  }
  return { stand, root: root.ref, puts, cost: cost + LOST * left.size }
}

/** The best way to put it all together, and whether another way of facing would do as well. */
export function fitAll(items: readonly Item[], partFor: (item: Item) => PartFile | null, library: PartLibrary, stands: readonly Stand[] = STANDS): { fit: Fit | null; rivals: Stand[] } {
  if (!items.length) return { fit: null, rivals: [] }
  const extra = new Map(library)
  // Sizes change with the way it faces, and a stand-in has to turn with it.
  let best: Fit | null = null
  const all: Fit[] = []
  for (const stand of stands) {
    const things = items.map((item, i): Known => {
      const real = partFor(item)
      const part = real ?? standIn(`stand-in-${i}`, turned(item.piece, stand))
      extra.set(part.id, part)
      return { ref: item.ref, part, own: real ? boxFor(real) : { mid: [0, 0, 0], size: turned(item.piece, stand).size }, piece: item.piece }
    })
    const room = (t: Known) => t.own.size[0] * t.own.size[1]
    const root = [...things].sort((a, b) => Number(b.part.category === 'structure') - Number(a.part.category === 'structure') || Number(b.part.category === 'custom') - Number(a.part.category === 'custom') || room(b) - room(a))[0]!
    const fit = fitOne(things, root, stand, extra, (best?.cost ?? Infinity) + 0.02)
    if (!fit) continue
    all.push(fit)
    if (!best || fit.cost < best.cost) best = fit
  }
  return { fit: best, rivals: all.filter((f) => f !== best && f.cost < best!.cost + 0.004).map((f) => f.stand) }
}

const DIRECTION: Record<Axis, string> = { '+x': 'X', '-x': 'minus X', '+y': 'Y', '-y': 'minus Y', '+z': 'Z', '-z': 'minus Z' }
const isAxis = (s: string | undefined): s is Axis => (AXES as readonly string[]).includes(s ?? '')
const mm = (v: number) => `${+(v * 1000).toFixed(1)}`

const lastFit = new WeakMap<readonly Piece[], { key: string; found: ReturnType<typeof fitAll> }>()

/** Which way the answers say it faces, as far as they do. */
export function standsFor(answers: Answers): Stand[] {
  const [up, front] = [answers['cad up'], answers['cad front']]
  const some = STANDS.filter((s) => (!isAxis(up) || s.up === up) && (!isAxis(front) || s.front === front))
  return some.length ? some : STANDS.filter((s) => !isAxis(up) || s.up === up)
}

/** A part another file lists, and whether that file says where it goes. */
export interface Listed { ref: string; part: PartFile | null; placed: boolean }

/** Which piece is which part of the list: by name, or by being the only one of its kind, or by the side it's on. */
function renamed(items: readonly Item[], partFor: (i: Item) => PartFile | null, listed: readonly Listed[], stand: Stand | null): { nameFor: (ref: string) => string; named: ReadonlyMap<Item, Listed> } {
  const named = new Map<Item, Listed>()
  const left = new Set(listed)
  const give = (i: Item, l: Listed) => {
    named.set(i, l)
    left.delete(l)
  }
  const plain = (s: string) => tokens(s).join('')
  for (const i of items) for (const l of left) if (!named.has(i) && plain(l.ref) === plain(i.ref)) give(i, l)
  for (const part of new Set([...left].map((l) => l.part))) {
    if (!part) continue
    const mine = items.filter((i) => !named.has(i) && partFor(i) === part)
    const theirs = [...left].filter((l) => l.part === part)
    if (mine.length === 1 && theirs.length === 1) give(mine[0]!, theirs[0]!)
    else if (stand && mine.length === theirs.length) {
      const side = (l: Listed) => (tokens(l.ref).includes('left') ? 1 : tokens(l.ref).includes('right') ? -1 : 0)
      const y = (i: Item) => turned(i.piece, stand).mid[1]
      const ours = [...mine].sort((a, b) => y(b) - y(a))
      if (theirs.length === 2 && theirs.some((l) => side(l) > 0) !== theirs.every((l) => side(l) > 0)) [...theirs].sort((a, b) => side(b) - side(a)).forEach((l, n) => give(ours[n]!, l))
    }
  }
  const byRef = new Map(items.map((i) => [i.ref, named.get(i)?.ref ?? i.ref]))
  return { nameFor: (ref) => byRef.get(ref) ?? ref, named }
}

/**
 * The assembly as rows of a spec. `listed` is what another file already says about parts, which may name them differently:
 * those keep their names, and the CAD file only says where they are.
 */
export function draftOfPieces(name: string, pieces: readonly Piece[], library: PartLibrary, answers: Answers, listed: readonly Listed[] = []): { draft: Draft; stand: Stand | null } {
  const { items, fasteners } = itemsIn(pieces, library)
  if (items.length > MOST.parts) throw new Problem(`That assembly has ${items.length} parts, not counting screws, and RoboRig takes ${MOST.parts} at most. Leave the small ones out when you export it`)
  const answered = (i: Item) => (Object.hasOwn(answers, `part ${i.ref}`) ? answers[`part ${i.ref}`]! : null)
  const kept = items.filter((i) => answered(i) !== '')
  const partFor = (i: Item) => library.get(answered(i) ?? '') ?? matchPart(i.says, library).part
  const stands = standsFor(answers)
  // Trying every way round takes about half a second, and most answers don't change it.
  const key = JSON.stringify([stands, kept.map((i) => [i.ref, partFor(i)?.id ?? null])])
  const last = lastFit.get(pieces)
  const { fit, rivals } = last?.key === key ? last.found : fitAll(kept, partFor, library, stands)
  lastFit.set(pieces, { key, found: { fit, rivals } })
  const sizeOf = (p: Piece) => p.min.map((v, i) => mm(p.max[i]! - v)).join(' × ')
  /** The same name can be on a bigger wheel. */
  const wrongSize = (i: Item): string | null => {
    const part = answered(i) === null ? partFor(i) : null
    if (!part) return null
    const [theirs, ours] = [i.piece.min.map((v, n) => i.piece.max[n]! - v), boxFor(part).size].map((s) => [...s].sort((a, b) => b - a)) as [number[], number[]]
    const own = part.category === 'custom'
    // A model of a bought part is often a rough one. Their own part should be the very same.
    const differs = theirs.some((v, n) => Math.abs(v - ours[n]!) > (own ? 0.0005 : Math.max(0.003, 0.15 * Math.max(v, ours[n]!))))
    const sizes = (name: string) => `It’s ${theirs.map(mm).join(' × ')} mm in the CAD file, and ${name} is ${ours.map(mm).join(' × ')} mm.`
    if (own) return differs ? sizes(`the ${part.name} you made before`) : `This is the ${part.name} you made before. If it has changed in the CAD file since, use its own shape again.`
    return differs ? sizes('ours') : null
  }
  const { nameFor, named } = renamed(items, partFor, listed, fit?.stand ?? null)
  const rows: NewRow[] = items.filter((i) => !named.has(i)).map((i) => ({ kind: 'part', at: 'the CAD file', text: `${i.piece.name}  ${sizeOf(i.piece)} mm`, ref: i.ref, says: i.says, count: null, piece: i.piece.id, doubt: wrongSize(i) }))
  if (fit) {
    const { up, front } = fit.stand
    const choices = (all: readonly Axis[], what: string) => all.map((a) => ({ value: a, label: `${capital(DIRECTION[a])} is ${what}` }))
    rows.push({
      kind: 'stand', at: 'the CAD file', text: `${capital(DIRECTION[up])} is up`, key: 'cad up', ask: 'Which way is up in the CAD file?', choices: choices(AXES, 'up'),
      doubt: rivals.some((s) => s.up !== up) ? 'The file doesn’t say which way is up, and more than one way fits.' : null,
    }, {
      kind: 'stand', at: 'the CAD file', text: `${capital(DIRECTION[front])} is ahead`, key: 'cad front', ask: 'Which way is ahead in the CAD file?', choices: choices(AXES.filter((a) => a[1] !== up[1]), 'ahead'),
      doubt: rivals.some((s) => s.up === up) ? 'The file doesn’t say which end is the front, and more than one way fits.' : null,
    })
    for (const i of kept) {
      const ref = nameFor(i.ref)
      if (named.get(i)?.placed) continue
      if (i.ref === fit.root) {
        rows.push({ kind: 'place', at: 'the CAD file', text: `${ref} holds everything else`, ref, says: 'base', exact: null })
        continue
      }
      const put = fit.puts.find((p) => p.ref === i.ref)
      if (!put) continue
      const doubt = [
        (named.has(i) && wrongSize(i)) || '',
        put.askew ? 'It faces another way in the CAD file, and nothing here holds it like that.' : '',
        put.off > 0.003 ? `It’s ${mm(put.off).replace(/\..*/, '')} mm from where the CAD file has it.` : '',
      ].filter(Boolean).join(' ') || null
      const slid = put.offset[0] || put.offset[1] ? `, along ${mm(put.offset[0])} mm, across ${mm(put.offset[1])} mm` : ''
      const on = nameFor(put.on)
      const says = `${on}, ${put.port.replace(/([A-Z])/g, ' $1').toLowerCase()}${slid}${put.turn ? `, turned ${put.turn}` : ''}`
      rows.push({ kind: 'place', at: 'the CAD file', text: `${ref}  ${says}`, ref, says, exact: { on, port: put.port, offset: put.offset, turn: put.turn, doubt, either: put.either } })
    }
  }
  if (fasteners.length) rows.push({ kind: 'lost', at: 'the CAD file', text: `${fasteners.length} screws and other fixings: ${listOf([...new Set(fasteners.map((p) => tidy(p.name)))], 6)}`, why: 'Parts here are already held where they’re put, so these were left out. Their weight isn’t counted.' })
  return { draft: draftOf(name, rows, null), stand: fit?.stand ?? null }
}
