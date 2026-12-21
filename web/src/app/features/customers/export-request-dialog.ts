import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ExportDataset } from '../../core/api/api.models';

export interface ExportRequestDialogData {
  dataset: ExportDataset;
  label: string;
}

/** Asks for a business reason before requesting a customer export (needs approval; every export is logged). */
@Component({
  selector: 'rv-export-request-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, FormsModule],
  template: `
    <h2 mat-dialog-title>Request export: {{ data.label }}</h2>
    <mat-dialog-content>
      <p>Customer exports need approval from an administrator. Exports contain grouped results only and are logged.</p>
      <mat-form-field appearance="outline" class="rv-full">
        <mat-label>Business reason (required)</mat-label>
        <textarea matInput rows="3" maxlength="400" required [ngModel]="reason()" (ngModelChange)="reason.set($event)" cdkFocusInitial></textarea>
        <mat-hint align="end">{{ reason().length }}/400</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions class="rv-dialog-actions">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button type="button" [disabled]="!valid()" (click)="submit()">Send request</button>
    </mat-dialog-actions>
  `,
  styles: `.rv-full { width: 100%; }`,
})
export class ExportRequestDialog {
  protected readonly data = inject<ExportRequestDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<ExportRequestDialog, string>);
  protected readonly reason = signal('');
  protected readonly valid = computed(() => this.reason().trim().length >= 10);

  protected submit(): void {
    if (this.valid()) this.ref.close(this.reason().trim());
  }
}
