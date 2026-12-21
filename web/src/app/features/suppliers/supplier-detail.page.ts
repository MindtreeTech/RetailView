import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { RouterLink } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import { ColDef } from 'ag-grid-community';
import { NgxEchartsDirective } from 'ngx-echarts';
import { PurchaseOrderLine, SupplierDetail } from '../../core/api/api.models';
import { API, errorMessage } from '../../core/api/api.service';
import { integer, percent, shortDate } from '../../core/format/format';
import { FORMAT_PIPES } from '../../core/format/format.pipes';
import { categoryChart, CHART_COLORS } from '../../shared/chart/chart-options';
import { BASE_GRID_OPTIONS, ChipCellRenderer, DEFAULT_COL_DEF, fmt, NUM, RV_GRID_THEME } from '../../shared/grid/grid';
import { Icon } from '../../shared/icon';
import { KpiTile } from '../../shared/kpi-tile';
import { StateView } from '../../shared/state-view';
import { StatusChip } from '../../shared/status-chip';

/** Supplier drill-down: scorecard, delivery trend and purchase orders (open, late, received). */
@Component({
  selector: 'rv-supplier-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MatButtonModule,
    MatButtonToggleModule,
    AgGridAngular,
    NgxEchartsDirective,
    KpiTile,
    StateView,
    StatusChip,
    Icon,
    ...FORMAT_PIPES,
  ],
  templateUrl: './supplier-detail.page.html',
  styles: `
    .rv-back { display: inline-flex; align-items: center; gap: 4px; margin-bottom: 8px; text-decoration: none; }
    .rv-title-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    h1 { margin: 0; font-size: 22px; }
  `,
})
export class SupplierDetailPage {
  /** Route parameter (component input binding). */
  readonly supplierId = input.required<string>();

  protected readonly detail = httpResource<SupplierDetail>(() => `${API}/suppliers/${encodeURIComponent(this.supplierId())}`);
  protected readonly poFilter = signal<'all' | 'open' | 'late'>('open');

  protected readonly supplier = computed(() => (this.detail.hasValue() ? this.detail.value().supplier : null));

  protected readonly tiles = computed(() => {
    const s = this.supplier();
    return [
      { label: 'Fill rate', value: percent(s?.fillRate), sub: 'Units received ÷ ordered' },
      { label: 'On-time delivery', value: percent(s?.onTimeRate), sub: 'Delivered by due date' },
      { label: 'Lead time', value: s?.avgLeadTimeDays != null ? `${Math.round(s.avgLeadTimeDays)} days` : '—', sub: 'Order to delivery' },
      { label: 'Quality returns', value: percent(s?.qualityReturnRate), sub: s ? `${integer(s.openPos)} open POs, ${integer(s.latePos)} late` : '' },
    ];
  });

  protected readonly orders = computed(() => {
    const all = this.detail.hasValue() ? this.detail.value().purchaseOrders : [];
    switch (this.poFilter()) {
      case 'late':
        return all.filter((p) => p.isLate);
      case 'open':
        return all.filter((p) => p.status === 'OPEN' || p.status === 'PARTIAL');
      default:
        return all;
    }
  });

  protected readonly trend = computed(() => (this.detail.hasValue() ? this.detail.value().trend : []));

  protected readonly chartOptions = computed(() => {
    const t = this.trend();
    return categoryChart(
      t.map((x) => monthLabel(x.month)),
      [
        { name: 'Fill rate', data: t.map((x) => x.fillRate), color: CHART_COLORS.primary },
        { name: 'On time', data: t.map((x) => x.onTimeRate), color: CHART_COLORS.secondary },
      ],
      (v) => percent(v, 0),
    );
  });

  protected readonly theme = RV_GRID_THEME;
  protected readonly defaultColDef = DEFAULT_COL_DEF;
  protected readonly gridOptions = BASE_GRID_OPTIONS;
  protected readonly rowId = (p: { data: PurchaseOrderLine }) => `${p.data.poNumber}-${p.data.poLine}`;

  protected readonly columns: ColDef<PurchaseOrderLine>[] = [
    { headerName: 'PO', minWidth: 120, flex: 1, valueGetter: (p) => (p.data ? `${p.data.poNumber}/${p.data.poLine}` : '') },
    { field: 'productName', headerName: 'Product', minWidth: 160, flex: 2 },
    { field: 'locationName', headerName: 'Deliver to', minWidth: 140, flex: 1.5 },
    { field: 'orderedQty', headerName: 'Ordered', ...NUM, flex: 1, valueFormatter: fmt(integer) },
    { field: 'receivedQty', headerName: 'Received', ...NUM, flex: 1, valueFormatter: fmt(integer) },
    { field: 'orderDate', headerName: 'Ordered on', flex: 1, valueFormatter: fmt((v: string) => shortDate(v)) },
    { field: 'dueDate', headerName: 'Due', flex: 1, sort: 'asc', valueFormatter: fmt((v: string) => shortDate(v)) },
    { field: 'receivedDate', headerName: 'Received on', flex: 1, valueFormatter: fmt((v: string | null) => shortDate(v)) },
    {
      headerName: 'Status',
      minWidth: 120,
      flex: 1,
      valueGetter: (p) => (p.data?.isLate ? 'LATE' : p.data?.status),
      cellRenderer: ChipCellRenderer,
    },
  ];

  protected errorText(): string {
    return errorMessage(this.detail.error());
  }
}

function monthLabel(month: string): string {
  // "2026-11" or "2026-11-01" -> "Nov 26"
  const d = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return month;
  return new Intl.DateTimeFormat('en-AU', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(d);
}
