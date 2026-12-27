// From files on the page to a spec, and from a piece of a CAD file to a part.
import { MOST_BYTES as MOST_CAD, tooBig, type Imported } from '../cad/import/import.ts'
import { toDataUrl, writeGlb } from '../cad/glb.ts'
import { MATERIALS, idFrom } from '../cad/looks.ts'
import { makePart } from '../cad/make-part.ts'
import type { PartLibrary } from '../core/assembly.ts'
import type { Material, PartFile } from '../core/format.ts'
import { readFile, type Read } from './open.ts'
import type { Stand } from './pieces.ts'
import type { Source } from './spec.ts'
import type { FromReader, ToReader } from './worker.ts'

function ask(message: ToReader): Promise<FromReader> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  return new Promise<FromReader>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<FromReader>) => (data.type === 'failed' ? reject(new Error(data.message)) : resolve(data))
    worker.onerror = () => reject(new Error('The part of RoboRig that reads CAD files stopped. Reload the page, or export the file with less detail'))
    worker.postMessage(message, [message.bytes.buffer])
  }).finally(() => worker.terminate())
}

/** CAD files opened since the page was, for making parts out of them. Only their list of pieces is kept for later. */
const opened = new Map<string, File>()
export const canMake = (file: string) => opened.has(file)

const bytesOf = async (file: File) => new Uint8Array(await file.arrayBuffer().catch(() => {
  throw new Error(`${file.name} can’t be read. If it’s a folder, open it and drop in the file itself`)
}))

export async function openFile(file: File): Promise<Source | Extract<Read, { kind: 'prose' }>> {
  if (file.size > MOST_CAD) throw tooBig(file.size)
  const bytes = await bytesOf(file)
  const read = readFile(file.name, bytes)
  if (read.kind !== 'step') return read
  const answer = await ask({ bytes, make: null })
  if (answer.type !== 'read') throw new Error('The reader answered out of turn')
  opened.set(file.name, file)
  return { kind: 'cad', file: file.name, name: answer.name, pieces: answer.pieces }
}

export async function makeFrom(file: string, piece: number, stand: Stand, name: string, material: Material, library: PartLibrary): Promise<{ part: PartFile; notes: string[] }> {
  const from = opened.get(file)
  if (!from) throw new Error(`Open ${file} again to use its shapes. The page only remembers where its pieces were`)
  const answer = await ask({ bytes: await bytesOf(from), make: { piece, stand } })
  if (answer.type !== 'made') throw new Error('The reader answered out of turn')
  return { part: partFrom(answer.part, name, material, library), notes: answer.part.notes }
}

export function partFrom(solid: Imported, name: string, material: Material, library: PartLibrary): PartFile {
  const { color, finish } = MATERIALS[material]
  return makePart({
    id: idFrom(name, library), name, material, mass: solid.mass, surface: solid.surface, hulls: solid.collision.hulls, simple: solid.collision.simple,
    color, finish, display: toDataUrl(writeGlb(solid.surface)), summary: `Made of ${MATERIALS[material].label.split(',')[0]!.toLowerCase().replace('pla', 'PLA')}, from a CAD assembly`,
  })
}
