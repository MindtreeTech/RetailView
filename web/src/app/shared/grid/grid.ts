import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import type { ICellRendererAngularComp } from 'ag-grid-angular';
import {
  CellStyleModule,
  ClientSideRowModelModule,
  ColDef,
  GridOptions,
  ICellRendererParams,
  ModuleRegistry,
  NumberFilterModule,
  PaginationModule,
  QuickFilterModule,
  RowAutoHeightModule,
  RowStyleModule,
  TextFilterModule,
  TooltipModule,
  ValueFormatterParams,
  themeQuartz,
} from 'ag-grid-community';
import { StatusChip, Tone } from '../status-chip';

// Register only the AG Grid Community features RetailView uses (keeps the lazy chunks small).
ModuleRegistry.registerModules([
  ClientSideRowModelModule,
  TextFilterModule,
  NumberFilterModule,
  QuickFilterModule,
  PaginationModule,
  CellStyleModule,
  RowStyleModule,
  RowAutoHeightModule,
  TooltipModule,
]);

/** Quartz theme tuned to the RetailView mock-ups. */
export const RV_GRID_THEME = themeQuartz.withParams({
  accentColor: '#7a2e12',
  foregroundColor: '#1f2933',
  headerTextColor: '#4a5562',
  headerBackgroundColor: '#ffffff',
  headerFontWeight: 600,
  borderColor: '#e4e7eb',
  rowBorder: { color: '#eef0f3' },
  wrapperBorder: false,
  wrapperBorderRadius: 0,
  fontFamily: 'inherit',
  fontSize: 13,
  headerFontSize: 13,
  rowHeight: 40,
  headerHeight: 40,
  spacing: 6,
  oddRowBackgroundColor: '#ffffff',
});

export const DEFAULT_COL_DEF: ColDef = {
  sortable: true,
  resizable: true,
  filter: false,
  suppressMovable: true,
  minWidth: 90,
};

export const BASE_GRID_OPTIONS: GridOptions = {
  animateRows: false,
  suppressCellFocus: false,
  enableCellTextSelection: true,
  ensureDomOrder: true,
  domLayout: 'autoHeight',
  overlayNoRowsTemplate: '<span class="rv-muted">No results for these filters.</span>',
};

/** Value formatter adapter for the pure formatting functions. */
export function fmt<T>(fn: (v: T) => string) {
  return (p: ValueFormatterParams) => fn(p.value as T);
}

/** Numeric column alignment. */
export const NUM = { type: 'rightAligned', cellClass: 'rv-num' } as const;

export interface ChipRendererParams extends ICellRendererParams {
  /** Optional: compute the label (e.g. "+7.1%") from the row. */
  labelFn?: (params: ICellRendererParams) => string;
  /** Optional: compute the tone from the row. */
  toneFn?: (params: ICellRendererParams) => Tone;
}

/** AG Grid cell renderer that shows a status chip with text. */
@Component({
  selector: 'rv-chip-cell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusChip],
  template: `@if (status() || label()) {<rv-status-chip [status]="status()" [label]="label()" [tone]="tone()" />}`,
})
export class ChipCellRenderer implements ICellRendererAngularComp {
  protected readonly status = signal<string | null>(null);
  protected readonly label = signal<string | null>(null);
  protected readonly tone = signal<Tone | null>(null);

  agInit(params: ChipRendererParams): void {
    this.apply(params);
  }

  refresh(params: ChipRendererParams): boolean {
    this.apply(params);
    return true;
  }

  private apply(params: ChipRendererParams): void {
    this.status.set(params.value == null ? null : String(params.value));
    this.label.set(params.labelFn ? params.labelFn(params) : null);
    this.tone.set(params.toneFn ? params.toneFn(params) : null);
  }
}
