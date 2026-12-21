# pipelines

PySpark 4.0.1 with Delta Lake 4.0.1, running in a single long-lived container. It is the local stand-in for the
Databricks jobs (CONTRACT §1 and §6). It builds the bronze, silver and gold layers under `LAKE_DIR`, then publishes:

- to `ops.*`, the operational store the API reads
- to `stage.*`, the Snowflake RAW stand-in that dbt reads

## Flow

1. **Bronze**
   - Kafka topics are read with Structured Streaming.
   - Landing files are picked up incrementally and tracked in `_ingested_files`.
2. **Silver, streaming**
   - Sales are de-duplicated within the watermark and MERGEd by `(event_id, line_no)`; a newer `event_time` wins.
   - Stock state is MERGEd with a guard on `batch_id`, so replays are idempotent.
   - Traffic is inserted.
3. **Silver, batch** (every `BATCH_INTERVAL_SECONDS`) rebuilds:
   - product SCD2, locations, suppliers, ranging and promotions
   - purchase orders and deliveries
   - customers, tokenised with an HMAC on `TOKENISATION_KEY`; consent is enforced first
   - POS end-of-day
4. **Gold and publish:**
   - Hourly sales go to `ops.sales_hourly` and `ops.location_hourly`.
   - End-of-day replaces streamed days.
   - Stock positions, days of cover and sales rate.
   - Stock alerts: open, update or close (`ops.stock_alert`).
   - Supplier summary and data freshness.
   - Increments go to `stage.*`.
5. **Data quality**, every `DQ_INTERVAL_SECONDS`: these checks write to `ops.dq_result`.
   - sales vs POS end-of-day (0.5% tolerance)
   - unknown products
   - stock reconciliation
   - consent
   - freshness

Spark writes to SQL Server by overwriting `load.*` tables over JDBC, then calls the procedures in
`db/init/10_pipeline_load.sql` (`load.usp_replace`, `load.usp_upsert`, `load.usp_append_new`,
`load.usp_apply_stock_alerts`, `load.usp_purge_sales_summary`). This keeps each publish set-based and transactional.

Business rules are in `retailview_pipelines/rules/`, in plain Python with no Spark:

- alert thresholds
- supplier status
- freshness
- tokenisation
- stock movements
- data-quality tolerances

Spark code calls these rules, and the unit tests cover them.

## Running it

```bash
docker compose up -d pipelines
docker compose logs -f pipelines
```

The image downloads the Kafka connector, the Delta jars and the SQL Server JDBC jar at build time into
`/opt/spark-jars`, so the container does not fetch them at runtime.

Variables added beyond CONTRACT §3, all optional:

| Variable | Default |
|---|---|
| `DQ_INTERVAL_SECONDS` | `1800` |
| `STOCK_SNAPSHOT_INTERVAL_SECONDS` | `3600` |
| `STREAM_TRIGGER_SECONDS` | `30` |
| `SPARK_JARS_DIR` | `/opt/spark-jars` |
| `KAFKA_SASL_JAAS_CONFIG` | – (set it for Event Hubs) |

Tests: `python -m pytest tests`. The rule tests need nothing extra. `test_spark_logic.py` needs Java 17+ and is skipped
when Spark cannot start. Delta writes on Windows also need `HADOOP_HOME` with winutils.

## Production mapping

| Here | Production |
|---|---|
| Each `start_*` stream | A Databricks job on a job cluster |
| `LAKE_DIR` | ADLS Gen2 with Unity Catalog |
| `stage.*` | Snowflake RAW, loaded by the Snowflake connector |
| `TOKENISATION_KEY` | Key Vault |

## Known limitations

- Days of cover and stock alerts depend on observed sales rates. Alerts start to appear after a couple of hours of
  live data, and rates are only fully representative after 28 days, or straight away from the EOD history backfill.
- Business dates are UTC.
- Expect about 4–6 GB of RAM at the default simulator sizes.
- Only the unit tests and a Spark-vs-rule equivalence test were run in development. The container has not been
  run end to end.
