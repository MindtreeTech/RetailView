# RetailView: local developer stack

RetailView brings online, store, warehouse, supplier and customer data together into sales, stock, customer and supplier views. This repository runs the whole platform on one machine with Docker Compose. It uses simulated data and local stand-ins for the Azure services in the Solution Design Document (Draft 1.0).

## What runs

```
simulator ──Kafka (Redpanda)──► pipelines (PySpark + Delta) ──► SQL Server ops.*  ──► api (NestJS) ──► web (Angular)
    │                               │                      └──► SQL Server stage.* ──► dbt ──► mart.* ──┘
    └── landing files (ERP, CRM, ───┘                                                 (Power BI: powerbi/)
        supplier, EOD, legacy POS)        ops.stock_alert ──► alert-notifier (Azure Functions) ──► mailpit
```

| Folder | Module | Production equivalent |
|---|---|---|
| [simulator/](simulator/) | Synthetic POS, online, warehouse, ERP, CRM and supplier data | Source systems |
| [pipelines/](pipelines/) | Bronze / Silver / Gold streaming and batch jobs, data quality, stock alert job, publishing | Databricks Structured Streaming, Delta Lake, Data Factory |
| [dbt/](dbt/) | Star schema marts and customer segments | dbt on Snowflake |
| [api/](api/) | Sales, Store, Stock, Customer, Supplier, Export, Admin APIs | NestJS on Container Apps behind API Management |
| [functions/alert-notifier/](functions/alert-notifier/) | Stock alert emails | Azure Functions |
| [web/](web/) | RetailView portal (5 screens + Admin) | Angular behind Front Door |
| [powerbi/](powerbi/) | DAX measures, model and security roles | Power BI |
| [db/init/](db/init/) | Database, schemas, logins, seed personas | Azure SQL + Snowflake DDL |
| [docs/CONTRACT.md](docs/CONTRACT.md) | Shared contract: topics, files, tables, business rules, API | |

The local stand-ins for each Azure service are listed in [docs/CONTRACT.md §1](docs/CONTRACT.md).

## Prerequisites

- **Docker Desktop** with the WSL 2 backend.
- **About 10 GB of memory for Docker.** SQL Server, Spark and Redpanda need most of it. On a 16 GB machine, create `%USERPROFILE%\.wslconfig` with the lines below, then run `wsl --shutdown`:
  ```
  [wsl2]
  memory=10GB
  ```
  If memory is still tight, set `SPARK_DRIVER_MEMORY=2g` and `SIM_STORES=20` in `.env`.
- **About 12 GB of disk** for the images.

## Start

```powershell
cd D:\mindtree\retailview
copy .env.example .env          # optional: change volumes, passwords, schedules
.\scripts\start.ps1             # or: docker compose up -d --build
```

The first start builds the images and generates about 400 days of history, so allow 10–15 minutes. Follow progress with:

```powershell
docker compose ps
docker compose logs -f simulator pipelines dbt
```

| Open | URL |
|---|---|
| Portal | http://localhost:4200 |
| API docs (Swagger) | http://localhost:3000/api/docs |
| Alert emails (Mailpit) | http://localhost:8025 |
| Spark UI | http://localhost:4040 |
| Kafka console (`start.ps1 -Tools`) | http://localhost:8080 |
| SQL Server | `localhost,1433`, user `sa`, password from `.env` |

### Sign in

The local stack uses dev sign-in (`AUTH_MODE=dev`): pick a persona on the sign-in page. Each persona sees only its modules and stores.

| Persona | Role | Scope |
|---|---|---|
| exec@retailview.local | Executive | All |
| rm.nsw@retailview.local / rm.vic@ | Regional manager | NSW / VIC |
| sm.101@retailview.local | Store manager | Store 101 |
| merch@retailview.local | Merchandiser | All |
| marketing@retailview.local | Marketing analyst | All |
| planner@retailview.local | Supply chain planner | All |
| admin@retailview.local | Admin | All |

To use Microsoft Entra ID instead, set `AUTH_MODE=entra` and the `ENTRA_*` variables (see [api/README.md](api/README.md) and [web/README.md](web/README.md)).

## When data appears

| View | Ready after |
|---|---|
| Sales overview, store comparison (history + live) | first batch and streaming cycle, about 5–10 min |
| Stock positions | about 5 min after start-up |
| Stock alerts | after a couple of hours of live sales; alert rates use a 28-day sales average |
| Supplier performance | first batch cycle |
| Customer segments | first dbt run after the first batch publish, about 15 min |

## Develop one module natively

Start only the infrastructure, then run a module from its folder (each module README has the details):

```powershell
docker compose up -d sqlserver db-init redis redpanda redpanda-init mailpit azurite
cd api; npm install; npm run start:dev       # http://localhost:3000
cd web; npm install; npm start               # http://localhost:4200, proxies /api to :3000
cd web; npm run mock-api                     # UI work without any back end
```

## Tests

| Module | Command | Status when written |
|---|---|---|
| api | `npm test` | 66 tests pass |
| alert-notifier | `npm test` | 12 tests pass |
| web | `npx ng test --watch=false`; `npx playwright test` | 29 unit tests pass; 8 e2e pass against the mock API |
| pipelines | `python -m pytest` | 24 tests pass (business rules + a Spark parity test) |
| simulator | `python -m pytest` | 4 tests pass |
| dbt | `dbt parse` / `dbt build` | parse and compile pass (25 models, 41 tests); `build` runs in the container |

## Known limitations

- The full stack has not yet been run end to end in Docker; modules were built and tested individually.
- Business dates use UTC, not store-local time.
- Snowflake is stood in by the `stage` and `mart` schemas in SQL Server; the dbt `prod` target points at Snowflake.
- Power BI reports are not part of the local stack; `powerbi/` holds the measures, model and security roles to build them.
- Data volumes are scaled down (50 stores, 2,000 products) from the design targets (500 stores, 200,000 products).

## Deploy to Azure

Terraform for an Azure dev environment and the GitHub Actions workflows (CI, infrastructure, app delivery, teardown) are in [infra/](infra/README.md). The runbook there covers the one-time setup.

## Stop

```powershell
.\scripts\stop.ps1          # keep data
.\scripts\stop.ps1 -Purge   # delete all local data
```
