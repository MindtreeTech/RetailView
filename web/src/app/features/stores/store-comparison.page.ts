import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { AgGridAngular } from 'ag-grid-angular';
import { ColDef } from 'ag-grid-community';
import { ItemList, StoreComparisonRow } from '../../core/api/api.models';
import { API, ApiService, errorMessage } from '../../core/api/api.service';
import { injectFilters, toQuery } from '../../core/filters/filter-state';
import { compactCurrency, currency, direction, humanise, percent, signedPercent } from '../../core/format/format';
import { autoRefresh } from '../../core/refresh/auto-refresh';
import { BASE_GRID_OPTIONS, ChipCellRenderer, DEFAULT_COL_DEF, fmt, NUM, RV_GRID_THEME } from '../../shared/grid/grid';
import { FilterBar } from '../../shared/filter-bar';
import { Icon } from '../../shared/icon';
import { PageHeader } from '../../shared/page-header';
import { StateView } from '../../shared/state-view';

/** Screen 2: Store comparison for regional managers (sales, conversion, basket, availability). */
@Component({
  selector: 'rv-store-comparison-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeader, FilterBar, StateView, AgGridAngular, MatButtonModule, Icon],
  template: `
    <rv-page-header heading="Store comparison" [lastUpdated]="refresh.lastRefreshed()" (refresh)="refresh.refreshNow()" />

    <rv-filter-bar [state]="f" [show]="['period', 'region', 'format']">
      <button mat-stroked-button type="button" (click)="export()" [disabled]="exporting() || !rows().length">
        <rv-icon name="download" [size]="18" /> {{ exporting() ? 'Exporting…' : 'Export' }}
      </button>
    </rv-filter-bar>

    <section class="rv-card" aria-labelledby="stores-title">
      <h2 class="rv-visually-hidden" id="stores-title">Stores</h2>
      @if (data.error()) {
        <rv-state kind="error" [message]="errorText()" (retry)="data.reload()" />
      } @else if (data.isLoading() && !data.hasValue()) {
        <rv-state kind="loading" />
      } @else if (!rows().length) {
        <rv-state kind="empty" message="No stores match these filters." />
      } @else {
        <ag-grid-angular
          class="rv-grid"
          [theme]="theme"
          [rowData]="rows()"
          [columnDefs]="columns"
          [defaultColDef]="defaultColDef"
          [gridOptions]="gridOptions"
          [getRowId]="rowId"
        />
        <p class="rv-card__footer">
          Status: Leading = sales up 5% or more on last year with availability of 95% or more. Attention = sales below
          last year or availability under 90%.
        </p>
      }
    </section>
  `,
})
export class StoreComparisonPage {
  private readonly api = inject(ApiService);
  private readonly snack = inject(MatSnackBar);
  protected readonly f = injectFilters();

  private readonly params = computed(() => {
    const x = this.f.filters();
    return toQuery({ days: x.days, region: x.region, format: x.format });
  });

  protected readonly data = httpResource<ItemList<StoreComparisonRow>>(() => ({
    url: `${API}/stores/comparison`,
    params: this.params(),
  }));
  protected readonly rows = computed(() => (this.data.hasValue() ? this.data.value().items : []));
  protected readonly refresh = autoRefresh(() => [this.data]);
  protected readonly exporting = signal(false);

  protected readonly theme = RV_GRID_THEME;
  protected readonly defaultColDef = DEFAULT_COL_DEF;
  protected readonly gridOptions = BASE_GRID_OPTIONS;
  protected readonly rowId = (p: { data: StoreComparisonRow }) => String(p.data.storeId);

  protected readonly columns: ColDef<StoreComparisonRow>[] = [
    { field: 'storeName', headerName: 'Store', minWidth: 160, flex: 2, pinned: 'left' },
    { field: 'region', headerName: 'Region', minWidth: 90, flex: 1 },
    { field: 'format', headerName: 'Format', minWidth: 110, flex: 1, valueFormatter: fmt(humanise) },
    { field: 'netSales', headerName: 'Sales', ...NUM, flex: 1, sort: 'desc', valueFormatter: fmt(compactCurrency) },
    {
      field: 'vsLyPct',
      headerName: 'vs. last year',
      ...NUM,
      flex: 1,
      valueFormatter: fmt((v: number | null) => signedPercent(v)),
      cellClassRules: { 'rv-neg': (p) => direction(p.value) === 'down' },
    },
    { field: 'conversion', headerName: 'Conversion', ...NUM, flex: 1, valueFormatter: fmt((v: number | null) => percent(v, 1)) },
    { field: 'avgBasket', headerName: 'Basket', ...NUM, flex: 1, valueFormatter: fmt((v: number | null) => currency(v, 0)) },
    {
      field: 'availability',
      headerName: 'Stock availability',
      ...NUM,
      minWidth: 140,
      flex: 1,
      valueFormatter: fmt((v: number | null) => percent(v, 0)),
    },
    // Status stays visible on tablets.
    { field: 'status', headerName: 'Status', width: 130, pinned: 'right', cellRenderer: ChipCellRenderer, comparator: statusOrder },
  ];

  protected errorText(): string {
    return errorMessage(this.data.error());
  }

  protected async export(): Promise<void> {
    this.exporting.set(true);
    try {
      // Export uses `storeFormat` because `format` selects the file format (csv).
      const { format, ...rest } = this.params();
      await this.api.downloadExport('store-comparison', { ...rest, ...(format ? { storeFormat: format } : {}) });
      this.snack.open('Export downloaded. Exports are logged.', 'Close', { duration: 4000 });
    } catch (err) {
      this.snack.open(`Export failed: ${errorMessage(err)}`, 'Close', { duration: 6000 });
    } finally {
      this.exporting.set(false);
    }
  }
}

const STATUS_RANK: Record<string, number> = { LEADING: 0, ON_TRACK: 1, ATTENTION: 2 };
function statusOrder(a: string, b: string): number {
  return (STATUS_RANK[a] ?? 9) - (STATUS_RANK[b] ?? 9);
}
