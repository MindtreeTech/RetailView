"""Wait until the pipeline has published stage data, then run `dbt build` every DBT_INTERVAL_SECONDS
(or once, when DBT_RUN_ONCE=1, for a scheduled job).

In production this is a scheduled job (Azure DevOps / Airflow / dbt Cloud) after the Gold publish."""
import logging
import os
import subprocess
import sys
import time

import pyodbc

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s run_loop: %(message)s", stream=sys.stdout)
log = logging.getLogger()

REQUIRED = ["stage.location", "stage.product", "stage.sales_line", "stage.customer_token", "stage.customer_txn",
            "stage.purchase_order_line"]


def connect() -> pyodbc.Connection:
    return pyodbc.connect(
        "DRIVER={ODBC Driver 18 for SQL Server};"
        f"SERVER={os.environ.get('RV_DB_HOST', 'localhost')},{os.environ.get('RV_DB_PORT', '1433')};"
        f"DATABASE={os.environ.get('RV_DB_NAME', 'RetailView')};"
        f"UID={os.environ.get('RV_DBT_DB_USER', 'rv_dbt')};PWD={os.environ.get('RV_DBT_DB_PASSWORD', '')};"
        "Encrypt=yes;TrustServerCertificate="
        f"{'yes' if os.environ.get('RV_DB_TRUST_SERVER_CERTIFICATE', 'true').lower() == 'true' else 'no'}",
        timeout=10)


def stage_ready() -> bool:
    try:
        with connect() as conn:
            cur = conn.cursor()
            for table in REQUIRED:
                cur.execute(f"SELECT TOP 1 1 FROM {table}")  # noqa: S608 - fixed table names
                if cur.fetchone() is None:
                    log.info("waiting for data in %s", table)
                    return False
        return True
    except pyodbc.Error as exc:
        log.info("waiting for database: %s", str(exc).splitlines()[0][:160])
        return False


def main() -> int:
    interval = int(os.environ.get("DBT_INTERVAL_SECONDS", "600"))
    target = os.environ.get("DBT_TARGET", "local")
    if os.environ.get("DBT_RUN_ONCE", "0") == "1":
        # Scheduled job mode (Azure Container Apps job): one build per execution, exit code = dbt's.
        if not stage_ready():
            log.info("stage data not ready yet; skipping this run")
            return 0
        log.info("dbt build (target %s, run once)", target)
        return subprocess.run(["dbt", "build", "--target", target], check=False).returncode
    while not stage_ready():
        time.sleep(30)
    while True:
        started = time.time()
        log.info("dbt build (target %s)", target)
        result = subprocess.run(["dbt", "build", "--target", target], check=False)
        log.info("dbt build finished with exit code %s in %.0fs", result.returncode, time.time() - started)
        time.sleep(max(30, interval - (time.time() - started)))


if __name__ == "__main__":
    sys.exit(main())
