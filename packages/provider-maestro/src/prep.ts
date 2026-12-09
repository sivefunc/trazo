// Device prep again after every call that may undo it (spec 6.4): a relaunch with `clearState`
// can bring the device's own status bar back, so the prep runs again after it. It is idempotent
// (`prepare` keeps the settings from before its first run), and skipped when the last one ran in
// the same second.

export interface PrepDeps {
  prepare(): Promise<void>
  /** iOS: whether the frozen status bar still holds; undefined on Android. */
  holds?: () => Promise<boolean>
  log(line: string): void
  now?: () => number // ms; tests pass a clock
}

export class DevicePrep {
  /** How many times the prep ran, for checks. */
  count = 0
  private last: number | undefined // the second of the last prep
  private told = false
  private closed = false
  private running: Promise<void> | undefined // the prep in flight
  private deps: PrepDeps

  constructor(deps: PrepDeps) {
    this.deps = deps
  }

  private second(): number {
    return Math.floor((this.deps.now ?? Date.now)() / 1000)
  }

  /**
   * Runs the prep, unless it already ran this second or the prep is closed. A failure is logged,
   * not thrown.
   */
  async again(): Promise<void> {
    const now = this.second()
    if (this.closed || this.last === now) return
    this.last = now
    this.count++
    const run = this.deps.prepare().catch((e: unknown) => {
      this.deps.log(
        `The device could not be prepared: ${e instanceof Error ? e.message : String(e)}`,
      )
    })
    this.running = run
    await run
  }

  /**
   * No prep from now on, and the one in flight finished: `stop` calls it before it restores the
   * device, so a prep a cut run left going cannot set the values again after the restore.
   */
  async close(): Promise<void> {
    this.closed = true
    await this.running
  }

  /** Before a capture (iOS): when the frozen status bar is gone, the prep runs again, said once. */
  async beforeCapture(): Promise<void> {
    if (!this.deps.holds) return
    let holds: boolean
    try {
      holds = await this.deps.holds()
    } catch {
      return // the check itself failed; the capture goes on
    }
    if (holds) return
    if (!this.told) {
      this.told = true
      this.deps.log(
        'the status bar no longer showed 9:41 before a capture; the override was set again',
      )
    }
    this.last = undefined
    await this.again()
  }
}
