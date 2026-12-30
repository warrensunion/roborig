import { expect, it } from 'vitest'
import { startLineFollower } from './bench.ts'

it('the line follower manages from another starting place', async () => {
  const sim = await startLineFollower(3)
  while (sim.goalReport.outcome === 'running') sim.run(0.1)
  expect(sim.goalReport.outcome, JSON.stringify(sim.goalReport)).toBe('passed')
  sim.dispose()
}, 90_000)
it('it’s the tape it follows: with none, it drives straight past the first bend', async () => {
  const sim = await startLineFollower(0, false)
  sim.run(6)
  expect(sim.goalReport.goals[0]!.detail).toBe('passed 1 of 14 points on the way')
  sim.dispose()
}, 90_000)
