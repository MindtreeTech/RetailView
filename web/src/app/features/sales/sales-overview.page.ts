import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { NgxEchartsDirective } from 'ngx-echarts';
import { CategorySales, ItemList, SalesDailyPoint, SalesKpis } from '../../core/api/api.models';
import { API, errorMessage } from '../../core/api/api.service';
import { PERIODS, injectFilters, toQuery } from '../../core/filters/filter-state';
import {
  compactCurrency,
  currency,
  direction,
  percent,
  points,
  shortDate,
  signedPercent,
} from '../../core/format/format';
import { FORMAT_PIPES } from '../../core/format/format.pipes';
import { autoRefresh } from '../../core/refresh/auto-refresh';
import { categoryChart, CHART_COLORS } from '../../shared/chart/chart-options';
import { FilterBar } from '../../shared/filter-bar';
import { KpiTile } from '../../shared/kpi-tile';
import { PageHeader } from '../../shared/page-header';
import { StateView } from '../../shared/state-view';
import { StatusChip } from '../../shared/status-chip';

/** Screen 1: Sales overview for leaders (results, margin, online share, category performance). */
@Component({
  selector: 'rv-sales-overview-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeader, FilterBar, KpiTile, StateView, StatusChip, NgxEchartsDirective, ...FORMAT_PIPES],
  templateUrl: './sales-overview.page.html',
})
export class SalesOverviewPage {
  protected readonly f = injectFilters();

  protected readonly kpis = httpResource<SalesKpis>(() => ({ url: `${API}/sales/kpis`, params: this.f.apiParams() }));
  protected readonly daily = httpResource<{ points: SalesDailyPoint[] }>(() => ({
    url: `${API}/sales/daily`,
    params: this.f.apiParams(),
  }));
  protected readonly categories = httpResource<ItemList<CategorySales>>(() => ({
    url: `${API}/sales/categories`,
    params: { ...this.f.apiParams(), ...toQuery({ limit: 5 }) },
  }));

  protected readonly refresh = autoRefresh(() => [this.kpis, this.daily, this.categories]);

  protected readonly title = computed(() => {
    const p = PERIODS.find((x) => x.days === this.f.filters().days);
    return `Sales overview: ${(p?.label ?? 'Last 7 days').toLowerCase()}`;
  });

  protected readonly tiles = computed(() => {
    const k = this.kpis.hasValue() ? this.kpis.value() : null;
    const marginGap = k?.grossMargin != null && k.grossMarginTarget != null ? k.grossMargin - k.grossMarginTarget : null;
    return [
      {
        label: 'Net sales',
        value: compactCurrency(k?.netSales),
        sub: k?.netSalesVsLyPct != null ? `${signedPercent(k.netSalesVsLyPct)} vs. last year` : 'No last-year data',
        trend: direction(k?.netSalesVsLyPct),
        tone: tone(k?.netSalesVsLyPct),
      },
      {
        label: 'Online share',
        value: percent(k?.onlineShare, 0),
        sub: k?.onlineShareChangePts != null ? points(k.onlineShareChangePts, 0) : '',
        trend: direction(k?.onlineShareChangePts),
        tone: null,
      },
      {
        label: 'Average basket',
        value: currency(k?.avgBasket),
        sub: k?.avgBasketVsLyPct != null ? `${signedPercent(k.avgBasketVsLyPct)} vs. last year` : '',
        trend: direction(k?.avgBasketVsLyPct),
        tone: tone(k?.avgBasketVsLyPct),
      },
      {
        label: 'Gross margin',
        value: percent(k?.grossMargin),
        sub: k?.grossMarginTarget != null ? `Target ${percent(k.grossMarginTarget, 0)}` : '',
        trend: null,
        tone: tone(marginGap),
      },
    ] as const;
  });

  protected readonly chartOptions = computed(() => {
    const pts = this.daily.hasValue() ? this.daily.value().points : [];
    const labels = pts.map((p) => (pts.length <= 7 ? weekday(p.date) : shortDate(p.date)));
    return categoryChart(
      labels,
      [
        { name: 'This year', data: pts.map((p) => p.netSales), color: CHART_COLORS.primary },
        { name: 'Last year', data: pts.map((p) => p.netSalesLy), color: CHART_COLORS.comparison, dashed: true },
      ],
      (v) => (v === 0 ? '$0' : compactCurrency(v, 1)),
      { yMin: 0 },
    );
  });

  protected readonly lastUpdated = computed(() => (this.kpis.hasValue() ? this.kpis.value().lastUpdated : null) ?? this.refresh.lastRefreshed());

  protected error(r: { error(): unknown }): string {
    return errorMessage(r.error());
  }

  protected growthLabel(v: number | null): string {
    return signedPercent(v);
  }

  protected growthTone(v: number | null): 'good' | 'warn' | 'neutral' {
    const d = direction(v);
    if (d === 'flat' || v == null) return 'neutral';
    if (v < 0) return 'warn';
    return v >= 0.03 ? 'good' : 'neutral';
  }

  protected refreshAll(): void {
    this.refresh.refreshNow();
  }
}

function tone(v: number | null | undefined): 'good' | 'bad' | null {
  if (v == null || Math.abs(v) < 0.0005) return null;
  return v > 0 ? 'good' : 'bad';
}

function weekday(date: string): string {
  return new Intl.DateTimeFormat('en-AU', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}
