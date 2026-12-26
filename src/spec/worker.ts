// Reads one CAD assembly off the page's own thread. It does one job and is then thrown away, which gives back the memory
// the CAD kernel took.
import kernelUrl from 'occt-wasm/dist/occt-wasm.wasm?url'
import manifoldUrl from 'manifold-3d/manifold.wasm?url'
import { finish, type Imported } from '../cad/import/import.ts'
import { loadKernel } from '../cad/kernel.ts'
import { Problem } from '../cad/problem.ts'
import type { Piece, Stand } from './pieces.ts'
import { pieceOf, readAssembly } from './step.ts'

export type ToReader = { bytes: Uint8Array; /** One piece to make into a part, or null for the whole list. */ make: { piece: number; stand: Stand } | null }
export type FromReader = { type: 'read'; name: string; pieces: Piece[] } | { type: 'made'; part: Imported } | { type: 'failed'; message: string }

const reply = (message: FromReader) => postMessage(message)

onmessage = async ({ data: { bytes, make } }: MessageEvent<ToReader>) => {
  try {
    const k = await loadKernel(kernelUrl)
    const { name, pieces, shapes } = readAssembly(k, new TextDecoder().decode(bytes))
    if (!make) return reply({ type: 'read', name, pieces })
    const shape = shapes.get(make.piece)
    if (shape === undefined) throw new Problem('That piece isn’t in the file any more. Open the CAD file again')
    reply({ type: 'made', part: await finish(pieceOf(k, shape, make.stand), 1, { kernel: kernelUrl, manifold: manifoldUrl }) })
  } catch (e) {
    if (!(e instanceof Problem)) console.error(e)
    reply({ type: 'failed', message: e instanceof Problem ? e.message : 'RoboRig couldn’t make sense of this file. Try exporting it again' })
  }
}
