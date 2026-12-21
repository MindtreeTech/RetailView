import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { ItemList, StoreRef } from '../core/api/api.models';
import { API } from '../core/api/api.service';
import { CATEGORIES, CHANNELS, FORMATS, FilterState, Filters, PERIODS, REGIONS } from '../core/filters/filter-state';
import { humanise } from '../core/format/format';

export type FilterKey = 'period' | 'region' | 'store' | 'channel' | 'category' | 'format';

/** Filter controls bound to URL query parameters. Store and region options come from the user's scope. */
@Component({
  selector: 'rv-filter-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatFormFieldModule, MatSelectModule, MatButtonModule],
  template: `
    <div class="rv-filters" role="group" aria-label="Filters">
      @if (has('period')) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rv-filter">
          <mat-label>Period</mat-label>
          <mat-select [value]="f().days" (selectionChange)="set('days', $event.value)">
            @for (p of periods; track p.days) {
              <mat-option [value]="p.days">{{ p.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @if (has('region') && regions().length > 1) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rv-filter">
          <mat-label>Region</mat-label>
          <mat-select [value]="f().region ?? ''" (selectionChange)="set('region', $event.value, true)">
            <mat-option value="">All regions</mat-option>
            @for (r of regions(); track r) {
              <mat-option [value]="r">{{ r }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @if (has('store') && storeOptions().length > 1) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rv-filter rv-filter--wide">
          <mat-label>Store</mat-label>
          <mat-select [value]="f().storeId ?? ''" (selectionChange)="set('storeId', $event.value)">
            <mat-option value="">All stores</mat-option>
            @for (s of storeOptions(); track s.storeId) {
              <mat-option [value]="'' + s.storeId">{{ s.storeName }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @if (has('channel')) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rv-filter">
          <mat-label>Channel</mat-label>
          <mat-select [value]="f().channel ?? ''" (selectionChange)="set('channel', $event.value)">
            <mat-option value="">All channels</mat-option>
            @for (c of channels; track c.value) {
              <mat-option [value]="c.value">{{ c.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @if (has('format')) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rv-filter">
          <mat-label>Format</mat-label>
          <mat-select [value]="f().format ?? ''" (selectionChange)="set('format', $event.value)">
            <mat-option value="">All formats</mat-option>
            @for (fm of formats; track fm) {
              <mat-option [value]="fm">{{ label(fm) }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @if (has('category')) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="rv-filter">
          <mat-label>Category</mat-label>
          <mat-select [value]="f().category ?? ''" (selectionChange)="set('category', $event.value)">
            <mat-option value="">All categories</mat-option>
            @for (c of categories; track c) {
              <mat-option [value]="c">{{ c }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      <ng-content />
    </div>
  `,
  styles: `
    .rv-filters { display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: center; margin-bottom: 16px; }
    .rv-filter { width: 150px; }
    .rv-filter--wide { width: 200px; }
    @media (max-width: 600px) { .rv-filter, .rv-filter--wide { width: calc(50% - 5px); } }
  `,
})
export class FilterBar {
  readonly state = input.required<FilterState>();
  readonly show = input<FilterKey[]>(['period', 'region', 'store']);

  protected readonly periods = PERIODS;
  protected readonly channels = CHANNELS;
  protected readonly categories = CATEGORIES;
  protected readonly formats = FORMATS;

  private readonly stores = httpResource<ItemList<StoreRef>>(() =>
    this.has('store') || this.has('region') ? `${API}/stores` : undefined,
  );

  protected readonly f = computed(() => this.state().filters());

  /** Regions the user can see (from their stores), in the standard order. */
  protected readonly regions = computed(() => {
    const seen = new Set((this.stores.value()?.items ?? []).map((s) => s.region));
    return REGIONS.filter((r) => seen.has(r));
  });

  protected readonly storeOptions = computed(() => {
    const region = this.f().region;
    return (this.stores.value()?.items ?? [])
      .filter((s) => !region || s.region === region)
      .slice()
      .sort((a, b) => a.storeName.localeCompare(b.storeName));
  });

  protected has(key: FilterKey): boolean {
    return this.show().includes(key);
  }

  protected label(code: string): string {
    return humanise(code);
  }

  protected set(key: keyof Filters, value: string | number, resetStore = false): void {
    const patch: Partial<Filters> = { [key]: value === '' ? null : value } as Partial<Filters>;
    if (resetStore) patch.storeId = null;
    this.state().update(patch);
  }
}
