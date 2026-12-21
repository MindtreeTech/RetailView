# dbt (analytics marts)

Builds the Power BI star schema (CONTRACT §7). It reads the `stage` schema, the Snowflake RAW stand-in that
`pipelines` loads, and writes the `mart` schema.

| Target | Adapter | Where |
|---|---|---|
| `local` (default) | dbt-sqlserver 1.12 (ODBC Driver 18) | SQL Server `RetailView.stage` → `RetailView.mart` |
| `prod` | dbt-snowflake | `RAW` → `ANALYTICS.MART` |

The models avoid adapter-specific SQL by using the macros in `macros/portable.sql`, for example `as_of_date`,
`is_true` and `ratio`. They also need no packages: `dbt_utils_free_unique_combination` is a local generic test.

## Models

- **staging/**: ephemeral clean-up of each stage table.
- **marts/:**
  - dimensions: `dim_date`, `dim_store`, `dim_channel`, `dim_promotion`, `dim_supplier`, `dim_product` (SCD2),
    `dim_customer_token`
  - facts: `fact_sales_line`, `fact_stock_daily`, `fact_purchase_order`, `fact_supplier_delivery`,
    `fact_customer_month`
  - customer analytics: `int_customer_12m`, `customer_kpi`, `customer_segment_summary`, which carries a
    minimum-group-of-100 flag
- **tests/**:
  - `customer_token` holds no raw identifiers
  - small segments are flagged

## Running it

The compose service waits until the stage tables have rows, then runs `dbt build` in a loop
(`scripts/run_loop.py`, every `DBT_INTERVAL_SECONDS`, default 600). To run it by hand:

```bash
pip install -r requirements.txt
export RV_DB_HOST=localhost RV_DBT_DB_USER=rv_dbt RV_DBT_DB_PASSWORD=...
dbt build --profiles-dir . --target local
```

## Known limitations

- `int_customer_12m` is a table rather than ephemeral, because SQL Server rejects nested CTEs.
- `customer_segment_summary` has two columns beyond the contract: `segment_code` and `meets_min_group`.
- Only `dbt parse` and `dbt compile` were run in development. Nothing was built against a live database or
  Snowflake.
