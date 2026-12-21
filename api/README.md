# RetailView API

NestJS backend-for-frontend for the RetailView Angular portal. It serves the Sales, Store, Stock, Customer and Supplier APIs (design §5), enforces role and store/region scope on every request, and writes audit records for decisions, exports and customer views.

The full request and response contract is in [../docs/CONTRACT.md](../docs/CONTRACT.md) §9. Swagger UI is at `http://localhost:3000/api/docs`.

## Endpoints

| Area | Endpoints | Roles |
|---|---|---|
| Health | `GET /api/health`, `GET /api/health/ready` | public |
| Auth | `GET /api/v1/auth/config`, `GET /api/v1/auth/dev-users`, `POST /api/v1/auth/dev-login` (dev mode only), `GET /api/v1/me` | public / any |
| Sales | `GET /api/v1/sales/kpis`, `/daily`, `/categories?limit=`, `/hourly?date=` | sales module |
| Stores | `GET /api/v1/stores` (store picker, any role, scoped), `GET /api/v1/stores/comparison` | stores module |
| Stock | `GET /api/v1/stock/kpis`, `GET /api/v1/stock/alerts`, `POST /api/v1/stock/alerts/:id/decision` | stock module |
| Customers | `GET /api/v1/customers/kpis`, `GET /api/v1/customers/segments` | customers module |
| Suppliers | `GET /api/v1/suppliers/kpis`, `GET /api/v1/suppliers`, `GET /api/v1/suppliers/:id` | suppliers module |
| Exports | `GET /api/v1/exports/:dataset`, `POST/GET /api/v1/exports/requests`, `POST /api/v1/exports/requests/:id/approve` and `/reject` (admin) | by dataset module |
| Freshness | `GET /api/v1/freshness` | any |
| Admin | `GET /api/v1/admin/users`, `GET /api/v1/admin/dq` | admin |
| Power BI | `GET /api/v1/powerbi/embed?report=` (returns `enabled:false` locally) | any |

Common filters are `days` (1 to 365, default 7), `region`, `storeId`, `channel` and `category`. Last year means the same dates minus 364 days, so weekdays line up.

## Rules the API enforces

- **Module access by role** (CONTRACT §8): a global `AuthGuard` reads `@RequireModule(...)`. Role and scope always come from `ops.user_scope`, never from token claims.
- **Scope:** every location query goes through `ScopeService` / `locationScopeClause`:
  - ALL sees everything.
  - REGION sees stores in that region (online and DCs are excluded).
  - STORE sees that `location_id` only.
  - An explicit `storeId` outside the caller's scope returns 403. An alert outside scope returns 404.
- **Parameterised SQL only:** values reach SQL Server through `SqlParams`, never through string building.
- **People decide:** `POST /stock/alerts/:id/decision` only records the decision.
  - Allowed moves: OPEN → ACCEPTED, DISMISSED or DONE; ACCEPTED → DISMISSED or DONE.
  - DISMISS needs a reason.
  - Decisions on DISMISSED, DONE or CLOSED alerts, accepting an ACCEPTED alert, or a concurrent change return 409.
  - Purchase orders are never created or changed.
- **Customer privacy:**
  - Reads only aggregated `mart.*` tables.
  - Groups under 100 customers are removed on the server.
  - Each view is audited.
  - `customer-segments` exports need an APPROVED request. Admins cannot approve their own request, and an approved request becomes `USED` after one export.
- **Exports:**
  - CSV only, with formula-injection protection.
  - Scoped to the caller, capped at 50,000 rows.
  - Every export is logged in `audit.export_log` and `audit.event_log`.
  - The store-format filter on exports is called `storeFormat`, because `format` is the file format.
- **Caching:** summaries are cached in Redis for `CACHE_TTL_SECONDS` (default 60). The cache key includes the caller's scope. If Redis is down, the API serves straight from SQL.
- **Missing tables:** when tables are empty or dbt marts don't exist yet (before the pipelines and dbt have run), the API returns zeros or empty lists instead of errors.
- **Errors** use the shape `{statusCode, error, message, traceId}`. The trace id comes from `x-request-id` or `traceparent` (otherwise it is generated) and is returned in the `x-trace-id` header.

## Run

With Docker Compose (from the repository root):

```bash
docker compose up -d api        # starts sqlserver, db-init, redis and the API
```

Natively, against the compose infrastructure (needs Node 22.12 or later; NestJS 12 is ESM-only and is loaded through `require(esm)`):

```bash
docker compose up -d sqlserver db-init redis
cd api
npm ci
npm run build
RV_DB_HOST=localhost REDIS_URL=redis://localhost:6379 npm start
# PowerShell: $env:RV_DB_HOST='localhost'; $env:REDIS_URL='redis://localhost:6379'; npm start
```

Try it with a dev persona:

```bash
TOKEN=$(curl -s -X POST localhost:3000/api/v1/auth/dev-login -H 'content-type: application/json' \
  -d '{"userId":"rm.nsw@retailview.local"}' | jq -r .accessToken)
curl -s -H "Authorization: Bearer $TOKEN" 'localhost:3000/api/v1/stores/comparison?days=7' | jq
```

### Settings

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `RV_DB_HOST` / `RV_DB_PORT` / `RV_DB_NAME` | localhost / 1433 / RetailView | SQL Server or Azure SQL |
| `RV_API_DB_USER` / `RV_API_DB_PASSWORD` | rv_api / RvLocal#Api2026 | Least-privilege API login |
| `RV_DB_ENCRYPT` / `RV_DB_TRUST_SERVER_CERTIFICATE` | true / true | Set trust to `false` for Azure SQL |
| `REDIS_URL` | not set (cache off) | `redis://` or `rediss://` |
| `CACHE_TTL_SECONDS` | 60 | Summary cache time-to-live |
| `AUTH_MODE` | dev | `dev` (local HS256 personas) or `entra` |
| `JWT_DEV_SECRET` | local-dev-only-change-me | Dev token signing key |
| `ENTRA_TENANT_ID` / `ENTRA_API_AUDIENCE` / `ENTRA_CLIENT_ID` | | Required when `AUTH_MODE=entra` |
| `CORS_ORIGINS` | http://localhost:4200 | Comma-separated list |
| `LOG_LEVEL` | info | debug, info, warn or error (JSON logs) |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` or `OTEL_EXPORTER_OTLP_ENDPOINT` | | Turns on tracing when the matching package is installed in the image |

## Tests

```bash
npm test           # Jest: unit tests plus an e2e suite on a fake database (no SQL Server needed)
npm run typecheck
```

Jest runs with `--experimental-vm-modules` because NestJS 12 ships as ESM.

## Mapping to production

| Local | Production |
|---|---|
| `api` container | Azure Container Apps (internal environment), behind API Management and Front Door with WAF |
| `AUTH_MODE=dev` personas | `AUTH_MODE=entra`: Entra ID access tokens checked against the tenant JWKS; users and scopes come from `ops.user_scope`, synchronised from Entra ID groups |
| SQL login `rv_api` | Managed identity on Azure SQL (same least-privilege grants) |
| `mart.*` in SQL Server | Snowflake ANALYTICS (Customer API), through the Snowflake connector with a service identity and row access policies |
| Redis container | Azure Managed Redis over a private endpoint |
| JSON stdout logs | Container Apps logs, Log Analytics and Application Insights (OpenTelemetry) |
| `audit.*` tables | Forwarded to Microsoft Sentinel as protected audit logs |
