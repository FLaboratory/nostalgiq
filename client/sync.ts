/** Monotone Uhr, die auf die Serverzeit umrechnet. */
export class Clock {
  offset = 0;
  rtt = Infinity;

  now(): number {
    return local() + this.offset;
  }

  /** Mehrere Pings, es zählt der mit der kürzesten Laufzeit. */
  async sync(ping: () => Promise<number>, count = 8, time: () => number = local): Promise<void> {
    let best = { rtt: Infinity, offset: this.offset };
    for (let i = 0; i < count; i++) {
      const sent = time();
      const server = await ping();
      const received = time();
      const rtt = received - sent;
      if (rtt < best.rtt) best = { rtt, offset: server - (sent + received) / 2 };
    }
    this.rtt = best.rtt;
    this.offset = best.offset;
  }
}

const local = () => performance.timeOrigin + performance.now();

const THRESHOLD = 0.3;
const SAMPLES = 5;
const SETTLE_MS = 700;
const MIN_PAUSE_MS = 3_000;
const MAX_PAUSE_MS = 30_000;
const STABLE_MS = 20_000;

/** Entscheidet, wann gesprungen wird. Abweichungen in Sekunden, positiv heißt zu weit vorn. */
export class DriftController {
  /** gelernte Verzögerung eines Sprungs */
  lead = 0.1;
  drift: number | null = null;
  corrections = 0;
  private samples: number[] = [];
  private lastSeek = -Infinity;
  private pause = MIN_PAUSE_MS;
  private inSyncSince: number | null = null;
  private learning = false;

  /** Liefert die Sekunden, die zur Sollposition zu addieren sind, wenn jetzt gesprungen werden soll. */
  add(drift: number, now: number): number | null {
    if (now - this.lastSeek < SETTLE_MS) return null;
    this.samples.push(drift);
    if (this.samples.length < SAMPLES) return null;
    if (this.samples.length > SAMPLES) this.samples.shift();
    this.drift = [...this.samples].sort((a, b) => a - b)[SAMPLES >> 1]!;

    if (this.learning) {
      this.learning = false;
      if (Math.abs(this.drift) < 2) this.lead = Math.min(1.5, Math.max(0, this.lead - this.drift));
    }
    if (Math.abs(this.drift) < THRESHOLD) {
      this.inSyncSince ??= now;
      if (now - this.inSyncSince > STABLE_MS) this.pause = MIN_PAUSE_MS;
      return null;
    }
    this.inSyncSince = null;
    if (now - this.lastSeek < this.pause) return null;
    if (this.lastSeek > -Infinity) this.pause = Math.min(MAX_PAUSE_MS, this.pause * 2);
    this.corrections++;
    this.seeked(now);
    return this.lead;
  }

  private seeked(now: number): void {
    this.lastSeek = now;
    this.learning = true;
    this.samples = [];
  }

  /** Nach Puffern oder Werbung: die alten Messungen gelten nicht mehr, ein Sprung ist sofort erlaubt. */
  disturbed(now: number): void {
    // Das Puffern direkt nach einem eigenen Sprung ist keine Störung.
    if (now - this.lastSeek < MIN_PAUSE_MS) return;
    this.samples = [];
    this.learning = false;
    this.lastSeek = Math.min(this.lastSeek, now - this.pause);
  }

  /** Neuer Song: Gelerntes behalten, Messungen verwerfen. */
  reset(): void {
    this.samples = [];
    this.drift = null;
    this.lastSeek = -Infinity;
    this.pause = MIN_PAUSE_MS;
    this.inSyncSince = null;
    this.learning = false;
  }
}
