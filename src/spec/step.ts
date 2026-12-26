// Reads a CAD assembly: what's in it, what each piece is called, and the room it takes up. A STEP file has no wires.
import type { OcctKernel, ShapeHandle } from '../cad/kernel.ts'
import { measured, type Opened } from '../cad/import/import.ts'
import { Problem } from '../cad/problem.ts'
import type { Vec3 } from '../core/format.ts'
import { ACROSS, type Piece, type Stand } from './pieces.ts'

const MM = 1e-3
const MOST_PIECES = 2000

export interface Assembly { name: string; pieces: Piece[]; /** The kernel's solids for a piece, already where they go. */ shapes: ReadonlyMap<number, ShapeHandle> }

/** Names CAD programs make up when nobody gave one. */
const UNNAMED = /^(=>|NAUO|COMPOUND|SOLID|SHELL|Open CASCADE|Unnamed|\d+$|$)/i

export function readAssembly(k: OcctKernel, text: string): Assembly {
  if (!/END-ISO-10303-21\s*;/.test(text.slice(-4000))) throw new Problem('This STEP file stops partway through. Export or download it again')
  let doc: ReturnType<OcctKernel['importXCAFFromSTEP']>
  try {
    doc = k.importXCAFFromSTEP(text)
  } catch {
    throw new Problem('This STEP file is damaged, and the CAD kernel can’t read it. Export it again')
  }
  const shapes = new Map<number, ShapeHandle>()
  let count = 0
  type Label = ReturnType<typeof doc.getRoots>[number]
  const visit = (label: Label, parent: number[]): Piece | null => {
    if (++count > MOST_PIECES) throw new Problem(`This assembly has more than ${MOST_PIECES} pieces. Export it without its screws and inner parts`)
    const info = doc.getLabelInfo(label)
    if (info.shapeHandle === null) return null
    const placed = k.transform(info.shapeHandle, parent)
    const b = k.getBoundingBox(placed)
    if (!(b.xmax > b.xmin)) return null
    const owner = doc.getReferredLabel(label) ?? label
    const what = owner === label ? info.name : doc.getLabelInfo(owner).name
    const [called, name] = [info.name, what].map((n) => (UNNAMED.test(n.trim()) ? '' : n.trim().slice(0, 80))) as [string, string]
    const id = shapes.size + 1
    shapes.set(id, placed)
    const here = times(parent, doc.getLocation(label))
    return {
      id, name: name || called || 'Unnamed piece', called: called || name,
      min: [b.xmin * MM, b.ymin * MM, b.zmin * MM], max: [b.xmax * MM, b.ymax * MM, b.zmax * MM],
      children: doc.getChildren(owner).flatMap((c) => visit(c, here) ?? []),
    }
  }
  const pieces = doc.getRoots().flatMap((r) => visit(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]) ?? [])
  doc.close()
  if (!pieces.length) throw new Problem('This STEP file has nothing in it')
  const [top] = pieces
  if (pieces.length === 1 && !top!.children.length) throw new Problem('This STEP file is one part and not a whole robot. To use it as a part, open it in the Import tab')
  return { name: pieces.length === 1 ? top!.name : 'My robot', pieces: pieces.length === 1 ? top!.children : pieces, shapes }
}

/** One 3 by 4 placement after another. */
function times(a: readonly number[], b: readonly number[]): number[] {
  return [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0)))
}

/** One piece as a part of the person's own, standing the way the robot does, with its middle at 0. */
export function pieceOf(k: OcctKernel, shape: ShapeHandle, stand: Stand): Opened {
  const [f, l, u] = ACROSS(stand)
  const turned = k.transform(shape, [...f, 0, ...l, 0, ...u, 0])
  const b = k.getBoundingBox(turned)
  const mid: Vec3 = [(b.xmin + b.xmax) / 2, (b.ymin + b.ymax) / 2, (b.zmin + b.zmax) / 2]
  const solids = k.getSubShapes(k.translate(turned, -mid[0], -mid[1], -mid[2]), 'solid')
  if (!solids.length) throw new Problem('That piece has surfaces but no solid, so it has no weight. Make it a solid in your CAD program, then export it again')
  return measured(k, solids)
}
