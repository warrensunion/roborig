// Undo and redo for whatever is on the bench.
const MOST = 500

export class History<T> {
  private now: T
  private before: T[] = []
  private after: T[] = []
  private merge: string | null = null

  constructor(now: T) {
    this.now = now
  }
  get canUndo(): boolean {
    return this.before.length > 0
  }
  get canRedo(): boolean {
    return this.after.length > 0
  }
  /** Changes with the same `merge`, one after another, are undone together, as when a number is typed. */
  change(next: T, merge: string | null = null): void {
    if (!merge || merge !== this.merge) this.before = [...this.before.slice(1 - MOST), this.now]
    this.after = []
    this.merge = merge
    this.now = next
  }
  /** What to go back to, or null at the start. */
  undo(): T | null {
    return this.step(this.before, this.after)
  }
  redo(): T | null {
    return this.step(this.after, this.before)
  }
  private step(from: T[], to: T[]): T | null {
    if (!from.length) return null
    to.push(this.now)
    this.now = from.pop()!
    this.merge = null
    return this.now
  }
}
