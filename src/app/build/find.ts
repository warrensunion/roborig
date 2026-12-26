// Finding a part in the drawer by typing.
import type { PartFile } from '../../core/format.ts'

/** Whole words, and the number inside one: someone after an MG996R may only type 996. */
const wordsIn = (text: string) => text.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
const parts = (p: PartFile) => wordsIn(`${p.name} ${p.summary} ${p.category} ${p.id}`).flatMap((w) => [w, ...(/^[a-z]+(\d.*)$/.exec(w)?.slice(1) ?? [])]).concat(p.id.replaceAll('-', '').toLowerCase())

/** Every word has to start one of the part's, or "tt" would find every little thing. */
export function findParts(all: readonly PartFile[], typed: string): PartFile[] {
  const words = wordsIn(typed)
  return all.filter((p) => {
    const has = words.length ? parts(p) : []
    return words.every((w) => has.some((h) => h.startsWith(w)))
  })
}
