export const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

export const round = (x: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};

/** Waits for `work`, but never longer than `ms`. A failure counts as finished. */
export function atMost(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    work.then(done, done);
  });
}

/** A list of (time, value) samples that forgets anything older than `windowMs`. */
export class TimeWindow<T> {
  private items: { t: number; v: T }[] = [];
  constructor(public windowMs: number) {}

  push(t: number, v: T): void {
    this.items.push({ t, v });
    this.prune(t);
  }

  prune(now: number): void {
    const cutoff = now - this.windowMs;
    let i = 0;
    while (i < this.items.length && this.items[i].t < cutoff) i++;
    if (i > 0) this.items.splice(0, i);
  }

  values(): T[] {
    return this.items.map((x) => x.v);
  }

  entries(): readonly { t: number; v: T }[] {
    return this.items;
  }

  get length(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }
}

export const mean = (xs: readonly number[]): number =>
  xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
