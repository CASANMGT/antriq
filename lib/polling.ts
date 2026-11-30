export interface PollingOptions {
  intervalMs: number;
  enabled?: boolean;
  canPoll: () => boolean;
  visibilityTarget: EventTarget;
  focusTarget: EventTarget;
}

/** Keep the existing cadence, but never overlap refreshes or build a backlog. */
export function startPolling(task: (signal: AbortSignal) => Promise<void>, options: PollingOptions) {
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  let trailing: Promise<void> | null = null;
  const controller = new AbortController();

  function run(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (inFlight) return inFlight;
    inFlight = Promise.resolve()
      .then(() => {
        if (!stopped) return task(controller.signal);
      })
      .catch(() => {
        // Keep the last snapshot on transient failures; the next tick retries.
      })
      .finally(() => { inFlight = null; });
    return inFlight;
  }

  function poll() {
    if (options.enabled !== false && !stopped && !inFlight && options.canPoll()) void run();
  }

  // Manual refresh after a mutation must see the mutation, not reuse a read
  // that began before it. Coalesce manual requests into one trailing read.
  function refresh(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (trailing) return trailing;
    if (!inFlight) return run();
    trailing = inFlight.then(() => run()).finally(() => { trailing = null; });
    return trailing;
  }

  const timer = setInterval(poll, options.intervalMs);
  options.visibilityTarget.addEventListener("visibilitychange", poll);
  options.focusTarget.addEventListener("focus", poll);

  return {
    refresh,
    stop() {
      stopped = true;
      clearInterval(timer);
      controller.abort();
      options.visibilityTarget.removeEventListener("visibilitychange", poll);
      options.focusTarget.removeEventListener("focus", poll);
    },
  };
}
