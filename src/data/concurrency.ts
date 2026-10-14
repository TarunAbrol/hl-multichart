/** Tiny promise semaphore: at most `limit` tasks run at once, rest are queued FIFO. */
export class Semaphore {
  private running = 0
  private queue: Array<() => void> = []
  private readonly limit: number
  constructor(limit: number) {
    this.limit = limit
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= this.limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve))
    }
    this.running++
    try {
      return await task()
    } finally {
      this.running--
      const next = this.queue.shift()
      if (next) next()
    }
  }

  get pending(): number {
    return this.queue.length
  }
}
