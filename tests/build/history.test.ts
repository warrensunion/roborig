import { expect, it } from 'vitest'
import { History } from '../../src/app/build/history.ts'

it('goes back to the start and forward again', () => {
  const h = new History(0)
  for (const v of [1, 2, 3]) h.change(v)
  expect([h.undo(), h.undo(), h.undo(), h.undo()]).toEqual([2, 1, 0, null])
  expect(h.canUndo).toBe(false)
  expect([h.redo(), h.redo(), h.redo(), h.redo()]).toEqual([1, 2, 3, null])
})
it('forgets what was undone once something else changes', () => {
  const h = new History('a')
  h.change('b')
  h.undo()
  h.change('c')
  expect(h.canRedo).toBe(false)
  expect(h.undo()).toBe('a')
})
it('undoes one long drag of a number in one go', () => {
  const h = new History(0)
  h.change(1, 'slide uno')
  h.change(2, 'slide uno')
  h.change(3, 'turn uno')
  h.change(4)
  h.change(5)
  expect([h.undo(), h.undo(), h.undo(), h.undo()]).toEqual([4, 3, 2, 0])
})
it('starts a new step after an undo, even for the same number', () => {
  const h = new History(0)
  h.change(1, 'slide uno')
  h.undo()
  h.change(2, 'slide uno')
  expect(h.undo()).toBe(0)
})
