import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Icon } from './icon';

/** Loading, error and empty states used inside cards. */
@Component({
  selector: 'rv-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatProgressSpinnerModule, Icon],
  template: `
    @switch (kind()) {
      @case ('loading') {
        <div class="rv-state" role="status" aria-live="polite">
          <mat-spinner diameter="28" />
          <span>{{ message() || 'Loading…' }}</span>
        </div>
      }
      @case ('error') {
        <div class="rv-state rv-state--error" role="alert">
          <rv-icon name="warning" />
          <span>{{ message() || 'Could not load this information.' }}</span>
          <button mat-stroked-button type="button" (click)="retry.emit()">Try again</button>
        </div>
      }
      @default {
        <div class="rv-state" role="status">
          <rv-icon name="info" />
          <span>{{ message() || 'No results for these filters.' }}</span>
        </div>
      }
    }
  `,
  styles: `
    .rv-state { display: flex; align-items: center; justify-content: center; gap: 12px; padding: 32px 16px; color: var(--rv-text-muted); flex-wrap: wrap; text-align: center; }
    .rv-state--error { color: var(--rv-bad); }
  `,
})
export class StateView {
  readonly kind = input<'loading' | 'error' | 'empty'>('loading');
  readonly message = input<string | null>(null);
  readonly retry = output<void>();
}
