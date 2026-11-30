"use client";

import { useCallback, useEffect, useRef } from "react";
import { startPolling } from "./polling";

const noBackgroundPolling = () => false;

export function usePolling(
  task: (signal: AbortSignal) => Promise<void>,
  intervalMs: number,
  enabled = true,
  pollWhenHidden: () => boolean = noBackgroundPolling,
) {
  const polling = useRef<ReturnType<typeof startPolling> | null>(null);

  useEffect(() => {
    const current = startPolling(task, {
      intervalMs,
      enabled,
      canPoll: () => !document.hidden || pollWhenHidden(),
      visibilityTarget: document,
      focusTarget: window,
    });
    polling.current = current;
    return () => {
      current.stop();
      polling.current = null;
    };
  }, [task, intervalMs, enabled, pollWhenHidden]);

  return useCallback(() => polling.current?.refresh() ?? Promise.resolve(), []);
}
