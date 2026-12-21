import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import type { ICellRendererAngularComp } from 'ag-grid-angular';
import { ICellRendererParams } from 'ag-grid-community';
import { AlertDecision, StockAlert } from '../../core/api/api.models';

export interface AlertActionsParams extends ICellRendererParams<StockAlert> {
  onDecision: (alert: StockAlert, decision: AlertDecision) => void;
}

/** Accept / Dismiss / Done buttons for an alert row. */
@Component({
  selector: 'rv-alert-actions-cell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule],
  template: `
    @if (alert(); as a) {
      <div class="rv-actions" role="group" [attr.aria-label]="'Actions for ' + a.productName + ' at ' + a.locationName">
        @if (a.status === 'OPEN') {
          <button mat-button type="button" (click)="decide('ACCEPT')">Accept</button>
          <button mat-button type="button" (click)="decide('DISMISS')">Dismiss</button>
        }
        @if (a.status === 'OPEN' || a.status === 'ACCEPTED') {
          <button mat-button type="button" (click)="decide('DONE')">Done</button>
        }
        @if (a.status !== 'OPEN' && a.status !== 'ACCEPTED') {
          <span class="rv-muted">No actions</span>
        }
      </div>
    }
  `,
  styles: `.rv-actions { display: flex; gap: 2px; } .rv-actions button { min-width: 0; padding: 0 8px; }`,
})
export class AlertActionsCell implements ICellRendererAngularComp {
  protected readonly alert = signal<StockAlert | null>(null);
  private params: AlertActionsParams | null = null;

  agInit(params: AlertActionsParams): void {
    this.params = params;
    this.alert.set(params.data ?? null);
  }

  refresh(params: AlertActionsParams): boolean {
    this.agInit(params);
    return true;
  }

  protected decide(decision: AlertDecision): void {
    const a = this.alert();
    if (a && this.params) this.params.onDecision(a, decision);
  }
}
