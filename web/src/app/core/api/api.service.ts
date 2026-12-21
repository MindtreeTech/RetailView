import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AlertDecision, ApiError, ExportDataset, ExportRequest, ItemList, PowerBiEmbed, StockAlert } from './api.models';

export const API = '/api/v1';

/** Mutations and downloads. Reads use httpResource in the pages. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  decideAlert(alertId: number, decision: AlertDecision, reason?: string): Promise<StockAlert> {
    return firstValueFrom(
      this.http.post<StockAlert>(`${API}/stock/alerts/${alertId}/decision`, { decision, ...(reason ? { reason } : {}) }),
    );
  }

  requestExport(dataset: ExportDataset, reason: string): Promise<ExportRequest> {
    return firstValueFrom(this.http.post<ExportRequest>(`${API}/exports/requests`, { dataset, reason }));
  }

  exportRequests(): Promise<ItemList<ExportRequest>> {
    return firstValueFrom(this.http.get<ItemList<ExportRequest>>(`${API}/exports/requests`));
  }

  decideExportRequest(requestId: number, approve: boolean): Promise<ExportRequest> {
    return firstValueFrom(
      this.http.post<ExportRequest>(`${API}/exports/requests/${requestId}/${approve ? 'approve' : 'reject'}`, {}),
    );
  }

  powerBiEmbed(report: string): Promise<PowerBiEmbed> {
    return firstValueFrom(this.http.get<PowerBiEmbed>(`${API}/powerbi/embed`, { params: { report } }));
  }

  /** Secured CSV export (scope-filtered and logged by the API), saved through the browser. */
  async downloadExport(dataset: ExportDataset, params: Record<string, string>): Promise<void> {
    const response = await firstValueFrom(
      this.http.get(`${API}/exports/${dataset}`, {
        params: { format: 'csv', ...params },
        observe: 'response',
        responseType: 'blob',
      }),
    );
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const name = match?.[1] ?? `${dataset}-${new Date().toISOString().slice(0, 10)}.csv`;
    saveBlob(response.body ?? new Blob([]), name);
  }
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Human-readable message from an API error (contract error shape) or network failure. */
export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Cannot reach the RetailView API.';
    if (err.status === 403) return 'You do not have access to this information.';
    const body = err.error as Partial<ApiError> | null;
    const msg = body && typeof body === 'object' ? body.message : null;
    if (Array.isArray(msg)) return msg.join(' ');
    if (typeof msg === 'string' && msg) return msg;
    return `Request failed (HTTP ${err.status}).`;
  }
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}
