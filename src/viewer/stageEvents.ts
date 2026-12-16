export type EventMap = Readonly<Record<string, readonly unknown[]>>;

export type EventListener<Events extends EventMap, Name extends keyof Events> =
  (...args: Events[Name]) => void;

export type EventErrorReporter<Events extends EventMap> =
  (event: keyof Events, error: unknown) => void;

export type EventEmitter<Events extends EventMap> = Readonly<{
  on<Name extends keyof Events>(event: Name, listener: EventListener<Events, Name>): void;
  off<Name extends keyof Events>(event: Name, listener: EventListener<Events, Name>): void;
  fire<Name extends keyof Events>(event: Name, ...args: Events[Name]): void;
  dispose(): void;
}>;

/**
 * Scoped emitter. Registering the same listener twice for one event is a no-op, edits made while
 * firing apply from the next event, and disposal stops the listeners still queued in this one.
 */
export function createEventEmitter<Events extends EventMap>(
  reportError: EventErrorReporter<Events> = (event, error) => {
    console.error(`Event listener failed for ${String(event)}`, error);
  }
): EventEmitter<Events> {
  type Channel<K extends keyof Events> = { callbacks: readonly EventListener<Events, K>[] };
  const channels: { [K in keyof Events]?: Channel<K> } = Object.create(null);
  let disposed = false;

  function on<K extends keyof Events>(event: K, listener: EventListener<Events, K>): void {
    if (disposed) return;
    const channel: Channel<K> = channels[event] ??= { callbacks: [] };
    if (!channel.callbacks.includes(listener)) channel.callbacks = [...channel.callbacks, listener];
  }

  function off<K extends keyof Events>(event: K, listener: EventListener<Events, K>): void {
    const channel = channels[event];
    if (channel) channel.callbacks = channel.callbacks.filter(item => item !== listener);
  }

  function fire<K extends keyof Events>(event: K, ...args: Events[K]): void {
    const channel = channels[event];
    if (!channel) return;
    // Snapshot by replacing the list on writes. Frame dispatch needs no array copy.
    for (const listener of channel.callbacks) {
      if (disposed) return;
      try {
        listener(...args);
      } catch (error) {
        reportError(event, error);
      }
    }
  }

  function dispose(): void {
    disposed = true;
    for (const key of Reflect.ownKeys(channels)) Reflect.deleteProperty(channels, key);
  }

  return { on, off, fire, dispose };
}

/** Changes the scene owner publishes so panels derive their text from current state. */
export type StageEvents = {
  render: [];
  modelsChanged: [];
  activeModelChanged: [id: string | null];
  selectionChanged: [];
  visibilityChanged: [];
  materialChanged: [];
  sectionsChanged: [];
};

export function createStageEvents(): EventEmitter<StageEvents> {
  return createEventEmitter<StageEvents>();
}
