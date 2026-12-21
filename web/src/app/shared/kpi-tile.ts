import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Icon } from './icon';

/** KPI card: label, headline value and a comparison/target line. Arrows add a non-colour cue. */
@Component({
  selector: 'rv-kpi-tile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: {
    class: 'rv-card rv-kpi',
    '[attr.role]': "clickable() ? 'button' : 'group'",
    '[attr.tabindex]': 'clickable() ? 0 : null',
    '[attr.aria-label]': 'clickable() ? label() + ": " + value() + ". " + actionLabel() : label()',
    '[class.rv-kpi--clickable]': 'clickable()',
    '(click)': 'fire()',
    '(keydown.enter)': 'fire()',
    '(keydown.space)': 'fire(); $event.preventDefault()',
  },
  template: `
    <div class="rv-kpi__label">{{ label() }}</div>
    @if (loading()) {
      <div class="rv-kpi__value rv-skeleton" aria-busy="true">&nbsp;</div>
      <div class="rv-kpi__sub">&nbsp;</div>
    } @else {
      <div class="rv-kpi__value">{{ value() }}</div>
      <div class="rv-kpi__sub" [class]="'rv-kpi__sub rv-kpi__sub--' + (tone() ?? 'neutral')">
        @if (trend(); as t) {
          <rv-icon [name]="t" [size]="14" />
        }
        <span>{{ sub() }}</span>
      </div>
    }
  `,
  styles: `
    :host { display: block; padding: 14px 16px; min-width: 0; }
    :host(.rv-kpi--clickable) { cursor: pointer; }
    :host(.rv-kpi--clickable:hover) { border-color: var(--rv-brand); }
    .rv-kpi__label { font-size: 13px; color: var(--rv-text-muted); }
    .rv-kpi__value { font-size: 26px; font-weight: 700; margin: 4px 0 2px; color: var(--rv-text); line-height: 1.2; }
    .rv-kpi__sub { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--rv-text-muted); }
    .rv-kpi__sub--good { color: var(--rv-good); }
    .rv-kpi__sub--bad { color: var(--rv-bad); }
  `,
})
export class KpiTile {
  readonly label = input.required<string>();
  readonly value = input<string>('—');
  readonly sub = input<string>('');
  readonly trend = input<'up' | 'down' | 'flat' | null>(null);
  readonly tone = input<'good' | 'bad' | 'neutral' | null>(null);
  readonly loading = input(false);
  /** Makes the tile a button (e.g. to filter a list); emits `activate`. */
  readonly clickable = input(false);
  readonly actionLabel = input('Show matching items');
  readonly activate = output<void>();

  protected fire(): void {
    if (this.clickable()) this.activate.emit();
  }
}
