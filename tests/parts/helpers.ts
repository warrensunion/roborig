import { expect } from 'vitest'

export const RPM = (2 * Math.PI) / 60

export function within(actual: number, expected: number, percent: number): void {
  expect(Math.abs(actual - expected), `${actual} should be within ${percent}% of ${expected}`).toBeLessThanOrEqual((Math.abs(expected) * percent) / 100)
}
