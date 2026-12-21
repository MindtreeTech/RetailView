import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { CustomerKpis, CustomerSegments, ExportRequest } from '../../core/api/api.models';
import { API, ApiService, errorMessage } from '../../core/api/api.service';
import { compactNumber, direction, percent, points } from '../../core/format/format';
import { FORMAT_PIPES } from '../../core/format/format.pipes';
import { Icon } from '../../shared/icon';
import { KpiTile } from '../../shared/kpi-tile';
import { PageHeader } from '../../shared/page-header';
import { StateView } from '../../shared/state-view';
import { StatusChip } from '../../shared/status-chip';
import { ExportRequestDialog, ExportRequestDialogData } from './export-request-dialog';

const GROUP_NOTICE = 'Reports use groups of at least 100 customers. Individual records need extra permission.';

/** Screen 4: Customer segments for marketing. Grouped, consent-aware results only. */
@Component({
  selector: 'rv-customer-segments-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeader, KpiTile, StateView, StatusChip, Icon, MatButtonModule, ...FORMAT_PIPES],
  templateUrl: './customer-segments.page.html',
})
export class CustomerSegmentsPage {
  private readonly api = inject(ApiService);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);

  protected readonly notice = GROUP_NOTICE;
  protected readonly kpis = httpResource<CustomerKpis>(() => `${API}/customers/kpis`);
  protected readonly segments = httpResource<CustomerSegments>(() => `${API}/customers/segments`);
  private readonly requests = httpResource<{ items: ExportRequest[] }>(() => `${API}/exports/requests`);

  protected readonly busy = signal(false);

  protected readonly tiles = computed(() => {
    const k = this.kpis.hasValue() ? this.kpis.value() : null;
    return [
      { label: 'Active customers', value: compactNumber(k?.activeCustomers), sub: 'Purchased in last 12 months', trend: null },
      {
        label: 'Repeat rate',
        value: percent(k?.repeatRate, 0),
        sub: k?.repeatRateChangePts != null ? points(k.repeatRateChangePts, 0) : '',
        trend: direction(k?.repeatRateChangePts),
      },
      { label: 'Marketing consent', value: percent(k?.marketingConsentRate, 0), sub: 'Consented customers only', trend: null },
    ];
  });

  protected readonly items = computed(() => (this.segments.hasValue() ? this.segments.value().items : []));
  protected readonly suppressed = computed(() => (this.segments.hasValue() ? this.segments.value().suppressedGroups : 0));
  protected readonly asOf = computed(() => (this.kpis.hasValue() ? this.kpis.value().asOfDate : null));

  /** Latest customer-segment export request by the current user (API returns the user's own requests). */
  protected readonly latestRequest = computed<ExportRequest | null>(() => {
    if (!this.requests.hasValue()) return null;
    const mine = this.requests
      .value()
      .items.filter((r) => r.dataset === 'customer-segments')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return mine[0] ?? null;
  });

  protected errorText(r: { error(): unknown }): string {
    return errorMessage(r.error());
  }

  protected async requestExport(): Promise<void> {
    const ref = this.dialog.open<ExportRequestDialog, ExportRequestDialogData, string>(ExportRequestDialog, {
      data: { dataset: 'customer-segments', label: 'Customer segments' },
      width: '480px',
      maxWidth: '95vw',
    });
    const reason = await firstValueFrom(ref.afterClosed());
    if (!reason) return;
    this.busy.set(true);
    try {
      await this.api.requestExport('customer-segments', reason);
      this.snack.open('Export request sent for approval.', 'Close', { duration: 4000 });
      this.requests.reload();
    } catch (err) {
      this.snack.open(`Request failed: ${errorMessage(err)}`, 'Close', { duration: 6000 });
    } finally {
      this.busy.set(false);
    }
  }

  protected async download(request: ExportRequest): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.downloadExport('customer-segments', { requestId: String(request.requestId) });
      this.snack.open('Export downloaded. Exports are logged.', 'Close', { duration: 4000 });
      this.requests.reload();
    } catch (err) {
      this.snack.open(`Export failed: ${errorMessage(err)}`, 'Close', { duration: 6000 });
    } finally {
      this.busy.set(false);
    }
  }
}
