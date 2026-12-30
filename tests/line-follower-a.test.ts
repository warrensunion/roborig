// Line sensors, encoders and an L298N on a loop of black tape.
import { expect, it } from 'vitest'
import { startLineFollower } from './bench.ts'

it('the line follower goes all the way round the tape', async () => {
  const sim = await startLineFollower(0)
  while (sim.goalReport.outcome === 'running') sim.run(0.1)
  expect(sim.goalReport.outcome, JSON.stringify(sim.goalReport)).toBe('passed')
  // 3.32 m of tape at 2.25 steps of 0.709 mm every 10 ms is 20.8 s, plus the time to get going.
  expect(sim.physics.time).toBeGreaterThan(20)
  expect(sim.physics.time).toBeLessThan(23)
  expect(sim.events).toEqual([])
  sim.dispose()
}, 90_000)
