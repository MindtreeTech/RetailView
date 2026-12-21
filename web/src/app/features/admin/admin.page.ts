import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { AuthService } from '../../core/auth/auth.service';
import { AdminUser, DqResult, ExportRequest, Freshness, ItemList, Scope } from '../../core/api/api.models';
import { API, ApiService, errorMessage } from '../../core/api/api.service';
import { humanise } from '../../core/format/format';
import { FORMAT_PIPES } from '../../core/format/format.pipes';
import { autoRefresh } from '../../core/refresh/auto-refresh';
import { PageHeader } from '../../shared/page-header';
import { StateView } from '../../shared/state-view';
import { StatusChip } from '../../shared/status-chip';

/** Admin: user scopes (from Entra group sync), data quality, data freshness and export approvals. */
@Component({
  selector: 'rv-admin-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeader, StateView, StatusChip, MatTabsModule, MatButtonModule, ...FORMAT_PIPES],
  templateUrl: './admin.page.html',
  styles: `
    .rv-tab-body { padding: 12px 16px 16px; }
    .rv-row-actions { display: flex; gap: 6px; }
    .rv-dq-summary { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  `,
})
export class AdminPage {
  private readonly api = inject(ApiService);
  private readonly snack = inject(MatSnackBar);
  private readonly auth = inject(AuthService);

  protected readonly users = httpResource<ItemList<AdminUser>>(() => `${API}/admin/users`);
  protected readonly dq = httpResource<ItemList<DqResult>>(() => `${API}/admin/dq`);
  protected readonly freshness = httpResource<Freshness>(() => `${API}/freshness`);
  protected readonly requests = httpResource<ItemList<ExportRequest>>(() => `${API}/exports/requests`);

  protected readonly refresh = autoRefresh(() => [this.dq, this.freshness, this.requests]);
  protected readonly deciding = signal<number | null>(null);

  protected readonly userRows = computed(() =>
    this.users.hasValue()
      ? this.users.value().items.slice().sort((a, b) => a.role.localeCompare(b.role) || a.displayName.localeCompare(b.displayName))
      : [],
  );

  /** Failures first, then warnings. */
  protected readonly dqRows = computed(() => {
    const rank: Record<string, number> = { FAIL: 0, WARN: 1, PASS: 2 };
    return this.dq.hasValue()
      ? this.dq.value().items.slice().sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || a.checkName.localeCompare(b.checkName))
      : [];
  });

  protected readonly dqCounts = computed(() => {
    const c = { PASS: 0, WARN: 0, FAIL: 0 };
    for (const r of this.dqRows()) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  });

  protected readonly requestRows = computed(() =>
    this.requests.hasValue()
      ? this.requests.value().items.slice().sort((a, b) => (a.status === 'PENDING' ? -1 : 0) - (b.status === 'PENDING' ? -1 : 0) || b.createdAt.localeCompare(a.createdAt))
      : [],
  );
  protected readonly pendingCount = computed(() => this.requestRows().filter((r) => r.status === 'PENDING').length);

  /** Admins cannot approve their own export requests (separation of duties, enforced by the API too). */
  protected isOwn(r: ExportRequest): boolean {
    return r.userId === this.auth.me()?.userId;
  }

  protected scopeText(scopes: Scope[]): string {
    return scopes.map((s) => (s.type === 'ALL' ? 'All locations' : `${humanise(s.type)} ${s.value}`)).join(', ');
  }

  protected errorText(r: { error(): unknown }): string {
    return errorMessage(r.error());
  }

  protected async decide(r: ExportRequest, approve: boolean): Promise<void> {
    this.deciding.set(r.requestId);
    try {
      await this.api.decideExportRequest(r.requestId, approve);
      this.snack.open(approve ? 'Export approved.' : 'Export rejected.', 'Close', { duration: 3000 });
      this.requests.reload();
    } catch (err) {
      this.snack.open(`Could not update request: ${errorMessage(err)}`, 'Close', { duration: 6000 });
    } finally {
      this.deciding.set(null);
    }
  }
}
