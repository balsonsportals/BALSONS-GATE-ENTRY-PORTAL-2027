import { useEffect, useRef, useState } from 'react';

export const PING_POLL_INTERVAL_MS = 30_000;
export const PING_AMBER_THRESHOLD_MS = 500;
export const PING_RED_THRESHOLD_MS = 2000;
const PING_TIMEOUT_MS = 8_000;

export type PingSeverity = 'idle' | 'good' | 'amber' | 'red' | 'offline';

export interface LatencySnapshot {
  rttMs: number | null;
  severity: PingSeverity;
  lastCheckedAt: string | null;
  unreachable: boolean;
}

export function classifyPingLatency(rttMs: number | null, isOffline: boolean, unreachable = false): PingSeverity {
  if (isOffline) return 'offline';
  if (unreachable) return 'red';
  if (rttMs === null) return 'idle';
  if (rttMs > PING_RED_THRESHOLD_MS) return 'red';
  if (rttMs > PING_AMBER_THRESHOLD_MS) return 'amber';
  return 'good';
}

export async function measureDummyEndpointRtt(signal?: AbortSignal): Promise<number> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), PING_TIMEOUT_MS);

  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const startedAt = performance.now();
  try {
    const res = await fetch('/api/ping', {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Ping endpoint returned HTTP ${res.status}`);
    }
    await res.text();
    return Math.max(1, Math.round(performance.now() - startedAt));
  } finally {
    window.clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}

export function useLatencyMonitor(enabled: boolean, isOffline: boolean): LatencySnapshot {
  const [state, setState] = useState<LatencySnapshot>(() => ({
    rttMs: null,
    severity: isOffline ? 'offline' : 'idle',
    lastCheckedAt: null,
    unreachable: false,
  }));
  const inFlightRef = useRef<boolean>(false);

  useEffect(() => {
    if (!enabled) {
      setState({
        rttMs: null,
        severity: isOffline ? 'offline' : 'idle',
        lastCheckedAt: null,
        unreachable: false,
      });
      return;
    }

    if (isOffline) {
      setState((prev) => ({
        ...prev,
        severity: 'offline',
        unreachable: false,
      }));
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;

    const runPoll = async () => {
      if (cancelled || inFlightRef.current) return;
      inFlightRef.current = true;
      activeController = new AbortController();

      try {
        const rttMs = await measureDummyEndpointRtt(activeController.signal);
        if (cancelled) return;
        setState({
          rttMs,
          severity: classifyPingLatency(rttMs, false, false),
          lastCheckedAt: new Date().toISOString(),
          unreachable: false,
        });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === 'AbortError' && activeController.signal.aborted) {
          // Timeout or aborted request counts as high/unreachable latency
          setState({
            rttMs: null,
            severity: 'red',
            lastCheckedAt: new Date().toISOString(),
            unreachable: true,
          });
        } else {
          setState({
            rttMs: null,
            severity: 'red',
            lastCheckedAt: new Date().toISOString(),
            unreachable: true,
          });
        }
      } finally {
        inFlightRef.current = false;
        activeController = null;
      }
    };

    void runPoll();
    const intervalId = window.setInterval(() => {
      void runPoll();
    }, PING_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      activeController?.abort();
      inFlightRef.current = false;
    };
  }, [enabled, isOffline]);

  return state;
}
