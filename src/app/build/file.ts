// A robot as one file to keep or hand to someone: its parts, wires, sketch and the world it's in. A file from someone else
// can't be trusted. It holds the sketch but never the compiled program, so what runs is always what you can read.
import { z } from 'zod'
import { assemble } from '../../core/assembly.ts'
import { boundsOf } from '../../core/bounds.ts'
import { PartFile, RobotFile, TaskFile, type Shape } from '../../core/format.ts'
import { LIBRARY } from '../../parts/library.ts'
import { mustBuild } from './robot.ts'
import { withFaces } from './seats.ts'

const FORMAT = 'roborig.project/1'
const BIGGEST = 30_000_000
/** Past this, laying it out would stop the page. */
const MOST = { parts: 300, wires: 3000, things: 300, pieces: 2000 }
/** The busiest part of ours has 25 pins and 19 pieces, and an import is made of 32 pieces at most. */
const MOST_IN_ONE = { bodies: 40, ports: 60, pins: 200, pieces: 250 }
/** Metres from its middle. */
const REACH = 2

export interface Project {
  robot: RobotFile
  /** The person's own parts that are on it. */
  parts: PartFile[]
  /** Null in a bare robot.json. */
  task: TaskFile | null
  sketch: string | null
}

const File = z.strictObject({ format: z.literal(FORMAT), robot: RobotFile, parts: z.array(PartFile), task: TaskFile, sketch: z.string() })

export const fileName = (robot: string) => `${robot.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'robot'}.roborig.json`

export function writeProject({ robot, parts, task, sketch }: Project): string {
  const used = new Set(Object.values(robot.parts).map((p) => p.part))
  return `${JSON.stringify({ format: FORMAT, robot, parts: parts.filter((p) => used.has(p.id)), task, sketch }, null, 1)}\n`
}

/** How many convex solids it takes. */
const pieces = (shapes: readonly Shape[]) => shapes.reduce((n, s) => n + (s.type === 'mesh' ? s.hulls.length : 1), 0)
const piecesIn = (part: PartFile) => part.bodies.reduce((n, b) => n + pieces(b.shapes), 0)

function mustFit(part: PartFile): void {
  if (part.bodies.length > MOST_IN_ONE.bodies || part.ports.length > MOST_IN_ONE.ports || part.pins.length > MOST_IN_ONE.pins || piecesIn(part) > MOST_IN_ONE.pieces) throw new Error(`There’s too much in ${part.name} for this page`)
  for (const { shapes: [shape, ...more] } of part.bodies) {
    if (shape && boundsOf({ id: part.id, shape, more, pos: [0, 0, 0], quat: [1, 0, 0, 0] }).flat().some((v) => !(Math.abs(v) <= REACH))) throw new Error(`${part.name} is bigger than anything this page can build with`)
  }
}

/** A drawing that isn't inside the file is left out, so opening one never fetches anything. */
const drawnInside = (part: PartFile): PartFile => ({
  ...part, bodies: part.bodies.map((b) => ({ ...b, shapes: b.shapes.map((s) => {
    if (s.type !== 'mesh' || s.display === undefined || s.display.startsWith('data:')) return s
    const { display: _, ...rest } = s
    return rest
  }) })),
})

/** Reads a saved robot or a robot.json, and throws in plain words if it won't work here. */
export function readProject(text: string): Project {
  if (text.length > BIGGEST) throw new Error('That file is too big to be a robot')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('That isn’t a RoboRig file')
  }
  const format = (raw as { format?: unknown } | null)?.format
  const bare = format === 'roborig.robot/1'
  if (!bare && format !== FORMAT) throw new Error(typeof format === 'string' && format.startsWith('roborig.project/') ? 'That file is from a newer RoboRig than this one' : 'That isn’t a RoboRig file')
  const read = bare ? RobotFile.safeParse(raw) : File.safeParse(raw)
  if (!read.success) {
    const [issue] = read.error.issues
    throw new Error(`Something in that file is wrong. ${issue!.path.length ? `${issue!.path.join('.')}: ` : ''}${issue!.message}`)
  }
  const { robot, parts, task, sketch }: Project = 'robot' in read.data ? read.data : { robot: read.data, parts: [], task: null, sketch: null }
  if (Object.keys(robot.parts).length > MOST.parts || robot.wires.length > MOST.wires || (task?.objects.length ?? 0) > MOST.things) throw new Error('That robot has too many parts for this page')
  const own = new Map<string, PartFile>()
  for (const p of parts) {
    if (LIBRARY.has(p.id) || own.has(p.id)) throw new Error(`That file has a part called ${p.id}, ${own.has(p.id) ? 'twice' : 'which is the name of one of ours'}`)
    mustFit(p)
    own.set(p.id, withFaces(drawnInside(p)))
  }
  const library = new Map([...LIBRARY, ...own])
  const all = [...Object.values(robot.parts).map((p) => library.get(p.part)).map((p) => (p ? piecesIn(p) : 0)), ...(task?.objects ?? []).map((o) => pieces([o.shape, ...o.more]))]
  if (all.reduce((a, b) => a + b, 0) > MOST.pieces) throw new Error('That robot has too many pieces for this page')
  assemble(robot, library)
  mustBuild(robot, library)
  return { robot, parts: [...own.values()], task, sketch }
}
