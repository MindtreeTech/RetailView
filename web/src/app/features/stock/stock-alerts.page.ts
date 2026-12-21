import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { AgGridAngular } from 'ag-grid-angular';
import { ColDef } from 'ag-grid-community';
import { firstValueFrom } from 'rxjs';
import { AlertDecision, Paged, StockAlert, StockIssue, StockKpis } from '../../core/api/api.models';
import { API, ApiService, errorMessage } from '../../core/api/api.service';
import { injectFilters, toQuery } from '../../core/filters/filter-state';
import { compactCurrency, decimal, integer, percent, shortDate } from '../../core/format/format';
import { autoRefresh } from '../../core/refresh/auto-refresh';
import { FilterBar } from '../../shared/filter-bar';
import { BASE_GRID_OPTIONS, ChipCellRenderer, DEFAULT_COL_DEF, fmt, NUM, RV_GRID_THEME } from '../../shared/grid/grid';
import { Icon } from '../../shared/icon';
import { KpiTile } from '../../shared/kpi-tile';
import { PageHeader } from '../../shared/page-header';
import { StateView } from '../../shared/state-view';
import { AlertActionsCell, AlertActionsParams } from './alert-actions-cell';
import { DecisionDialog, DecisionDialogData, DecisionDialogResult } from './decision-dialog';

const ISSUES: { value: StockIssue; label: string }[] = [
  { value: 'OUT_OF_STOCK', label: 'Out of stock' },
  { value: 'STOCK_OUT_RISK', label: 'Stock-out risk' },
  { value: 'LOW', label: 'Low' },
  { value: 'OVERSTOCK', label: 'Overstock' },
];

/** Screen 3: Stock alerts for store teams and planners. Prioritises stock problems and suggests actions. */
@Component({
  selector: 'rv-stock-alerts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageHeader,
    FilterBar,
    KpiTile,
    StateView,
    Icon,
    AgGridAngular,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatSelectModule,
    MatPaginatorModule,
  ],
  templateUrl: './stock-alerts.page.html',
  styles: `
    .rv-issue-filter { width: 160px; }
    .rv-alert-status { margin-left: auto; }
    @media (max-width: 599.98px) { .rv-alert-status { margin-left: 0; } }
  `,
})
export class StockAlertsPage {
  private readonly api = inject(ApiService);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  protected readonly f = injectFilters();
  protected readonly issues = ISSUES;

  protected readonly page = signal(1);
  protected readonly pageSize = signal(50);

  private readonly scopeParams = computed(() => {
    const x = this.f.filters();
    return toQuery({ storeId: x.storeId, region: x.region });
  });

  protected readonly kpis = httpResource<StockKpis>(() => ({ url: `${API}/stock/kpis`, params: this.scopeParams() }));
  protected readonly alerts = httpResource<Paged<StockAlert>>(() => {
    const x = this.f.filters();
    return {
      url: `${API}/stock/alerts`,
      params: {
        ...this.scopeParams(),
        ...toQuery({
          category: x.category,
          issue: x.issue,
          status: x.status ?? 'OPEN',
          page: this.page(),
          pageSize: this.pageSize(),
        }),
      },
    };
  });

  protected readonly refresh = autoRefresh(() => [this.kpis, this.alerts]);
  protected readonly rows = computed(() => (this.alerts.hasValue() ? this.alerts.value().items : []));
  protected readonly total = computed(() => (this.alerts.hasValue() ? this.alerts.value().total : 0));
  protected readonly statusFilter = computed(() => this.f.filters().status ?? 'OPEN');

  protected readonly tiles = computed(() => {
    const k = this.kpis.hasValue() ? this.kpis.value() : null;
    const gap = k?.availability != null && k.availabilityTarget != null ? k.availability - k.availabilityTarget : null;
    return [
      {
        label: 'Availability',
        value: percent(k?.availability),
        sub: k?.availabilityTarget != null ? `Target ${percent(k.availabilityTarget, 0)}` : '',
        tone: gap == null ? null : gap >= 0 ? ('good' as const) : ('bad' as const),
        issue: null,
      },
      { label: 'Out of stock', value: integer(k?.outOfStock), sub: 'SKU-store pairs', tone: null, issue: 'OUT_OF_STOCK' as const },
      { label: 'At risk, 7 days', value: integer(k?.atRisk7d), sub: 'Based on sales rate', tone: null, issue: 'STOCK_OUT_RISK' as const },
      { label: 'Overstock value', value: compactCurrency(k?.overstockValue, 1), sub: "Over 12 weeks' cover", tone: null, issue: 'OVERSTOCK' as const },
    ];
  });

  protected readonly lowConfidence = computed(() => (this.kpis.hasValue() ? this.kpis.value().lowConfidenceCount : 0));

  protected readonly theme = RV_GRID_THEME;
  protected readonly defaultColDef = DEFAULT_COL_DEF;
  protected readonly gridOptions = { ...BASE_GRID_OPTIONS, tooltipShowDelay: 300 };
  protected readonly rowId = (p: { data: StockAlert }) => String(p.data.alertId);

  protected readonly columns: ColDef<StockAlert>[] = [
    {
      field: 'productName',
      headerName: 'Product',
      minWidth: 170,
      flex: 2,
      pinned: 'left',
      tooltipValueGetter: (p) => (p.data ? `${p.data.productId} · ${p.data.category}` : ''),
    },
    { field: 'locationName', headerName: 'Location', minWidth: 140, flex: 1.5 },
    {
      field: 'onHand',
      headerName: 'On hand',
      ...NUM,
      minWidth: 100,
      flex: 1,
      valueFormatter: (p) => `${integer(p.value as number)}${p.data?.lowConfidence ? ' *' : ''}`,
      tooltipValueGetter: (p) =>
        p.data?.lowConfidence ? 'Low confidence: stock movements disagree with the last count' : null,
    },
    { field: 'daysLeft', headerName: 'Days left', ...NUM, minWidth: 100, flex: 1, valueFormatter: fmt((v: number | null) => decimal(v, 1)) },
    {
      headerName: 'Incoming',
      minWidth: 110,
      flex: 1,
      valueGetter: (p) => p.data?.incomingDate ?? null,
      valueFormatter: (p) =>
        p.data?.incomingDate ? `${shortDate(p.data.incomingDate)}${p.data.incomingQty ? ` (${p.data.incomingQty})` : ''}` : 'None',
    },
    { field: 'issue', headerName: 'Issue', minWidth: 140, flex: 1.2, cellRenderer: ChipCellRenderer },
    { field: 'suggestedAction', headerName: 'Suggested action', minWidth: 220, flex: 2.5, wrapText: true, autoHeight: true },
    {
      field: 'status',
      headerName: 'Status',
      minWidth: 110,
      flex: 1,
      cellRenderer: ChipCellRenderer,
      tooltipValueGetter: (p) => p.data?.statusReason ?? null,
    },
    {
      headerName: 'Decision',
      colId: 'actions',
      // Pinned so the decision buttons stay visible on tablets without scrolling sideways.
      pinned: 'right',
      width: 220,
      sortable: false,
      cellRenderer: AlertActionsCell,
      cellRendererParams: { onDecision: (a: StockAlert, d: AlertDecision) => this.decide(a, d) } satisfies Partial<AlertActionsParams>,
    },
  ];

  protected filterIssue(issue: StockIssue | null): void {
    this.page.set(1);
    this.f.update({ issue });
  }

  protected setStatus(status: string): void {
    this.page.set(1);
    this.f.update({ status: status === 'OPEN' ? null : status });
  }

  protected onPage(e: PageEvent): void {
    this.page.set(e.pageIndex + 1);
    this.pageSize.set(e.pageSize);
  }

  protected errorText(r: { error(): unknown }): string {
    return errorMessage(r.error());
  }

  protected async decide(alert: StockAlert, decision: AlertDecision): Promise<void> {
    const ref = this.dialog.open<DecisionDialog, DecisionDialogData, DecisionDialogResult>(DecisionDialog, {
      data: { alert, decision },
      width: '480px',
      maxWidth: '95vw',
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (!result) return;
    try {
      await this.api.decideAlert(alert.alertId, result.decision, result.reason ?? undefined);
      this.snack.open('Decision recorded.', 'Close', { duration: 3000 });
      this.alerts.reload();
      this.kpis.reload();
    } catch (err) {
      this.snack.open(`Could not record decision: ${errorMessage(err)}`, 'Close', { duration: 6000 });
    }
  }
}
