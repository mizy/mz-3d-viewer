type Entry = { bytes: number; last: number; release(): void };

/** Visible geometry is pinned for the frame. Evict least-recently drawn pages first. */
export class PageResidency {
  private readonly entries = new Map<object, Entry>();
  private frame = 0;
  uploaded = 0;
  bytes = 0;
  deferred = false;

  private capacity = 0;
  private upload = 0;

  begin(budget: { residentBytes: number; uploadBytes: number }) {
    this.frame++;
    this.capacity = budget.residentBytes;
    this.upload = budget.uploadBytes;
    this.uploaded = 0;
    this.deferred = false;
  }

  admit(key: object, bytes: number, release: () => void) {
    const entry = this.entries.get(key);
    const cost = bytes - (entry?.bytes ?? 0);
    if (cost > 0 && this.uploaded > 0 && this.uploaded + cost > this.upload) {
      this.deferred = true;
      if (entry) entry.last = this.frame;
      return false;
    }
    this.uploaded += Math.max(cost, 0);
    this.bytes += cost;
    this.entries.set(key, { bytes, last: this.frame, release });
    return true;
  }

  forget(key: object) {
    const entry = this.entries.get(key);
    if (entry) this.bytes -= entry.bytes;
    this.entries.delete(key);
  }

  trim() {
    if (this.bytes <= this.capacity) return;
    const stale = [...this.entries].filter(([, e]) => e.last !== this.frame);
    stale.sort((a,b) => a[1].last - b[1].last);
    for (const [key, entry] of stale) {
      this.forget(key);
      entry.release();
      if (this.bytes <= this.capacity) break;
    }
  }
}
