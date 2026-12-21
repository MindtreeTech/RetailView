import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { AlertDecision, StockAlert } from '../../core/api/api.models';
import { humanise } from '../../core/format/format';

export interface DecisionDialogData {
  alert: StockAlert;
  decision: AlertDecision;
}

export interface DecisionDialogResult {
  decision: AlertDecision;
  reason: string | null;
}

const TITLES: Record<AlertDecision, string> = {
  ACCEPT: 'Accept suggested action',
  DISMISS: 'Dismiss alert',
  DONE: 'Mark alert as done',
};

/**
 * Confirms a decision on a suggested stock action. People decide: RetailView records the decision,
 * it never places orders. Dismissing needs a reason (kept when the alert closes).
 */
@Component({
  selector: 'rv-decision-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, FormsModule],
  template: `
    <h2 mat-dialog-title>{{ title }}</h2>
    <mat-dialog-content>
      <p class="rv-dialog-summary">
        <strong>{{ data.alert.productName }}</strong> at {{ data.alert.locationName }}<br />
        {{ issue }} · {{ data.alert.onHand }} on hand
      </p>
      <p>Suggested action: <strong>{{ data.alert.suggestedAction }}</strong></p>
      @if (data.decision === 'ACCEPT') {
        <p class="rv-muted">Accepting records your decision. Carry out the action in the usual system; RetailView does not create orders or transfers.</p>
      }
      <mat-form-field appearance="outline" class="rv-dialog-reason">
        <mat-label>{{ reasonRequired() ? 'Reason (required)' : 'Note (optional)' }}</mat-label>
        <textarea
          matInput
          rows="3"
          maxlength="400"
          [ngModel]="reason()"
          (ngModelChange)="reason.set($event)"
          [required]="reasonRequired()"
          cdkFocusInitial
        ></textarea>
        <mat-hint align="end">{{ reason().length }}/400</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions class="rv-dialog-actions">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button type="button" [disabled]="!valid()" (click)="confirm()">{{ confirmLabel }}</button>
    </mat-dialog-actions>
  `,
  styles: `.rv-dialog-reason { width: 100%; } .rv-dialog-summary { line-height: 1.5; }`,
})
export class DecisionDialog {
  protected readonly data = inject<DecisionDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DecisionDialog, DecisionDialogResult>);

  protected readonly title = TITLES[this.data.decision];
  protected readonly confirmLabel = { ACCEPT: 'Accept', DISMISS: 'Dismiss', DONE: 'Mark done' }[this.data.decision];
  protected readonly issue = humanise(this.data.alert.issue);
  protected readonly reason = signal('');
  protected readonly reasonRequired = computed(() => this.data.decision === 'DISMISS');
  protected readonly valid = computed(() => !this.reasonRequired() || this.reason().trim().length >= 3);

  protected confirm(): void {
    if (!this.valid()) return;
    const reason = this.reason().trim();
    this.ref.close({ decision: this.data.decision, reason: reason || null });
  }
}
