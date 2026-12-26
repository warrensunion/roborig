// A whole build spec: every file a person gave, put together and matched to real parts. This is what the app talks to.
import type { PartLibrary } from '../core/assembly.ts'
import type { TaskFile } from '../core/format.ts'
import { join, type Draft } from './draft.ts'
import { draftOfPieces, type Piece, type Stand } from './pieces.ts'
import { listedIn, settle, type Answers, type Plan } from './settle.ts'

/** One file, as far as it can be read without knowing what parts we have. */
export type Source = { kind: 'written'; file: string; draft: Draft } | { kind: 'cad'; file: string; name: string; pieces: Piece[] }

export function planFor(sources: readonly Source[], library: PartLibrary, tasks: readonly TaskFile[], answers: Answers): { draft: Draft; plan: Plan; stand: Stand | null } {
  const written = join(sources.flatMap((s) => (s.kind === 'written' ? [s.draft] : [])))
  const cad = sources.find((s) => s.kind === 'cad')
  if (!cad) return { draft: written, plan: settle(written, library, tasks, answers), stand: null }
  const { draft, stand } = draftOfPieces(cad.name, cad.pieces, library, answers, listedIn(written, library, answers))
  const both = join([written, draft])
  return { draft: both, plan: settle(both, library, tasks, answers), stand }
}
