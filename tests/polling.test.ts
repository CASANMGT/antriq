import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPolling } from "@/lib/polling";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("live polling", () => {
  let visibility: EventTarget;
  let focus: EventTarget;
  let hidden: boolean;
  let notifications: boolean;
  const cleanups: (() => void)[] = [];

  function start(task = vi.fn<(signal: AbortSignal) => Promise<void>>(async () => {}), enabled = true, intervalMs = 4000) {
    const polling = startPolling(task, {
      intervalMs,
      enabled,
      canPoll: () => !hidden || notifications,
      visibilityTarget: visibility,
      focusTarget: focus,
    });
    cleanups.push(polling.stop);
    return { ...polling, task };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = new EventTarget();
    focus = new EventTarget();
    hidden = false;
    notifications = false;
  });
  afterEach(() => {
    cleanups.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
  });

  it("keeps the four-second visible cadence without a duplicate initial fetch", async () => {
    const { task } = start();
    await vi.advanceTimersByTimeAsync(3999);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8000);
    expect(task).toHaveBeenCalledTimes(3);
  });

  it("skips hidden-tab requests and immediately refreshes on return", async () => {
    const { task } = start();
    hidden = true;
    visibility.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(12000);
    expect(task).not.toHaveBeenCalled();
    hidden = false;
    visibility.dispatchEvent(new Event("visibilitychange"));
    focus.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("preserves background call detection for guests with notification permission", async () => {
    const { task } = start();
    hidden = true;
    notifications = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(task).toHaveBeenCalledTimes(1);
    notifications = false;
    await vi.advanceTimersByTimeAsync(8000);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("never overlaps slow requests or queues missed timer ticks", async () => {
    const pending = deferred();
    const task = vi.fn(() => pending.promise);
    start(task);
    await vi.advanceTimersByTimeAsync(20000);
    expect(task).toHaveBeenCalledTimes(1);
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("queues one fresh read after a mutation rather than reusing an earlier snapshot", async () => {
    const pending = deferred();
    const task = vi.fn(async () => {});
    task.mockImplementationOnce(() => pending.promise);
    const { refresh } = start(task);
    await vi.advanceTimersByTimeAsync(4000);
    const first = refresh();
    const second = refresh();
    expect(first).toBe(second);
    expect(task).toHaveBeenCalledTimes(1);
    pending.resolve();
    await first;
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("retries on the normal cadence after a network failure", async () => {
    const task = vi.fn(async () => {});
    task.mockRejectedValueOnce(new Error("offline"));
    start(task);
    await vi.advanceTimersByTimeAsync(8000);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("stops automatic reads for final/deleted tickets but permits explicit refreshes", async () => {
    const { task, refresh } = start(undefined, false);
    await vi.advanceTimersByTimeAsync(12000);
    focus.dispatchEvent(new Event("focus"));
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(task).not.toHaveBeenCalled();
    await refresh();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("retains the eight-second owner dashboard cadence", async () => {
    const { task } = start(undefined, true, 8000);
    await vi.advanceTimersByTimeAsync(16000);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("aborts stale reads and removes timers/listeners on cleanup", async () => {
    const pending = deferred();
    let signal!: AbortSignal;
    const task = vi.fn(async (current: AbortSignal) => {
      signal = current;
      await pending.promise;
    });
    const { stop, refresh } = start(task);
    await vi.advanceTimersByTimeAsync(4000);
    const queued = refresh();
    stop();
    expect(signal.aborted).toBe(true);
    pending.resolve();
    await queued;
    visibility.dispatchEvent(new Event("visibilitychange"));
    focus.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(12000);
    expect(task).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
