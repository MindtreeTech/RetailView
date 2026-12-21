import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { canAccessModule } from '../auth/access';
import type { AppModule, UserContext } from '../auth/auth.types';
import { CsvColumn, toCsv } from '../common/csv';
import { isoTimestampOrNull, todayUtc } from '../common/period';
import { CustomersService } from '../customers/customers.service';
import type { SegmentRow } from '../customers/segments';
import { StockAlertDto, StockService } from '../stock/stock.service';
import { StoreComparisonItem, StoresService } from '../stores/stores.service';
import { SupplierItem, SuppliersService } from '../suppliers/suppliers.service';

export const EXPORT_DATASETS = ['store-comparison', 'stock-alerts', 'suppliers', 'customer-segments'] as const;
export type ExportDataset = (typeof EXPORT_DATASETS)[number];

/** Datasets that may only be exported with an APPROVED request (customer data, design §10). */
export const APPROVAL_REQUIRED: readonly ExportDataset[] = ['customer-segments'];

export const DATASET_MODULE: Record<ExportDataset, AppModule> = {
  'store-comparison': 'stores',
  'stock-alerts': 'stock',
  suppliers: 'suppliers',
  'customer-segments': 'customers',
};

/** Hard cap on rows in one export. */
export const MAX_EXPORT_ROWS = 50000;

export interface ExportFilters {
  days?: number;
  region?: string;
  storeId?: number;
  storeFormat?: string;
  category?: string;
  issue?: string;
  status?: string;
  requestId?: number;
}

export interface ExportRequestDto {
  requestId: number;
  userId: string;
  dataset: string;
  reason: string;
  status: string;
  decidedBy: string | null;
  createdAt: string | null;
  decidedAt: string | null;
}

type RequestRow = {
  request_id: number | string; user_id: string; dataset: string; reason: string; status: string;
  decided_by: string | null; created_at: Date | null; decided_at: Date | null;
};

function toRequestDto(r: RequestRow): ExportRequestDto {
  return {
    requestId: Number(r.request_id),
    userId: r.user_id,
    dataset: r.dataset,
    reason: r.reason,
    status: r.status,
    decidedBy: r.decided_by,
    createdAt: isoTimestampOrNull(r.created_at),
    decidedAt: isoTimestampOrNull(r.decided_at),
  };
}

const STORE_COLUMNS: CsvColumn<StoreComparisonItem>[] = [
  { header: 'Store ID', value: (r) => r.storeId },
  { header: 'Store', value: (r) => r.storeName },
  { header: 'Region', value: (r) => r.region },
  { header: 'Format', value: (r) => r.format },
  { header: 'Net sales', value: (r) => r.netSales },
  { header: 'vs last year', value: (r) => r.vsLyPct },
  { header: 'Conversion', value: (r) => r.conversion },
  { header: 'Average basket', value: (r) => r.avgBasket },
  { header: 'Stock availability', value: (r) => r.availability },
  { header: 'Status', value: (r) => r.status },
];

const ALERT_COLUMNS: CsvColumn<StockAlertDto>[] = [
  { header: 'Alert ID', value: (r) => r.alertId },
  { header: 'Product ID', value: (r) => r.productId },
  { header: 'Product', value: (r) => r.productName },
  { header: 'Category', value: (r) => r.category },
  { header: 'Location ID', value: (r) => r.locationId },
  { header: 'Location', value: (r) => r.locationName },
  { header: 'On hand', value: (r) => r.onHand },
  { header: 'Days left', value: (r) => r.daysLeft },
  { header: 'Incoming qty', value: (r) => r.incomingQty },
  { header: 'Incoming date', value: (r) => r.incomingDate },
  { header: 'Issue', value: (r) => r.issue },
  { header: 'Priority', value: (r) => r.priority },
  { header: 'Suggested action', value: (r) => r.suggestedAction },
  { header: 'Status', value: (r) => r.status },
  { header: 'Low confidence', value: (r) => (r.lowConfidence ? 'Yes' : 'No') },
];

const SUPPLIER_COLUMNS: CsvColumn<SupplierItem>[] = [
  { header: 'Supplier ID', value: (r) => r.supplierId },
  { header: 'Supplier', value: (r) => r.supplierName },
  { header: 'Category', value: (r) => r.category },
  { header: 'Fill rate', value: (r) => r.fillRate },
  { header: 'On time', value: (r) => r.onTimeRate },
  { header: 'Lead time (days)', value: (r) => r.avgLeadTimeDays },
  { header: 'Quality returns', value: (r) => r.qualityReturnRate },
  { header: 'Open POs', value: (r) => r.openPos },
  { header: 'Late POs', value: (r) => r.latePos },
  { header: 'Status', value: (r) => r.status },
];

const SEGMENT_COLUMNS: CsvColumn<SegmentRow>[] = [
  { header: 'Segment', value: (r) => r.segment },
  { header: 'Customers', value: (r) => r.customers },
  { header: 'Sales share', value: (r) => r.salesShare },
  { header: 'Average annual spend', value: (r) => r.avgAnnualSpend },
  { header: 'Visits per year', value: (r) => r.visitsPerYear },
  { header: '12-month trend', value: (r) => r.trend },
];

/** Secured exports (FR-8): scope-respecting, logged, and approval-gated for customer data. */
@Injectable()
export class ExportsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly stores: StoresService,
    private readonly stock: StockService,
    private readonly suppliers: SuppliersService,
    private readonly customers: CustomersService,
  ) {}

  private assertDatasetAccess(user: UserContext, dataset: ExportDataset): void {
    if (!canAccessModule(user.role, DATASET_MODULE[dataset])) {
      throw new ForbiddenException(`Role ${user.role} cannot export ${dataset}`);
    }
  }

  async export(user: UserContext, dataset: ExportDataset, f: ExportFilters): Promise<{ filename: string; csv: string; rowCount: number }> {
    this.assertDatasetAccess(user, dataset);
    let approvedRequest: RequestRow | null = null;
    if (APPROVAL_REQUIRED.includes(dataset)) {
      if (!f.requestId) throw new ForbiddenException(`Exporting ${dataset} needs an approved export request (requestId)`);
      approvedRequest = await this.loadRequest(f.requestId);
      if (approvedRequest.user_id.toLowerCase() !== user.userId || approvedRequest.dataset !== dataset) {
        throw new ForbiddenException('Export request does not belong to you or is for another dataset');
      }
      if (approvedRequest.status !== 'APPROVED') {
        throw new ForbiddenException(`Export request is ${approvedRequest.status}, it must be APPROVED`);
      }
    }

    let csv: string;
    let rowCount: number;
    switch (dataset) {
      case 'store-comparison': {
        const { items } = await this.stores.comparison(user, { days: f.days ?? 7, region: f.region, storeId: f.storeId, format: f.storeFormat });
        csv = toCsv(STORE_COLUMNS, items);
        rowCount = items.length;
        break;
      }
      case 'stock-alerts': {
        const { items } = await this.stock.alerts(user, {
          region: f.region, storeId: f.storeId, category: f.category, issue: f.issue, status: f.status ?? 'OPEN',
          page: 1, pageSize: MAX_EXPORT_ROWS,
        });
        csv = toCsv(ALERT_COLUMNS, items);
        rowCount = items.length;
        break;
      }
      case 'suppliers': {
        const { items } = await this.suppliers.list(user, f.category);
        csv = toCsv(SUPPLIER_COLUMNS, items);
        rowCount = items.length;
        break;
      }
      case 'customer-segments': {
        const { items } = await this.customers.segments(user); // already grouped (>= 100)
        csv = toCsv(SEGMENT_COLUMNS, items);
        rowCount = items.length;
        break;
      }
    }

    const filters = JSON.stringify({ ...f, requestId: undefined });
    const p = new SqlParams();
    await this.db.query(
      `INSERT INTO audit.export_log (user_id, dataset, filters, row_count, request_id)
       VALUES (${p.str(user.userId, 100)}, ${p.str(dataset, 40)}, ${p.str(filters, 1000)}, ${p.int(rowCount)},
               ${approvedRequest ? p.bigint(Number(approvedRequest.request_id)) : 'NULL'})`,
      p,
    );
    if (approvedRequest) {
      const u = new SqlParams();
      await this.db.query(
        `UPDATE audit.export_request SET status = 'USED' WHERE request_id = ${u.bigint(Number(approvedRequest.request_id))} AND status = 'APPROVED'`,
        u,
      );
    }
    await this.audit.record(user.userId, 'EXPORT', dataset, approvedRequest ? String(approvedRequest.request_id) : null, { rowCount, filters: JSON.parse(filters) });
    return { filename: `retailview-${dataset}-${todayUtc()}.csv`, csv, rowCount };
  }

  private async loadRequest(requestId: number): Promise<RequestRow> {
    const p = new SqlParams();
    const rows = await this.db.query<RequestRow>(
      `SELECT request_id, user_id, dataset, reason, status, decided_by, created_at, decided_at
         FROM audit.export_request WHERE request_id = ${p.bigint(requestId)}`,
      p,
    );
    if (!rows.length) throw new NotFoundException(`Export request ${requestId} not found`);
    return rows[0];
  }

  async createRequest(user: UserContext, dataset: ExportDataset, reason: string): Promise<ExportRequestDto> {
    this.assertDatasetAccess(user, dataset);
    const trimmed = reason.trim();
    if (trimmed.length < 5) throw new BadRequestException('Please give a reason of at least 5 characters');
    const p = new SqlParams();
    const rows = await this.db.query<RequestRow>(
      `INSERT INTO audit.export_request (user_id, dataset, reason)
       OUTPUT inserted.request_id, inserted.user_id, inserted.dataset, inserted.reason, inserted.status,
              inserted.decided_by, inserted.created_at, inserted.decided_at
       VALUES (${p.str(user.userId, 100)}, ${p.str(dataset, 40)}, ${p.str(trimmed, 400)})`,
      p,
    );
    const dto = toRequestDto(rows[0]);
    await this.audit.record(user.userId, 'EXPORT_REQUEST', dataset, String(dto.requestId), { reason: trimmed });
    return dto;
  }

  async listRequests(user: UserContext): Promise<{ items: ExportRequestDto[] }> {
    const p = new SqlParams();
    const mine = user.role === 'ADMIN' ? '1 = 1' : `LOWER(user_id) = ${p.str(user.userId, 100)}`;
    const rows = await this.db.query<RequestRow>(
      `SELECT TOP (500) request_id, user_id, dataset, reason, status, decided_by, created_at, decided_at
         FROM audit.export_request WHERE ${mine}
        ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, created_at DESC`,
      p,
    );
    return { items: rows.map(toRequestDto) };
  }

  async decideRequest(admin: UserContext, requestId: number, approve: boolean): Promise<ExportRequestDto> {
    const req = await this.loadRequest(requestId);
    if (req.user_id.toLowerCase() === admin.userId) throw new ForbiddenException('You cannot decide your own export request');
    if (req.status !== 'PENDING') throw new ConflictException(`Export request is already ${req.status}`);
    const p = new SqlParams();
    const result = await this.db.execute(
      `UPDATE audit.export_request
          SET status = ${p.str(approve ? 'APPROVED' : 'REJECTED', 10)}, decided_by = ${p.str(admin.userId, 100)}, decided_at = SYSUTCDATETIME()
        WHERE request_id = ${p.bigint(requestId)} AND status = 'PENDING'`,
      p,
    );
    if (result.rowsAffected === 0) throw new ConflictException('Export request was changed by someone else');
    await this.audit.record(admin.userId, 'EXPORT_APPROVAL', req.dataset, String(requestId), { approved: approve, requester: req.user_id });
    return toRequestDto(await this.loadRequest(requestId));
  }
}
