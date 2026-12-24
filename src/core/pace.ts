/** How a clock ticks for a content script: every so many ms, after resting for `rest` ms. */
export interface Pace {
  every: number
  rest: number
}

/** Calls `tick` at the pace set last, until stopped. */
export class PaceKeeper {
  private wait: ReturnType<typeof setTimeout> | undefined
  private beat: ReturnType<typeof setInterval> | undefined

  constructor(private readonly tick: () => void) {}

  set({ every, rest }: Pace): void {
    this.stop()
    if (!(every > 0))
      return
    const start = () => {
      this.beat = setInterval(this.tick, every)
    }
    if (!(rest > 0)) {
      start()
      return
    }
    this.wait = setTimeout(() => {
      start()
      this.tick()
    }, rest)
  }

  stop(): void {
    clearTimeout(this.wait)
    clearInterval(this.beat)
  }
}
