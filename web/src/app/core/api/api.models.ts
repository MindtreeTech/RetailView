/** Types for the RetailView REST API (docs/CONTRACT.md §9). Rates are fractions 0..1. */

export type Role =
  | 'EXECUTIVE'
  | 'REGIONAL_MANAGER'
  | 'STORE_MANAGER'
  | 'MERCHANDISER'
  | 'MARKETING_ANALYST'
  | 'SUPPLY_CHAIN_PLANNER'
  | 'ADMIN';

export type ModuleKey = 'sales' | 'stores' | 'stock' | 'customers' | 'suppliers' | 'admin';

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ItemList<T> {
  items: T[];
}

export interface ApiError {
  statusCode: number;
  error: string;
  message: string | string[];
  traceId?: string;
}

// ---------------------------------------------------------------- auth
export interface AuthConfig {
  mode: 'dev' | 'entra';
  tenantId?: string;
  clientId?: string;
  apiScope?: string;
}

export interface DevUser {
  userId: string;
  displayName: string;
  role: Role;
  scopeLabel: string;
}

export interface Scope {
  type: 'ALL' | 'REGION' | 'STORE';
  value: string;
}

export interface Me {
  userId: string;
  displayName: string;
  email: string;
  role: Role;
  scopes: Scope[];
  modules: ModuleKey[];
}

export interface DevLoginResponse {
  accessToken: string;
  expiresIn: number;
  user: Me;
}

// ---------------------------------------------------------------- sales
export interface SalesKpis {
  from: string;
  to: string;
  netSales: number;
  netSalesLy: number;
  netSalesVsLyPct: number | null;
  onlineShare: number | null;
  onlineShareChangePts: number | null;
  avgBasket: number | null;
  avgBasketVsLyPct: number | null;
  grossMargin: number | null;
  grossMarginTarget: number | null;
  lastUpdated: string | null;
}

export interface SalesDailyPoint {
  date: string;
  netSales: number;
  netSalesLy: number;
}

export interface CategorySales {
  category: string;
  netSales: number;
  growthPct: number | null;
  grossMargin: number | null;
}

export interface HourlyPoint {
  hour: string;
  netSales: number;
  transactions: number;
}

// ---------------------------------------------------------------- stores
export interface StoreRef {
  storeId: number;
  storeName: string;
  region: string;
  format: string | null;
  locationType: 'STORE' | 'ONLINE' | 'DC';
}

export type StoreStatus = 'LEADING' | 'ON_TRACK' | 'ATTENTION';

export interface StoreComparisonRow {
  storeId: number;
  storeName: string;
  region: string;
  format: string | null;
  netSales: number;
  vsLyPct: number | null;
  conversion: number | null;
  avgBasket: number | null;
  availability: number | null;
  status: StoreStatus;
}

// ---------------------------------------------------------------- stock
export type StockIssue = 'OUT_OF_STOCK' | 'STOCK_OUT_RISK' | 'LOW' | 'OVERSTOCK';
export type AlertStatus = 'OPEN' | 'ACCEPTED' | 'DISMISSED' | 'DONE' | 'CLOSED';
export type AlertDecision = 'ACCEPT' | 'DISMISS' | 'DONE';

export interface StockKpis {
  availability: number | null;
  availabilityTarget: number | null;
  outOfStock: number;
  atRisk7d: number;
  overstockValue: number;
  lowConfidenceCount: number;
  lastUpdated: string | null;
}

export interface StockAlert {
  alertId: number;
  productId: string;
  productName: string;
  category: string;
  locationId: number;
  locationName: string;
  onHand: number;
  daysLeft: number | null;
  incomingQty: number | null;
  incomingDate: string | null;
  issue: StockIssue;
  priority: number;
  actionType: string;
  suggestedAction: string;
  status: AlertStatus;
  statusReason: string | null;
  lowConfidence: boolean;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

// ---------------------------------------------------------------- customers
export type Trend = 'GROWING' | 'STABLE' | 'FALLING';

export interface CustomerKpis {
  activeCustomers: number;
  repeatRate: number | null;
  repeatRateChangePts: number | null;
  marketingConsentRate: number | null;
  minGroupSize: number;
  asOfDate: string | null;
}

export interface CustomerSegment {
  segment: string;
  customers: number;
  salesShare: number;
  avgAnnualSpend: number;
  visitsPerYear: number;
  trend: Trend;
}

export interface CustomerSegments {
  items: CustomerSegment[];
  suppressedGroups: number;
  note: string;
}

// ---------------------------------------------------------------- suppliers
export type SupplierStatus = 'PREFERRED' | 'GOOD' | 'WATCH' | 'REVIEW';

export interface SupplierKpis {
  fillRate: number | null;
  fillRateTarget: number | null;
  onTimeRate: number | null;
  onTimeTarget: number | null;
  openPos: number;
  latePos: number;
  activeSuppliers: number;
  suppliersOnReview: number;
}

export interface SupplierRow {
  supplierId: string;
  supplierName: string;
  category: string;
  fillRate: number | null;
  onTimeRate: number | null;
  avgLeadTimeDays: number | null;
  qualityReturnRate: number | null;
  openPos: number;
  latePos: number;
  status: SupplierStatus;
}

export interface PurchaseOrderLine {
  poNumber: string;
  poLine: number;
  productId: string;
  productName: string;
  locationId: number;
  locationName: string;
  orderedQty: number;
  receivedQty: number;
  orderDate: string;
  dueDate: string;
  receivedDate: string | null;
  status: string;
  isLate: boolean;
}

export interface SupplierDetail {
  supplier: SupplierRow;
  purchaseOrders: PurchaseOrderLine[];
  trend: { month: string; fillRate: number | null; onTimeRate: number | null }[];
}

// ---------------------------------------------------------------- exports, freshness, admin
export type ExportDataset = 'store-comparison' | 'stock-alerts' | 'suppliers' | 'customer-segments';
export type ExportRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'USED';

export interface ExportRequest {
  requestId: number;
  userId: string;
  dataset: ExportDataset;
  reason: string;
  status: ExportRequestStatus;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface FreshnessSource {
  source: string;
  lastEventAt: string | null;
  delayMinutes: number | null;
  isDelayed: boolean;
}

export interface Freshness {
  sources: FreshnessSource[];
  delayedLocations: { locationId: number; locationName: string; source: string; delayMinutes: number }[];
}

export interface AdminUser {
  userId: string;
  displayName: string;
  role: Role;
  scopes: Scope[];
}

export interface DqResult {
  runId?: string;
  checkName: string;
  entity: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  failedCount: number;
  details: string | null;
  checkedAt: string;
}

export interface PowerBiEmbed {
  enabled: boolean;
  message?: string;
  embedUrl?: string;
  accessToken?: string;
  reportId?: string;
}
