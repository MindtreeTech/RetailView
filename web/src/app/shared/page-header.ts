import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { timeOfDay } from '../core/format/format';
import { Icon } from './icon';

/** Page title, optional subtitle and "Updated hh:mm" with a manual refresh button. */
@Component({
  selector: 'rv-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatTooltipModule, Icon],
  template: `
    <div class="rv-page-header__titles">
      <h1>{{ heading() }}</h1>
      @if (subtitle()) {
        <span class="rv-page-header__sub">{{ subtitle() }}</span>
      }
    </div>
    <div class="rv-page-header__actions">
      <ng-content />
      @if (lastUpdated()) {
        <span class="rv-page-header__updated" aria-live="polite">Updated {{ updatedText() }}</span>
        <button mat-icon-button type="button" (click)="refresh.emit()" matTooltip="Refresh now" aria-label="Refresh now">
          <rv-icon name="refresh" />
        </button>
      }
    </div>
  `,
  styles: `
    :host { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    .rv-page-header__titles { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 22px; font-weight: 700; color: var(--rv-text); }
    .rv-page-header__sub { font-size: 12px; color: var(--rv-text-muted); }
    .rv-page-header__actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .rv-page-header__updated { font-size: 12px; color: var(--rv-text-muted); }
  `,
})
export class PageHeader {
  readonly heading = input.required<string>();
  readonly subtitle = input<string | null>(null);
  readonly lastUpdated = input<Date | string | null>(null);
  readonly refresh = output<void>();

  protected updatedText(): string {
    const v = this.lastUpdated();
    return timeOfDay(v instanceof Date ? v.toISOString() : v);
  }
}
