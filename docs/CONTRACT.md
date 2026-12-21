# RetailView local stack: integration contract

Every module builds against this file. If a module needs to change something here, change this file too.

## 1. Local stand-ins for the Azure design

| Production (design doc) | Local container | Notes |
|---|---|---|
| Event Hubs (Kafka endpoint) | `redpanda` (Kafka API) | Same Kafka client code; prod uses SASL_SSL to `<ns>.servicebus.windows.net:9093` |
| Databricks Structured Streaming + Delta Lake, ADLS Gen2 | `pipelines` (PySpark 4 + Delta Lake, local volume `/data/lake`) | Same PySpark code; paths come from config |
| Data Factory batch, supplier SFTP | `simulator` writes files to `/data/landing`; `pipelines` batch loop ingests them | Ingested-file tracking replaces Auto Loader |
| Azure SQL | `sqlserver` (SQL Server 2022), database `RetailView`, schemas `ops`, `load`, `audit` | |
| Snowflake (RAW / ANALYTICS) | same SQL Server, schemas `stage` (RAW) and `mart` (ANALYTICS) | dbt has a `snowflake` target for prod |
| Azure Managed Redis | `redis` | |
| Container Apps (NestJS) | `api` | |
| Azure Functions (alert job messages) | `alert-notifier` (Functions v4 host) + `azurite` | |
| Email/Teams | `mailpit` (SMTP 1025, UI 8025) | |
| Entra ID | `AUTH_MODE=dev`: API issues HS256 JWTs for seeded personas; `AUTH_MODE=entra` validates Entra tokens via JWKS | |
| Front Door + APIM | `web` nginx proxies `/api` to `api:3000` | |
| Power BI | `powerbi/` folder: DAX measures + model notes (not runnable locally) | |

Local business date = UTC date. All timestamps UTC.

## 2. Ports and service names (docker-compose)

| Service | Host port | Internal address |
|---|---|---|
| web (Angular via nginx) | 4200 | web:80 |
| api (NestJS) | 3000 | api:3000 (Swagger at /api/docs) |
| sqlserver | 1433 | sqlserver:1433 |
| redis | 6379 | redis:6379 |
| redpanda (Kafka) | 19092 (external listener) | redpanda:9092 |
| redpanda-console (profile `tools`) | 8080 | |
| pipelines Spark UI | 4040 | |
| mailpit | 8025 (UI), 1025 (SMTP) | mailpit:1025 |
| azurite | 10000-10002 | azurite |
| alert-notifier | 7071 | |

## 3. Environment variables (defaults are in docker-compose.yml; override in `.env`)

| Variable | Default | Used by |
|---|---|---|
| MSSQL_SA_PASSWORD | `RvLocal#Sa2026` | sqlserver, db-init |
| RV_DB_HOST / RV_DB_PORT / RV_DB_NAME | `sqlserver` / `1433` / `RetailView` | all DB clients |
| RV_API_DB_USER / RV_API_DB_PASSWORD | `rv_api` / `RvLocal#Api2026` | api |
| RV_PIPELINE_DB_USER / RV_PIPELINE_DB_PASSWORD | `rv_pipeline` / `RvLocal#Pipe2026` | pipelines |
| RV_DBT_DB_USER / RV_DBT_DB_PASSWORD | `rv_dbt` / `RvLocal#Dbt2026` | dbt |
| RV_NOTIFIER_DB_USER / RV_NOTIFIER_DB_PASSWORD | `rv_notifier` / `RvLocal#Ntf2026` | alert-notifier |
| KAFKA_BOOTSTRAP | `redpanda:9092` | simulator, pipelines |
| REDIS_URL | `redis://redis:6379` | api |
| AUTH_MODE | `dev` | api, web (runtime config) |
| JWT_DEV_SECRET | `local-dev-only-change-me` | api |
| ENTRA_TENANT_ID / ENTRA_API_AUDIENCE / ENTRA_CLIENT_ID | empty | api, web (entra mode) |
| TOKENISATION_KEY | `local-tokenisation-key` | pipelines (HMAC-SHA256 for customer identifiers) |
| SIM_STORES / SIM_PRODUCTS / SIM_SUPPLIERS / SIM_CUSTOMERS | 50 / 2000 / 40 / 20000 | simulator |
| SIM_EVENTS_PER_SECOND | 20 | simulator (sales transactions per second across all stores) |
| SIM_HISTORY_DAYS | 400 | simulator (EOD + loyalty history backfill) |
| BATCH_INTERVAL_SECONDS | 300 | pipelines batch loop |
| DBT_INTERVAL_SECONDS | 600 | dbt loop |
| SMTP_HOST / SMTP_PORT / NOTIFY_FROM | `mailpit` / `1025` / `alerts@retailview.local` | alert-notifier |
| CACHE_TTL_SECONDS | 60 | api |

## 4. Master data identifiers (simulator generates, everyone relies on)

- Stores: `location_id` 101 .. 100+SIM_STORES, `location_type=STORE`. Store 101 is in NSW. Regions are Australian states: NSW, VIC, QLD, WA, SA, TAS, ACT (weighted by population). Formats SUPERSTORE / STANDARD / COMPACT. About 10% of stores have `is_legacy_pos=1` (send files, not events). About 6 stores are `is_pilot=1` (include 101).
- Online: `location_id=900`, `location_type=ONLINE`, region `NATIONAL`, format `ONLINE`.
- DCs: 950 Sydney DC (NSW), 951 Melbourne DC (VIC), 952 Brisbane DC (QLD), 953 Adelaide DC (SA), 954 Perth DC (WA); `location_type=DC`.
- Products: `P000001`..; categories exactly: `Home`, `Apparel`, `Electronics`, `Outdoor`, `Beauty`, `Toys`, `Kitchen`, `Sports`. Product `UNKNOWN` (category `Unknown`) is the DQ fallback member.
- Suppliers: `SUP001`..; each supplier has one primary category.
- Customers (CRM): `customer_id` `C0000001`.., `loyalty_id` `L0000001`.. (about 85% have one).
- Purchase orders: `PO000001`.., lines from 1.

## 5. Kafka topics (JSON values, key = location_id as string)

`pos-sales` (6 partitions) — POS and online transactions:
```json
{"event_id":"uuid","event_type":"SALE|RETURN","event_time":"2026-12-09T03:15:22.123Z","source":"POS|ONLINE",
 "location_id":214,"channel":"STORE|ONLINE","register_id":"R03","transaction_id":"T214-000123",
 "loyalty_id":"L0001234 or null","customer_email":"only ONLINE, raw, or null","customer_phone":"raw or null",
 "lines":[{"line_no":1,"product_id":"P000123","quantity":2,"unit_price":49.95,"discount":5.00,"net_amount":94.90,"promotion_id":"PR012 or null"}]}
```
RETURN events have negative `quantity` and `net_amount`. The simulator deliberately sends ~1% exact duplicates (same `event_id`), ~2% late events (event_time 5–30 min in the past) and out-of-order delivery.

`stock-movements` (6 partitions):
```json
{"event_id":"uuid","event_time":"...","location_id":214,"product_id":"P000123",
 "movement_type":"SALE|RETURN|RECEIPT|TRANSFER_IN|TRANSFER_OUT|ADJUSTMENT|COUNT",
 "quantity":-2,"po_number":"PO000123 or null","reference":"T214-000123"}
```
`quantity` is signed for movements; for `COUNT` it is the absolute counted on-hand. Simulator sends a COUNT for every product/location at start-up (opening balance) and cycle counts later, with occasional deliberate variance.

`store-traffic` (2 partitions): `{"event_id","event_time","location_id","visitors"}` — visitors in the last 15 minutes (stores) or sessions (online, location 900).

## 6. Landing files (`/data/landing/<source>/<file>`; files are written to a `.tmp` name and renamed when complete)

| Path pattern | Columns | Cadence |
|---|---|---|
| `erp/locations_<ts>.csv` | location_id,location_name,location_type,region,format,is_pilot,is_legacy_pos | start-up |
| `erp/suppliers_<ts>.csv` | supplier_id,supplier_name,category | start-up |
| `erp/products_<ts>.csv` | product_id,product_name,category,subcategory,brand,supplier_id,unit_cost,unit_price | start-up, then hourly price/cost changes for a few products (drives SCD2) |
| `erp/ranging_<ts>.csv` | product_id,location_id | start-up (locations expected to stock each item) |
| `erp/purchase_orders_<ts>.csv` | po_number,po_line,supplier_id,product_id,location_id,ordered_qty,order_date,due_date,status | start-up history (180 days) + new POs hourly |
| `erp/promotions_<ts>.csv` | promotion_id,promotion_name,start_date,end_date,discount_pct | start-up |
| `crm/customers_<ts>.csv` | customer_id,loyalty_id,email,phone,first_name,last_name,state,joined_date | start-up + hourly new customers (PII: must be tokenised by Silver) |
| `crm/consent_<ts>.csv` | customer_id,consent_type,granted,updated_at  (consent_type = MARKETING or DATA_MATCHING) | start-up + hourly changes |
| `crm/loyalty_history_<ts>.csv` | loyalty_id,transaction_id,txn_date,location_id,category,net_amount | start-up backfill SIM_HISTORY_DAYS |
| `pos_eod/eod_<date>_<ts>.csv` | location_id,sales_date,category,channel,net_sales,cost_of_goods,units,transactions,visitors_location,transactions_location | backfill SIM_HISTORY_DAYS (up to yesterday), then each new day for the previous day. `visitors_location`/`transactions_location` repeat the location-level totals on every row |
| `pos_files/transactions_<location>_<ts>.jsonl` | one `pos-sales` JSON event per line | every 5 minutes for legacy-POS stores |
| `supplier/deliveries_<ts>.csv` | delivery_id,po_number,po_line,supplier_id,product_id,location_id,ordered_qty,delivered_qty,due_date,delivered_date,quality_return_qty | start-up history + hourly |

## 7. Database (SQL Server `RetailView`)

DDL is in `db/init/*.sql`; db-init runs every `*.sql` file in name order with sqlcmd variables for passwords. Modules may add their own idempotent files (e.g. `10_pipeline_load.sql`) but must not change existing table shapes without updating this contract.

- `ops.*` — operational read models written by pipelines, read by api: `location, supplier, product, measure_target, sales_summary, sales_daily, location_daily, stock_position, stock_alert, purchase_order, supplier_summary, user_scope, data_freshness, dq_result`.
- `load.*` — pipeline-owned staging tables + MERGE procedures.
- `stage.*` — Gold publish for dbt, created/overwritten by pipelines: `stage.location, stage.product (SCD2: valid_from, valid_to, is_current), stage.supplier, stage.promotion, stage.sales_line, stage.stock_daily, stage.purchase_order_line, stage.supplier_delivery, stage.customer_token, stage.customer_txn`.
- `mart.*` — dbt-owned, **tables** (api reads only tables): `dim_date, dim_product, dim_store, dim_channel, dim_promotion, dim_supplier, dim_customer_token, fact_sales_line, fact_stock_daily, fact_purchase_order, fact_supplier_delivery, fact_customer_month, customer_kpi, customer_segment_summary`.
- `audit.*` — `event_log, export_request, export_log`.

`stage` table columns:
- `stage.sales_line`: sale_id (=event_id), transaction_id, line_no, event_time, sales_date, location_id, channel, product_id, customer_token (nullable), quantity, net_amount, cost_amount, is_return, promotion_id
- `stage.stock_daily`: snapshot_date, product_id, location_id, on_hand, on_order, expected_to_stock, is_available (on_hand>0)
- `stage.purchase_order_line`: po_number, po_line, supplier_id, product_id, location_id, ordered_qty, received_qty, order_date, due_date, received_date, status
- `stage.supplier_delivery`: delivery_id, po_number, po_line, supplier_id, product_id, location_id, ordered_qty, delivered_qty, due_date, delivered_date, quality_return_qty
- `stage.customer_token`: customer_token, match_method (LOYALTY_ID|HASHED_EMAIL|HASHED_PHONE|UNMATCHED), match_confidence (0..1), consent_marketing (bit), consent_matching (bit), consent_updated_at, home_state, joined_date — **no raw identifiers**
- `stage.customer_txn`: customer_token, transaction_id, txn_date, location_id, channel, category, net_amount (loyalty history + live sales lines with a customer)
- `stage.location`, `stage.supplier`, `stage.promotion`: same columns as the landing files; `stage.product`: product columns + valid_from, valid_to, is_current

`mart.customer_kpi` (one row): active_customers, repeat_rate, repeat_rate_prev, marketing_consent_rate, as_of_date.
`mart.customer_segment_summary`: segment, customers, sales_share, avg_annual_spend, visits_per_year, trend (GROWING|STABLE|FALLING), as_of_date. Built over consented customers active in the last 12 months.

### Business rules (Data Analyst definitions, implement exactly)
- Net sales = sum(net_amount) including returns. Gross margin = (net sales − cost of goods) / net sales. Online share = ONLINE net sales / total net sales. Average basket = net sales / transactions (location level). Conversion = transactions / visitors.
- Stock availability = selling locations (STORE + ONLINE) with on_hand > 0 / locations expected to stock the item (ranging).
- Days of cover = on_hand / avg daily sales units over past 28 days (NULL when avg = 0).
- Fill rate = units received / units ordered. On-time = deliveries with delivered_date <= due_date / deliveries. Lead time = delivered_date − order_date. Quality return rate = quality_return_qty / delivered_qty.
- Repeat rate = customers with 2+ purchases in 12 months / active customers (purchased in last 12 months).
- Store status: LEADING if vs-LY >= +5% and availability >= 95%; ATTENTION if vs-LY < 0% or availability < 90%; else ON_TRACK.
- Stock alerts (selling locations only, ranged items):
  - OUT_OF_STOCK: on_hand <= 0 and avg_daily_sales_28d > 0 → priority 1
  - STOCK_OUT_RISK: days_of_cover < 2 and no receipt due before stock runs out → priority 1
  - LOW: days_of_cover < 5 → priority 2 (if a receipt is due before stock runs out → action NO_ACTION "No action; delivery due <date>")
  - OVERSTOCK: days_of_cover > 84 (12 weeks) → priority 3, action REVIEW_MARKDOWN, overstock_value = (on_hand − 84 × avg) × unit_cost
  - Suggested action for 1/2: TRANSFER "Transfer N from <DC name>" when the region DC (or any DC for ONLINE) has on_hand >= 2× needed, N = ceil(14 × avg − on_hand); else EXPEDITE_PO "Expedite PO <po>" when an open PO exists; else REALLOCATE "Reallocate from <location with most cover in region>".
  - Alert job upserts OPEN alerts by alert_key; closes OPEN alerts whose condition cleared (status CLOSED, status_reason "Condition cleared"); never reopens a key with an ACCEPTED alert, nor one DISMISSED in the last 24 h; never creates purchase orders.
- Supplier status (rolling 90 days): PREFERRED fill >= 98% and on-time >= 95% and quality <= 1%; REVIEW fill < 92% or on-time < 87%; WATCH fill < 95% or on-time < 92% or quality > 2%; else GOOD.
- Customer segments (12 months, consented for MARKETING): AT_RISK = no purchase in last 120 days; LOYAL_FAMILIES = visits >= 10 and spend >= 600; STYLE_SEEKERS = Apparel+Beauty share >= 50% and spend >= 400; VALUE_SHOPPERS = visits >= 4 and avg basket < 60; else OCCASIONAL_GIFTERS. Display names: "Loyal families", "Style seekers", "Value shoppers", "Occasional gifters", "At risk". Trend: last 6 months spend vs prior 6 months: > +5% GROWING, < −5% FALLING, else STABLE.
- Customer identity: match on loyalty_id first; then HMAC-SHA256(TOKENISATION_KEY, normalised email) then phone, only when the customer has DATA_MATCHING consent; ambiguous (hash maps to >1 CRM customer) stays separate (UNMATCHED, own token). Reports never show groups under 100 customers.

### Freshness rule
`ops.data_freshness.is_delayed = 1` when delay > 10 min for POS_SALES/ONLINE_SALES/STOCK/TRAFFIC (per location and source-level), > 90 min for ERP/CRM/SUPPLIER.

## 8. Roles and module access

Roles: `EXECUTIVE, REGIONAL_MANAGER, STORE_MANAGER, MERCHANDISER, MARKETING_ANALYST, SUPPLY_CHAIN_PLANNER, ADMIN`.

| Module | Roles |
|---|---|
| Sales | EXECUTIVE, REGIONAL_MANAGER, STORE_MANAGER, MERCHANDISER, SUPPLY_CHAIN_PLANNER, ADMIN |
| Stores | EXECUTIVE, REGIONAL_MANAGER, STORE_MANAGER, ADMIN |
| Stock | EXECUTIVE, REGIONAL_MANAGER, STORE_MANAGER, MERCHANDISER, SUPPLY_CHAIN_PLANNER, ADMIN |
| Customers | EXECUTIVE, MARKETING_ANALYST, ADMIN |
| Suppliers | EXECUTIVE, MERCHANDISER, SUPPLY_CHAIN_PLANNER, ADMIN |
| Admin | ADMIN |

Scope (from `ops.user_scope`): ALL; REGION (locations whose `region` matches; ONLINE and DCs excluded unless ALL); STORE (that location_id). Scope filters every location-based query server-side.

Seeded personas (dev login): exec@, rm.nsw@, rm.vic@, sm.101@, merch@, marketing@, planner@, admin@ `retailview.local`.

## 9. REST API (`/api/v1`, JSON, Bearer JWT)

Errors: `{"statusCode":400,"error":"Bad Request","message":"...","traceId":"..."}`. Lists: `{"items":[...],"page":1,"pageSize":50,"total":123}` where paged. Money in dollars (number), rates as fractions 0..1, `*Pct` as fractions (0.043 = +4.3%), `*Pts` as fraction points (0.02 = +2 points). Dates ISO `YYYY-MM-DD`; timestamps ISO UTC.

Common query filters: `days` (1..365, default 7, period ends today), `region`, `storeId`, `channel` (STORE|ONLINE), `category`. LY comparison = same dates minus 364 days.

| Method & path | Response |
|---|---|
| GET `/api/health`, `/api/health/ready` | `{status}` (no auth) |
| GET `/api/v1/auth/config` (no auth) | `{mode:"dev"|"entra", tenantId?, clientId?, apiScope?}` |
| GET `/api/v1/auth/dev-users` (no auth, dev only) | `{items:[{userId, displayName, role, scopeLabel}]}` |
| POST `/api/v1/auth/dev-login` `{userId}` (dev only) | `{accessToken, expiresIn, user}` |
| GET `/api/v1/me` | `{userId, displayName, email, role, scopes:[{type,value}], modules:["sales","stores",...]}` |
| GET `/api/v1/sales/kpis` | `{from,to,netSales,netSalesLy,netSalesVsLyPct,onlineShare,onlineShareChangePts,avgBasket,avgBasketVsLyPct,grossMargin,grossMarginTarget,lastUpdated}` |
| GET `/api/v1/sales/daily` | `{points:[{date,netSales,netSalesLy}]}` |
| GET `/api/v1/sales/categories?limit=5` | `{items:[{category,netSales,growthPct,grossMargin}]}` |
| GET `/api/v1/sales/hourly?date=` | `{points:[{hour,netSales,transactions}]}` |
| GET `/api/v1/stores` | `{items:[{storeId,storeName,region,format,locationType}]}` (in scope, STORE+ONLINE) |
| GET `/api/v1/stores/comparison?days&region&format` | `{items:[{storeId,storeName,region,format,netSales,vsLyPct,conversion,avgBasket,availability,status}]}` status LEADING|ON_TRACK|ATTENTION |
| GET `/api/v1/stock/kpis?storeId&region` | `{availability,availabilityTarget,outOfStock,atRisk7d,overstockValue,lowConfidenceCount,lastUpdated}` |
| GET `/api/v1/stock/alerts?storeId&region&category&issue&status=OPEN&page&pageSize` | paged `{alertId,productId,productName,category,locationId,locationName,onHand,daysLeft,incomingQty,incomingDate,issue,priority,actionType,suggestedAction,status,statusReason,lowConfidence,createdAt,decidedBy,decidedAt}` sorted priority, daysLeft |
| POST `/api/v1/stock/alerts/:id/decision` `{decision:"ACCEPT"|"DISMISS"|"DONE", reason?}` | updated alert; DISMISS needs reason (400 otherwise); 409 if not OPEN/ACCEPTED |
| GET `/api/v1/customers/kpis` | `{activeCustomers,repeatRate,repeatRateChangePts,marketingConsentRate,minGroupSize:100,asOfDate}` |
| GET `/api/v1/customers/segments` | `{items:[{segment,customers,salesShare,avgAnnualSpend,visitsPerYear,trend}],suppressedGroups,note}` |
| GET `/api/v1/suppliers/kpis?category` | `{fillRate,fillRateTarget,onTimeRate,onTimeTarget,openPos,latePos,activeSuppliers,suppliersOnReview}` |
| GET `/api/v1/suppliers?category` | `{items:[{supplierId,supplierName,category,fillRate,onTimeRate,avgLeadTimeDays,qualityReturnRate,openPos,latePos,status}]}` |
| GET `/api/v1/suppliers/:id` | `{supplier:{...as list item}, purchaseOrders:[{poNumber,poLine,productId,productName,locationId,locationName,orderedQty,receivedQty,orderDate,dueDate,receivedDate,status,isLate}], trend:[{month,fillRate,onTimeRate}]}` |
| GET `/api/v1/exports/:dataset?format=csv&...filters` | CSV download; datasets `store-comparison`, `stock-alerts`, `suppliers`; `customer-segments` needs `requestId` of an APPROVED request |
| POST `/api/v1/exports/requests` `{dataset, reason}` / GET `/api/v1/exports/requests` / POST `/api/v1/exports/requests/:id/approve` / `.../reject` (ADMIN) | request objects `{requestId,userId,dataset,reason,status,decidedBy,createdAt,decidedAt}` |
| GET `/api/v1/freshness` | `{sources:[{source,lastEventAt,delayMinutes,isDelayed}],delayedLocations:[{locationId,locationName,source,delayMinutes}]}` |
| GET `/api/v1/admin/users` (ADMIN) | `{items:[{userId,displayName,role,scopes:[...]}]}` |
| GET `/api/v1/admin/dq` (ADMIN) | `{items:[latest result per check_name+entity]}` |
| GET `/api/v1/powerbi/embed?report=` | `{enabled:false,message}` locally; embed token when configured |

Caching: summary GETs cached in Redis for CACHE_TTL_SECONDS with the user's scope in the key; API works if Redis is down. Audit: alert decisions, exports, export requests/approvals and customer segment views are written to `audit.event_log`.
