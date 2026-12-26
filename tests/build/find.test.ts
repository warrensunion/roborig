// Finding a part by what someone would type.
import { expect, it } from 'vitest'
import { findParts } from '../../src/app/build/find.ts'
import { LIBRARY } from '../../src/parts/library.ts'

const ids = (typed: string) => findParts([...LIBRARY.values()], typed).map((p) => p.id)

it('finds a part by its name, its number, or the start of a word', () => {
  expect(ids('')).toHaveLength(LIBRARY.size)
  expect(ids('996')).toEqual(['servo-mg996r'])
  expect(ids('mg996r')).toEqual(['servo-mg996r'])
  expect(ids('HC-SR04')).toEqual(['hc-sr04'])
  expect(ids('hcsr04')).toEqual(['hc-sr04'])
  expect(ids('uno board')).toEqual(['uno-r3'])
  expect(ids('zzz')).toEqual([])
})
it('doesn’t take letters from the middle of a word', () => {
  expect(ids('tt')).not.toContain('finger-notched')
  expect(ids('tt')).toContain('tt-motor')
})
