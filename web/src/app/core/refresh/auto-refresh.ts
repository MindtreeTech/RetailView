import { DestroyRef, inject, signal } from '@angular/core';

export interface Reloadable {
  reload(): boolean;
}

export const REFRESH_INTERVAL_MS = 60_000;

/**
 * Reloads the given resources every minute (matching the API's 60-second cache) while the tab is visible,
 * and exposes the time of the last refresh. Call in an injection context.
 */
export function autoRefresh(resources: () => Reloadable[], intervalMs = REFRESH_INTERVAL_MS) {
  const lastRefreshed = signal<Date>(new Date());
  const refreshNow = () => {
    for (const r of resources()) r.reload();
    lastRefreshed.set(new Date());
  };
  const timer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') refreshNow();
  }, intervalMs);
  inject(DestroyRef).onDestroy(() => clearInterval(timer));
  return { lastRefreshed: lastRefreshed.asReadonly(), refreshNow };
}
