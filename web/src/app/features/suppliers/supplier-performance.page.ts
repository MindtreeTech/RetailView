import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import { ColDef, RowClickedEvent } from 'ag-grid-community';
import { ItemList, SupplierKpis, SupplierRow } from '../../core/api/api.models';
import { API, ApiService, errorMessage } from '../../core/api/api.service';
import { injectFilters, toQuery } from '../../core/filters/filter-state';
import { integer, percent } from '../../core/format/format';
import { FilterBar } from '../../shared/filter-bar';
import { BASE_GRID_OPTIONS, ChipCellRenderer, DEFAULT_COL_DEF, fmt, NUM, RV_GRID_THEME } from '../../shared/grid/grid';
import { Icon } from '../../shared/icon';
import { KpiTile } from '../../shared/kpi-tile';
import { PageHeader } from '../../shared/page-header';
import { StateView } from '../../shared/state-view';

/** Screen 5: Supplier performance for merchandisers (fill rate, delivery, lead time, quality). */
@Component({
  selector: 'rv-supplier-performance-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeader, FilterBar, KpiTile, StateView, AgGridAngular, MatButtonModule, Icon],
  template: `
    <rv-page-header heading="Supplier performance" subtitle="Rolling 90 days" />

    <rv-filter-bar [state]="f" [show]="['category']">
      <button mat-stroked-button type="button" (click)="export()" [disabled]="exporting() || !rows().length">
        <rv-icon name="download" [size]="18" /> {{ exporting() ? 'Exporting…' : 'Export' }}
      </button>
    </rv-filter-bar>

    @if (kpis.error()) {
      <div class="rv-card"><rv-state kind="error" [message]="errorText(kpis)" (retry)="kpis.reload()" /></div>
    } @else {
      <section class="rv-kpis" aria-label="Supplier summary">
        @for (t of tiles(); track t.label) {
          <rv-kpi-tile [label]="t.label" [value]="t.value" [sub]="t.sub" [tone]="t.tone" [loading]="kpis.isLoading() && !kpis.hasValue()" />
        }
      </section>
    }

    <section class="rv-card" aria-labelledby="sup-title">
      <div class="rv-card__header"><h2 class="rv-card__title" id="sup-title">Suppliers</h2></div>
      @if (suppliers.error()) {
        <rv-state kind="error" [message]="errorText(suppliers)" (retry)="suppliers.reload()" />
      } @else if (suppliers.isLoading() && !suppliers.hasValue()) {
        <rv-state kind="loading" />
      } @else if (!rows().length) {
        <rv-state kind="empty" message="No suppliers for this category." />
      } @else {
        <ag-grid-angular
          class="rv-grid rv-grid--clickable"
          [theme]="theme"
          [rowData]="rows()"
          [columnDefs]="columns"
          [defaultColDef]="defaultColDef"
          [gridOptions]="gridOptions"
          [getRowId]="rowId"
          (rowClicked)="open($event)"
        />
        <p class="rv-card__footer">Select a supplier name to see purchase orders and delivery trend.</p>
      }
    </section>
  `,
  styles: `:host ::ng-deep .rv-grid--clickable .ag-row { cursor: pointer; }`,
})
export class SupplierPerformancePage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);
  protected readonly f = injectFilters();

  private readonly params = computed(() => toQuery({ category: this.f.filters().category }));
  protected readonly kpis = httpResource<SupplierKpis>(() => ({ url: `${API}/suppliers/kpis`, params: this.params() }));
  protected readonly suppliers = httpResource<ItemList<SupplierRow>>(() => ({ url: `${API}/suppliers`, params: this.params() }));
  protected readonly rows = computed(() => (this.suppliers.hasValue() ? this.suppliers.value().items : []));
  protected readonly exporting = signal(false);

  protected readonly tiles = computed(() => {
    const k = this.kpis.hasValue() ? this.kpis.value() : null;
    return [
      {
        label: 'Fill rate',
        value: percent(k?.fillRate),
        sub: k?.fillRateTarget != null ? `Target ${percent(k.fillRateTarget, 0)}` : '',
        tone: vsTarget(k?.fillRate, k?.fillRateTarget),
      },
      {
        label: 'On-time delivery',
        value: percent(k?.onTimeRate),
        sub: k?.onTimeTarget != null ? `Target ${percent(k.onTimeTarget, 0)}` : '',
        tone: vsTarget(k?.onTimeRate, k?.onTimeTarget),
      },
      { label: 'Open POs', value: integer(k?.openPos), sub: k ? `${integer(k.latePos)} late` : '', tone: k && k.latePos > 0 ? ('bad' as const) : null },
      { label: 'Active suppliers', value: integer(k?.activeSuppliers), sub: k ? `${integer(k.suppliersOnReview)} on review` : '', tone: null },
    ];
  });

  protected readonly theme = RV_GRID_THEME;
  protected readonly defaultColDef = DEFAULT_COL_DEF;
  protected readonly gridOptions = BASE_GRID_OPTIONS;
  protected readonly rowId = (p: { data: SupplierRow }) => p.data.supplierId;

  protected readonly columns: ColDef<SupplierRow>[] = [
    {
      field: 'supplierName',
      headerName: 'Supplier',
      minWidth: 180,
      flex: 2,
      pinned: 'left',
      cellRenderer: (p: { value: string; data?: SupplierRow }) =>
        p.data ? `<a class="rv-cell-link" href="/suppliers/${encodeURIComponent(p.data.supplierId)}">${escapeHtml(p.value)}</a>` : '',
    },
    { field: 'category', headerName: 'Category', minWidth: 110, flex: 1 },
    { field: 'fillRate', headerName: 'Fill rate', ...NUM, flex: 1, valueFormatter: fmt((v: number | null) => percent(v)) },
    { field: 'onTimeRate', headerName: 'On time', ...NUM, flex: 1, valueFormatter: fmt((v: number | null) => percent(v)) },
    {
      field: 'avgLeadTimeDays',
      headerName: 'Lead time',
      ...NUM,
      flex: 1,
      valueFormatter: (p) => (p.value == null ? '—' : `${Math.round(p.value as number)} days`),
    },
    { field: 'qualityReturnRate', headerName: 'Quality returns', ...NUM, minWidth: 130, flex: 1, valueFormatter: fmt((v: number | null) => percent(v)) },
    { field: 'latePos', headerName: 'Late POs', ...NUM, flex: 1, valueFormatter: fmt(integer) },
    { field: 'status', headerName: 'Status', minWidth: 120, flex: 1, cellRenderer: ChipCellRenderer, comparator: statusOrder },
  ];

  protected errorText(r: { error(): unknown }): string {
    return errorMessage(r.error());
  }

  protected open(e: RowClickedEvent<SupplierRow>): void {
    const ev = e.event as MouseEvent | null;
    // Let modified clicks on the link open a new tab as usual.
    if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) return;
    ev?.preventDefault();
    if (e.data) void this.router.navigate(['/suppliers', e.data.supplierId]);
  }

  protected async export(): Promise<void> {
    this.exporting.set(true);
    try {
      await this.api.downloadExport('suppliers', this.params());
      this.snack.open('Export downloaded. Exports are logged.', 'Close', { duration: 4000 });
    } catch (err) {
      this.snack.open(`Export failed: ${errorMessage(err)}`, 'Close', { duration: 6000 });
    } finally {
      this.exporting.set(false);
    }
  }
}

function vsTarget(v: number | null | undefined, target: number | null | undefined): 'good' | 'bad' | null {
  if (v == null || target == null) return null;
  return v >= target ? 'good' : 'bad';
}

const STATUS_RANK: Record<string, number> = { PREFERRED: 0, GOOD: 1, WATCH: 2, REVIEW: 3 };
function statusOrder(a: string, b: string): number {
  return (STATUS_RANK[a] ?? 9) - (STATUS_RANK[b] ?? 9);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
