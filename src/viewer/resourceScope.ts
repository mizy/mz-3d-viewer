export type DisposableLike = Readonly<{ dispose(): void }>;

/**
 * Collects cleanup owned by one object. `defer` is for ad-hoc resources; `add` is for objects that
 * already expose `dispose()`.
 */
export class ResourceScope {
  private readonly cleanups: Array<() => void> = [];
  private disposed = false;

  get isDisposed(): boolean { return this.disposed; }

  defer(cleanup: () => void): () => void {
    if (this.disposed) {
      cleanup();
      return () => {};
    }
    let active = true;
    this.cleanups.push(() => {
      if (!active) return;
      active = false;
      cleanup();
    });
    return () => { active = false; };
  }

  add<T extends DisposableLike>(resource: T): T {
    this.defer(() => resource.dispose());
    return resource;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const errors: unknown[] = [];
    for (const cleanup of this.cleanups.splice(0).reverse()) {
      try { cleanup(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Resource cleanup failed");
  }
}

/** Adapter for browser observers and workers that expose `disconnect()` or `terminate()`. */
export function toDisposable(resource: { disconnect(): void } | { terminate(): void }): DisposableLike {
  return { dispose: () => {
    if ("disconnect" in resource) resource.disconnect();
    else resource.terminate();
  } };
}
