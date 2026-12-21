import { computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { map } from 'rxjs';

/** Filters shared by the operational screens. Values live in the URL so views can be bookmarked and shared. */
export interface Filters {
  days: number;
  region: string | null;
  storeId: string | null;
  channel: 'STORE' | 'ONLINE' | null;
  category: string | null;
  format: string | null;
  issue: string | null;
  status: string | null;
}

export const PERIODS = [
  { days: 7, label: 'Last 7 days' },
  { days: 28, label: 'Last 28 days' },
  { days: 90, label: 'Last 90 days' },
] as const;

export const REGIONS = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT'] as const;
export const CATEGORIES = ['Home', 'Apparel', 'Electronics', 'Outdoor', 'Beauty', 'Toys', 'Kitchen', 'Sports'] as const;
export const FORMATS = ['SUPERSTORE', 'STANDARD', 'COMPACT', 'ONLINE'] as const;
export const CHANNELS = [
  { value: 'STORE', label: 'Stores' },
  { value: 'ONLINE', label: 'Online' },
] as const;

const ALLOWED_DAYS = new Set<number>(PERIODS.map((p) => p.days));

export function parseFilters(params: ParamMap): Filters {
  const days = Number(params.get('days'));
  const channel = params.get('channel');
  return {
    days: ALLOWED_DAYS.has(days) ? days : 7,
    region: params.get('region') || null,
    storeId: params.get('storeId') || null,
    channel: channel === 'STORE' || channel === 'ONLINE' ? channel : null,
    category: params.get('category') || null,
    format: params.get('format') || null,
    issue: params.get('issue') || null,
    status: params.get('status') || null,
  };
}

/** Removes empty values so they are not sent to the API. */
export function toQuery(values: Record<string, string | number | boolean | null | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v !== null && v !== undefined && v !== '') out[k] = String(v);
  }
  return out;
}

/**
 * Reads filters from the current route's query parameters as a signal, and updates them.
 * Must be called in an injection context (component field initialiser).
 */
export function injectFilters() {
  const route = inject(ActivatedRoute);
  const router = inject(Router);
  const filters = toSignal(route.queryParamMap.pipe(map(parseFilters)), {
    initialValue: parseFilters(route.snapshot.queryParamMap),
  });

  return {
    filters,
    /** Query parameters for the common API filters. */
    apiParams: computed(() => {
      const f = filters();
      return toQuery({ days: f.days, region: f.region, storeId: f.storeId, channel: f.channel, category: f.category });
    }),
    update(patch: Partial<Filters>): void {
      const queryParams: Record<string, string | number | null> = {};
      for (const [k, v] of Object.entries(patch)) {
        queryParams[k] = v === '' || v === undefined ? null : (v as string | number | null);
      }
      void router.navigate([], { relativeTo: route, queryParams, queryParamsHandling: 'merge', replaceUrl: true });
    },
    clear(): void {
      void router.navigate([], { relativeTo: route, queryParams: {}, replaceUrl: true });
    },
  };
}

export type FilterState = ReturnType<typeof injectFilters>;
