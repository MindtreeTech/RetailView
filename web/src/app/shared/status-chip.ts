import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { humanise } from '../core/format/format';

export type Tone = 'good' | 'warn' | 'bad' | 'neutral' | 'info';

/** Status code -> tone. Colour is never the only cue: the chip always shows text. */
const TONES: Record<string, Tone> = {
  LEADING: 'good',
  ON_TRACK: 'neutral',
  ATTENTION: 'warn',
  OUT_OF_STOCK: 'bad',
  STOCK_OUT_RISK: 'bad',
  LOW: 'warn',
  OVERSTOCK: 'neutral',
  GROWING: 'good',
  STABLE: 'neutral',
  FALLING: 'bad',
  PREFERRED: 'good',
  GOOD: 'good',
  WATCH: 'warn',
  REVIEW: 'bad',
  PASS: 'good',
  WARN: 'warn',
  FAIL: 'bad',
  OPEN: 'info',
  ACCEPTED: 'good',
  DONE: 'good',
  DISMISSED: 'neutral',
  CLOSED: 'neutral',
  PENDING: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
  USED: 'neutral',
  RECEIVED: 'good',
  PARTIAL: 'warn',
  CANCELLED: 'neutral',
  LATE: 'bad',
  DELAYED: 'bad',
  ON_TIME: 'good',
};

export function toneFor(status: string | null | undefined): Tone {
  return (status && TONES[status.toUpperCase()]) || 'neutral';
}

@Component({
  selector: 'rv-status-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': "'rv-chip rv-chip--' + resolvedTone()" },
  template: `{{ text() }}`,
  styles: `
    :host {
      display: inline-block;
      padding: 2px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      line-height: 18px;
      white-space: nowrap;
    }
    /* Text/background pairs meet WCAG 2.2 AA (>= 4.5:1). */
    :host(.rv-chip--good) { background: #e3f3e7; color: #1b5e30; }
    :host(.rv-chip--warn) { background: #fdf0cf; color: #6b4300; }
    :host(.rv-chip--bad) { background: #fbe3e3; color: #9b1c25; }
    :host(.rv-chip--neutral) { background: #e9ecf0; color: #36404c; }
    :host(.rv-chip--info) { background: #e3edfb; color: #1d4b8f; }
  `,
})
export class StatusChip {
  /** Status code from the API, e.g. LEADING, STOCK_OUT_RISK. */
  readonly status = input<string | null>(null);
  /** Text override (e.g. "+7.1%"); defaults to the humanised status. */
  readonly label = input<string | null>(null);
  /** Tone override; defaults to the tone for `status`. */
  readonly tone = input<Tone | null>(null);

  protected readonly resolvedTone = computed(() => this.tone() ?? toneFor(this.status()));
  protected readonly text = computed(() => this.label() ?? humanise(this.status()));
}
